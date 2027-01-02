/* PLANNER 4: cited web research for a keyed model turn.

   With the Settings switch on (the default) and a provider that runs a hosted
   search (Anthropic, OpenAI), the turn's tool map gains that provider's own
   web-search tool. The provider runs the searches, so nothing new leaves the
   webview and the CSP is unchanged; the user's key pays for them. At most
   SEARCHES_PER_TURN searches run in one turn, counted across every step of
   the tool loop. The pages the reply cites come back as `source` stream
   parts; `sourceCollector` turns them into the `{ sources }` chunk the store
   pins under the reply.

   Factory names are the ones the installed packages export:
   @ai-sdk/anthropic@4.0.49 `tools.webSearch_20250305` on every model
   (ANTHROPIC_WEB_SEARCH: each search answers in its own block, task 309),
   @ai-sdk/openai@4.0.58 `tools.webSearch` with the Responses `maxToolCalls`
   cap.

   A provider can turn the tool away: an organization whose admin has web
   search switched off answers any request that carries it with a 400. That
   turn reruns once with MEW's own tools only (aiAdapter), search stays off
   for that key for the rest of the app session, and the reply says so once,
   with where to switch it on.

   Loaded only inside the lazy AI chunk (aiAdapter imports it), so a keyless
   session never pays for it. */

import { anthropic } from '@ai-sdk/anthropic'
import { openai } from '@ai-sdk/openai'
import { APICallError, type Tool } from 'ai'
import { sourcePreview } from '../../domain/sources'
import type { SourceRef } from '../../domain/types'
import type { AiAdapterSpec } from './aiAdapter'
import { ANTHROPIC_WEB_SEARCH, PROVIDER_CONTRACT } from './contract'
import { MAX_SOURCES, SEARCHES_PER_TURN } from './research'
import { clearSearchRefusals, recordSearchRefusal, searchRefusalFor } from './searchRefusals'

/* the shared rules live in research.ts (no SDK import), so the Claude plan
   route carries them too; the keyed route's callers keep importing them here */
export {
  MAX_SOURCES,
  RESEARCH_GUIDANCE,
  SEARCHES_PER_TURN,
  evidenceCited,
  evidenceNote,
} from './research'

/** The tool's key in the SDK tool map; both providers name it this on the wire. */
export const SEARCH_TOOL = 'web_search'

/* The adapter's spec is rebuilt for every turn (selectAdapters), so the
   session's refusals live in searchRefusals.ts, beside the spec's own
   `hostedSearch` flag that `searchOn` reads; the Settings line reads the same
   record. A new key, or the next launch, asks the provider again. */
const refusalOf = (spec: AiAdapterSpec) =>
  searchRefusalFor(spec.provider, spec.provider === 'ollama' ? '' : spec.apiKey)

/** True when this turn may search: the user's switch is on, the provider runs
    a hosted search, the transport has not said it offers none, and the
    provider has kept the tool this session. */
export function searchOn(spec: AiAdapterSpec): boolean {
  return (
    spec.webResearch === true &&
    spec.hostedSearch !== false &&
    PROVIDER_CONTRACT[spec.provider].hostedSearch &&
    !refusalOf(spec)
  )
}

/** The provider turned the search tool away: a 400 whose message names web
    search (Anthropic's "web search is not enabled" for an organization whose
    admin switched it off, or a model that takes the tool only in another
    shape; OpenAI's refusal of its hosted tool). Any other failure keeps its
    usual path through the store's chain. */
export function isSearchRefusal(e: unknown): boolean {
  if (!APICallError.isInstance(e) || e.statusCode !== 400) return false
  return /web[\s_-]?search/i.test(`${e.message} ${e.responseBody ?? ''}`)
}

/** Remember the refusal for this key until the app next opens, and whether
    the provider said web search is switched off for it ("not enabled"), the
    one case an admin's setting answers. */
export function noteSearchRefused(spec: AiAdapterSpec, e?: unknown): void {
  const said = APICallError.isInstance(e) ? `${e.message} ${e.responseBody ?? ''}` : ''
  recordSearchRefusal(
    spec.provider,
    spec.provider === 'ollama' ? '' : spec.apiKey,
    /\bnot enabled\b/i.test(said)
  )
}

/** The line that tells the owner, once per refusal, that this key answers
    from MEW's own knowledge; where web search can be switched on joins it
    when the provider said it is switched off. `partway`: the refusal came
    after MEW acted or the reply began, so the turn ends there, and the line
    says what stands and what to do next. Empty once said, and for a key the
    provider kept the tool for. */
export function searchRefusalNotice(spec: AiAdapterSpec, partway = false): string {
  const r = refusalOf(spec)
  if (!r || r.told) return ''
  r.told = true
  const where = !r.switchedOff
    ? ''
    : spec.provider === 'anthropic'
      ? 'An admin can switch web search on in the Claude Console under Settings → Capabilities; '
      : "Web search for this key follows your OpenAI organization's settings; "
  const who = spec.provider === 'anthropic' ? 'Anthropic' : 'OpenAI'
  const again = `${where}MEW tries web search again the next time you open the app.`
  return partway
    ? `\n\n(Everything above went through. ${who} turned web search away for this key partway through, so I stopped there. Ask again and I answer from what I know and MEW's evidence table. ${again})`
    : `\n\n(${who} turned web search away for this key, so I answered from what I know and MEW's evidence table. ${again})`
}

/** Test seam: forget this session's refusals. */
export function resetSearchRefusals(): void {
  clearSearchRefusals()
}

/** The provider's own search tool for this turn, capped at the per-turn
    budget; null when search is off for this spec. A fresh tool per turn. */
export function searchToolFor(spec: AiAdapterSpec): Tool | null {
  if (!searchOn(spec)) return null
  if (spec.provider === 'anthropic')
    return anthropic.tools[ANTHROPIC_WEB_SEARCH]({ maxUses: SEARCHES_PER_TURN }) as Tool
  if (spec.provider === 'openai') return openai.tools.webSearch({}) as Tool
  return null
}

/** Request options the search adds to the first step: OpenAI's cap rides the
    Responses `max_tool_calls` (built-in tools only, so MEW's own tools are
    untouched); Anthropic's rides the tool's own `max_uses`. */
export function searchCallOptions(spec: AiAdapterSpec): Record<string, Record<string, number>> {
  return spec.provider === 'openai' ? { openai: { maxToolCalls: SEARCHES_PER_TURN } } : {}
}

type StepLike = { toolCalls: ReadonlyArray<{ toolName: string }> }

/** Searches the turn has already spent, from the SDK's finished steps. The
    provider reports each hosted search as a provider-executed tool call under
    the tool's key. */
export function searchesSpent(steps: ReadonlyArray<StepLike>): number {
  return steps.reduce((n, s) => n + s.toolCalls.filter((c) => c.toolName === SEARCH_TOOL).length, 0)
}

/** Per-step plan for the search budget, for streamText's `prepareStep`.
    OpenAI's cap (`max_tool_calls`) counts one response, so each step may run
    only what the turn has left, and once the budget is spent the search tool
    leaves the request. Anthropic counts the turn itself: its web search page
    says "Searches from earlier requests in that turn count against the limit",
    so every round keeps the tool at the turn's `max_uses` (lowering it would
    count the turn's searches twice), and a search past it comes back as a
    max_uses_exceeded result the working line says. `toolNames` is every key
    in the turn's tool map. */
export function searchStepPlanner(
  spec: AiAdapterSpec,
  toolNames: readonly string[]
): (opts: {
  steps: ReadonlyArray<StepLike>
}) =>
  | { activeTools: string[] }
  | { providerOptions: Record<string, Record<string, number>> }
  | undefined {
  return ({ steps }) => {
    if (spec.provider !== 'openai') return undefined
    const left = Math.max(0, SEARCHES_PER_TURN - searchesSpent(steps))
    if (left === 0) return { activeTools: toolNames.filter((n) => n !== SEARCH_TOOL) }
    return { providerOptions: { openai: { maxToolCalls: left } } }
  }
}

type SourcePart = {
  sourceType: string
  url?: string
  title?: string
  providerMetadata?: Record<string, Record<string, unknown> | undefined>
}

/** Gathers a turn's `source` parts into the sources row: the pages the reply
    cites, http(s) only, one per URL, at most MAX_SOURCES. A page a search
    returned and the reply left uncited stays off the row (task 309): the row
    names what the reply drew on, so a reply that cites nothing gets none. A
    cited page keeps the text the reply cited from it as its preview (the
    search's own words, capped by sourcePreview); a page is never fetched. */
export function sourceCollector(): {
  add(part: SourcePart): void
  take(): SourceRef[]
  /** every page the turn's search returned or cited, once each (SEC 3) */
  returned(): string[]
} {
  const cited = new Map<string, SourceRef>()
  const found = new Set<string>()
  return {
    add(part) {
      if (part.sourceType !== 'url' || !part.url || !/^https?:\/\//i.test(part.url)) return
      /* Anthropic reports every search hit as a source (metadata: pageAge) and
         every citation in the text as another (metadata: citedText); a hit
         only joins the pages a link in the reply may open */
      const meta = part.providerMetadata?.anthropic
      if (meta && 'pageAge' in meta && !('citedText' in meta)) {
        found.add(part.url)
        return
      }
      const preview = sourcePreview(meta?.citedText)
      const had = cited.get(part.url)
      /* a page cited twice keeps its first words; a first cite with none takes the next's */
      if (had) {
        if (preview && !had.preview) had.preview = preview
        return
      }
      cited.set(part.url, {
        url: part.url,
        ...(part.title ? { title: part.title } : {}),
        ...(preview ? { preview } : {}),
      })
    },
    take() {
      return [...cited.values()].slice(0, MAX_SOURCES)
    },
    returned() {
      return [...new Set([...found, ...cited.keys()])]
    },
  }
}
