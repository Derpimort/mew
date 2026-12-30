/* PLANNER 4: cited web research for a keyed model turn.

   With the Settings switch on (the default) and a provider that runs a hosted
   search (Anthropic, OpenAI), the turn's tool map gains that provider's own
   web-search tool. The provider runs the searches, so nothing new leaves the
   webview and the CSP is unchanged; the user's key pays for them. At most
   SEARCHES_PER_TURN searches run in one turn, counted across every step of
   the tool loop. The pages the reply drew on come back as `source` stream
   parts; `sourceCollector` turns them into the `{ sources }` chunk the store
   pins under the reply.

   Factory names are the ones the installed packages export:
   @ai-sdk/anthropic@4.0.49 `tools.webSearch_20260209` / `tools.webSearch_20250305`
   (picked per model id by `anthropicWebSearch`), @ai-sdk/openai@4.0.58
   `tools.webSearch` with the Responses `maxToolCalls` cap.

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
import { evidenceFor, evidenceLine } from '../../domain/evidence'
import type { SourceRef } from '../../domain/types'
import type { AiAdapterSpec } from './aiAdapter'
import { PROVIDER_CONTRACT, anthropicWebSearch } from './contract'
import { clearSearchRefusals, recordSearchRefusal, searchRefusalFor } from './searchRefusals'
import type { ChatTurn } from './types'

/** The tool's key in the SDK tool map; both providers name it this on the wire. */
export const SEARCH_TOOL = 'web_search'
/** The most searches one chat turn may run, across all its steps. */
export const SEARCHES_PER_TURN = 3
/** The most sources pinned under one reply. */
export const MAX_SOURCES = 5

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
    budget; null when search is off for this spec. A fresh tool per turn: the
    step planner below lowers its cap as the turn spends searches. */
export function searchToolFor(spec: AiAdapterSpec): Tool | null {
  if (!searchOn(spec)) return null
  if (spec.provider === 'anthropic')
    return anthropic.tools[anthropicWebSearch(spec.model)]({ maxUses: SEARCHES_PER_TURN }) as Tool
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
    the tool's key, including searches Anthropic runs from its own code step. */
export function searchesSpent(steps: ReadonlyArray<StepLike>): number {
  return steps.reduce((n, s) => n + s.toolCalls.filter((c) => c.toolName === SEARCH_TOOL).length, 0)
}

/** Per-step plan for the search budget, for streamText's `prepareStep`: each
    step may run only what the turn has left, and once the budget is spent the
    search tool leaves the request. `toolNames` is every key in the turn's tool
    map. Anthropic's cap lives on the tool itself (`max_uses`), which the SDK
    re-reads for every step, so the planner lowers it in place on this turn's
    own tool object. */
export function searchStepPlanner(
  spec: AiAdapterSpec,
  tool: Tool,
  toolNames: readonly string[]
): (opts: {
  steps: ReadonlyArray<StepLike>
}) =>
  | { activeTools: string[] }
  | { providerOptions: Record<string, Record<string, number>> }
  | undefined {
  return ({ steps }) => {
    const left = Math.max(0, SEARCHES_PER_TURN - searchesSpent(steps))
    if (left === 0) return { activeTools: toolNames.filter((n) => n !== SEARCH_TOOL) }
    if (spec.provider === 'openai') return { providerOptions: { openai: { maxToolCalls: left } } }
    const args = (tool as { args?: { maxUses?: number } }).args
    if (args) args.maxUses = left
    return undefined
  }
}

/** The model's guidance while search is on: when to search, how to keep the
    user's details inside MEW, how to cite, and how to say what the evidence
    is worth. Every line says what to do (the positive-voice rule). */
export const RESEARCH_GUIDANCE = `Web research is on: you can search the web, up to ${SEARCHES_PER_TURN} searches a turn, and the pages you use show as sources under your reply.
- Search when the user asks what research or the evidence says, or asks about something current. Plan the week itself from the week you see.
- Search the general question in public terms, for example "does scheduling leisure reduce enjoyment". Keep names, calendar details and private notes inside MEW.
- Say how strong the evidence is, in plain words: "several trials agree", "one small study", or "observational: shows a link". Where the studies are thin or split, say so in a few words and give your best practical advice.
- Keep the reply short; the sources row carries the links.`

/** The evidence-table entries for the user's latest message, as a context
    note; empty when the message is no research question the table covers. */
export function evidenceNote(thread: readonly ChatTurn[]): string {
  const last = [...thread].reverse().find((t) => t.role === 'user')?.text ?? ''
  const hits = evidenceFor(last)
  if (!hits.length) return ''
  return `\n\n<evidence>\nMEW's evidence table covers this question. Answer from it, give its strength in plain words, and add newer findings when you search:\n${hits
    .map((e) => `- ${evidenceLine(e)}`)
    .join('\n')}\n</evidence>`
}

/** The papers a keyed reply quotes from MEW's evidence table, as the sources
    row shows them: each entry for the question whose author and year
    ("Leroy, 2009") the reply names. The row falls back to these when the
    provider returned no pages of its own. */
export function evidenceCited(thread: readonly ChatTurn[], reply: string): SourceRef[] {
  const last = [...thread].reverse().find((t) => t.role === 'user')?.text ?? ''
  return evidenceFor(last)
    .filter((e) => {
      const author = e.cite.split(/[\s,]/)[0]
      const year = e.cite.match(/\b\d{4}\b/)?.[0]
      if (!author || !year) return false
      const esc = author.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      return new RegExp(`\\b${esc}\\b[^\\n]{0,24}?\\b${year}\\b`).test(reply)
    })
    .map((e) => ({ url: e.url, title: e.cite }))
    .slice(0, MAX_SOURCES)
}

type SourcePart = {
  sourceType: string
  url?: string
  title?: string
  providerMetadata?: Record<string, Record<string, unknown> | undefined>
}

/** Gathers a turn's `source` parts into the sources row: http(s) pages only,
    one per URL, at most MAX_SOURCES. Pages the reply cites come first; a turn
    that searched but cited nothing shows the pages its searches returned. */
export function sourceCollector(): { add(part: SourcePart): void; take(): SourceRef[] } {
  const cited = new Map<string, SourceRef>()
  const found = new Map<string, SourceRef>()
  return {
    add(part) {
      if (part.sourceType !== 'url' || !part.url || !/^https?:\/\//i.test(part.url)) return
      const ref: SourceRef = { url: part.url, ...(part.title ? { title: part.title } : {}) }
      /* Anthropic reports every search hit as a source (metadata: pageAge) and
         every citation in the text as another (metadata: citedText) */
      const meta = part.providerMetadata?.anthropic
      const hitOnly = !!meta && 'pageAge' in meta && !('citedText' in meta)
      const into = hitOnly ? found : cited
      if (!into.has(ref.url)) into.set(ref.url, ref)
    },
    take() {
      const pick = cited.size ? cited : found
      return [...pick.values()].slice(0, MAX_SOURCES)
    },
  }
}
