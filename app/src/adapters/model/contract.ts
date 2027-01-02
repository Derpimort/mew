/* The model-adapter contract — ONE source of truth for the per-provider request
   quirks that would otherwise drift as inlined literals. The unified aiAdapter
   READS from it (token ceiling, default model, required headers, reasoning
   budget) and the wire tests ASSERT against it: the class of bug where OpenAI
   shipped `max_tokens` on a model that only accepts a newer param name (a 400
   every turn → silent fall to the rules floor) stays a single edit here,
   guarded by contract.test.ts against the real outgoing request body.

   Pure data + types. No SDK, no fetch, no I/O — importable from a unit test. */

import type { Settings } from '../../domain/types'
import type { RemoteProvider } from './aiAdapter'
import { claudePlanSearchRefusal, searchRefusalFor } from './searchRefusals'
import { DEFAULT_MODEL } from './defaultModels'

/** The provider keys MEW can place a conversational model call through. The
    deterministic `rules` floor isn't a network provider, so it has no contract. */
export type ProviderKey = 'anthropic' | 'openai' | 'ollama'

export interface ProviderContract {
  /** The request field that caps generated tokens ON THE WIRE. The unified
      adapter never spells this name — it passes the SDK's normalized
      `maxOutputTokens` and the SDK maps it per provider — but the wire tests
      pin it so the mapping can't silently regress to the deprecated
      `max_tokens` (the quirk that bit us: platform.openai.com/docs deprecated
      it for newer models). Anthropic's Messages API takes `max_tokens`
      (docs.claude.com/en/api/messages — required field); the SDK's OpenAI
      provider speaks the Responses API, which takes `max_output_tokens`.
      Ollama's OpenAI-compatible surface would take `max_tokens`, but MEW sends
      no cap there — the server default governs — so this is null. */
  tokenLimitParam: 'max_tokens' | 'max_output_tokens' | null

  /** A safe ceiling for the token cap, chosen to sit WITHIN the default
      model's output cap so a request can never 400 on an over-limit value.
      null when MEW sends no cap (Ollama). */
  tokenCeiling: number | null

  /** Static headers MEW itself must put on the wire, beyond what the AI SDK
      already sends (auth, versioning, content type are the SDK's job). Only
      Anthropic needs one: the explicit opt-in that allows a browser-origin
      call with a BYO key. The keyless probe (validate.ts) reuses it, so the
      opt-in can't drift between the chat path and the Test button. */
  requiredHeaders: Readonly<Record<string, string>>

  /** The default model id when the user hasn't typed one. MUST equal the
      matching field in domain/types.ts DEFAULT_SETTINGS (asserted in
      contract.test.ts) so the picker default and the adapter fallback can't
      diverge. */
  defaultModel: string

  /** Pre-tool reasoning capture (#166). null ⇒ this provider's MEW path can't
      surface a thinking stream, so `showReasoning` is a no-op for it (OpenAI,
      Ollama). When set, the adapter asks the model to think before acting and
      streams that plan back.
        · budgetTokens — the model's internal thinking budget. Anthropic's
          extended thinking requires ≥ 1024; this is the room to plan, NOT what
          the user sees.
        · displayChars — the visible slice cap on the captured plan, so the note
          stays short (the AC's ≤300 tokens ≈ ~1200 chars; we sit well under). */
  reasoning: { budgetTokens: number; displayChars: number } | null

  /** Cited web research (PLANNER 4): true when this provider runs a hosted web
      search MEW can hand the model as a tool. A transport that reaches the
      provider another way (a plan sign-in, say) and offers no hosted search
      sets `AiAdapterSpec.hostedSearch: false`, which wins over this. */
  hostedSearch: boolean
}

/* Anthropic — BYO key, browser-direct through the SDK provider. `max_tokens` is
   required by the Messages API; 32000 sits inside every current model's output
   cap (128K on claude-sonnet-5, 64K on the smallest, Haiku 4.5 — and the model
   field is freeform, so the ceiling must be safe whichever the user types). It
   is intentionally unreachable for a 1–3 sentence MEW turn — it exists as the
   runaway-cost guard on the user's own key, not a target. */
const ANTHROPIC: ProviderContract = {
  tokenLimitParam: 'max_tokens',
  tokenCeiling: 32000,
  // the SDK sets x-api-key + anthropic-version; the browser-direct opt-in is
  // the one header MEW must add itself (key stays on-device, sent only to
  // api.anthropic.com — the privacy law this header exists to serve).
  requiredHeaders: { 'anthropic-dangerous-direct-browser-access': 'true' },
  defaultModel: DEFAULT_MODEL.anthropic, // the id lives in ./defaultModels (PERF 14)
  /* extended thinking (#166): the AI SDK surfaces it as a reasoning stream.
     HOW to request it is model-dependent (see anthropicThinking below); the
     budget here only reaches pre-4.6 models. 1500 is just above Anthropic's
     1024 minimum — enough headroom to plan a multi-item placement without
     inviting a long, costly deliberation; the visible slice is capped tighter. */
  reasoning: { budgetTokens: 1500, displayChars: 600 },
  hostedSearch: true,
}

/** Major and minor version from a family-first Anthropic id
    (`claude-<family>-<major>[-<minor>]`); 0.0 for a legacy version-first id. */
function anthropicVersion(model: string): { major: number; minor: number } {
  const m = /^claude-(?:opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d+))?/.exec(model)
  return { major: m ? parseInt(m[1], 10) : 0, minor: m?.[2] ? parseInt(m[2], 10) : 0 }
}

/** The web-search tool every Anthropic model takes (PLANNER 4, task 309):
    `web_search_20250305`, the factory name @ai-sdk/anthropic@4.0.49 exports.
    Anthropic's Server tools page: "The _20260209 versions of the web tools
    default to the code execution caller only; earlier versions default to
    ["direct"]." Called directly, each search answers in its own
    web_search_tool_result block that the next round of MEW's tool loop sends
    back and the model reads, a failed search is its own error block, and no
    code container holds the owner's query. The later versions run the search
    from code (dynamic filtering): a code run that searches past max_uses ends
    with an error, and its state lives in a container MEW's rounds would have
    to carry. The installed factory for 20260209 cannot set `allowed_callers`,
    so the direct default of this version is the documented way to it. */
export const ANTHROPIC_WEB_SEARCH = 'webSearch_20250305'

/** How to ask a given Anthropic model to think (#166). The wire changed under
    us: 4.6+ models (and the whole 5 family) take `thinking: {type: 'adaptive'}`
    and REJECT the old `budget_tokens` with a 400 — the deprecated shape on 4.6
    became an error on Sonnet 5 / Opus 4.7+ / Fable 5. Pre-4.6 models are the
    inverse: they still require the explicit budget. Parsed from the model id
    (family-first, `claude-<family>-<major>[-<minor>]`) so the freeform Settings
    field keeps working for either generation; legacy version-first ids
    (`claude-3-5-sonnet-…`) don't match and correctly fall to the budget shape. */
export function anthropicThinking(
  model: string
): { type: 'adaptive' } | { type: 'enabled'; budgetTokens: number } {
  const { major, minor } = anthropicVersion(model)
  const adaptive = major > 4 || (major === 4 && minor >= 6)
  return adaptive
    ? { type: 'adaptive' }
    : { type: 'enabled', budgetTokens: ANTHROPIC.reasoning!.budgetTokens }
}

/* OpenAI — BYO key through the SDK provider, which speaks the Responses API
   (`/v1/responses`); its cap field is `max_output_tokens`, and the deprecated
   `max_tokens` the gpt-5.x family rejects can never reappear (wire-pinned).
   4096 sits well within the model's output cap. On the gpt-5 family the
   model's hidden reasoning counts against this cap too, so 1024 could run out
   mid-reply on a searched, cited answer or a day proposal (PLANNER 4); 4096
   leaves room for both and still guards a runaway turn on the user's key. */
const OPENAI: ProviderContract = {
  tokenLimitParam: 'max_output_tokens',
  tokenCeiling: 4096,
  requiredHeaders: {}, // SDK sets Authorization + Content-Type
  defaultModel: DEFAULT_MODEL.openai, // the id lives in ./defaultModels (PERF 14)
  /* MEW doesn't request reasoning summaries on the Responses path; leave it
     off rather than ship a half-feature (#166). */
  reasoning: null,
  hostedSearch: true,
}

/* Ollama — fully local, through the SDK's openai-compatible provider against
   the user's server (`<ollamaUrl>/v1`). MEW sends no token cap (the server
   default governs, exactly as the retired hand-rolled adapter left it). */
const OLLAMA: ProviderContract = {
  tokenLimitParam: null,
  tokenCeiling: null,
  requiredHeaders: {}, // SDK sets Content-Type; a local server needs no auth
  defaultModel: DEFAULT_MODEL.ollama, // the id lives in ./defaultModels (PERF 14)
  reasoning: null, // local path: no reasoning stream wired (#166)
  hostedSearch: false, // a local server has no hosted search; the evidence table answers
}

/** The single source of truth. The adapter READS from this; it never
    re-declares the ceiling, headers, or default model. */
/** The remote providers Settings offers, on the web and the desktop alike, in its
    order. Settings draws its choice from this list, and csp.test.ts reads it: each
    one's origin must be in both builds' connect-src, so a provider added here and
    not to the policy fails there before it ships. */
export const REMOTE_OFFERS: ReadonlyArray<{ id: RemoteProvider; label: string }> = [
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'openai', label: 'OpenAI' },
]

/** Where the browser reaches each remote provider: the key's probe and its turns. */
export const REMOTE_ORIGIN: Readonly<Record<RemoteProvider, string>> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com',
}

export const PROVIDER_CONTRACT: Readonly<Record<ProviderKey, ProviderContract>> = {
  anthropic: ANTHROPIC,
  openai: OPENAI,
  ollama: OLLAMA,
}

/** The Settings line under the web-research switch (PLANNER 4), true to
    what a research question gets right now. Switch on with a key: when MEW
    searches, what it sends (it asks the model for general terms; the provider
    runs the search), and what the key pays: each search plus the tokens its
    results add. Prices change, so the line names none. Switch off: what
    answers research questions, and that the switch brings search back. A key
    whose provider turned search away this session: that, until the app next
    opens, and where to switch it on when the provider said it is off. A
    transport with its own access path adds its case here. `desktop`: the
    app runs in the desktop shell (the Claude plan route runs only there). */
export function webResearchNote(
  s: Pick<
    Settings,
    | 'modelLocation'
    | 'remoteProvider'
    | 'anthropicKey'
    | 'openaiKey'
    | 'modelAccess'
    | 'webResearch'
  >,
  desktop = true
): string {
  const table = "MEW's built-in evidence table"
  const on = s.webResearch !== 'off'
  if (s.modelLocation === 'local')
    return on
      ? `Your local model answers research questions from ${table}. Use an Anthropic or OpenAI key for live, cited web search.`
      : `Your local model answers research questions from ${table}. Switch to an Anthropic or OpenAI key and turn this on for live, cited web search.`
  /* the ChatGPT plan's transport (#241) runs MEW's tools only */
  if (s.remoteProvider === 'openai' && s.modelAccess === 'plan')
    return on
      ? `With your ChatGPT plan, research questions get answers from ${table}. Switch to your OpenAI key for live, cited web search.`
      : `With your ChatGPT plan, research questions get answers from ${table}. Switch to your OpenAI key and turn this on for live, cited web search.`
  /* the Claude plan's transport (ACCESS 2) runs the installed Claude Code, whose own
     WebSearch tool runs the searches under the owner's sign-in; the switch decides
     whether the child gets that tool. MEW asks for three searches a turn in its prompt;
     Claude Code has no per-turn cap of its own to set, so the line says "asks". */
  if (s.remoteProvider === 'anthropic' && s.modelAccess === 'plan') {
    if (!desktop)
      return `On the web, research questions get answers from ${table}. Open MEW on your desktop for live, cited web search through your Claude Code.`
    const refusal = claudePlanSearchRefusal()
    if (refusal)
      return `Claude Code turned web search away for this sign-in, so research questions get answers from what Claude knows and ${table}. MEW asks Claude Code again the next time you open the app${on ? '' : ' with this switch on'}.${refusal.switchedOff ? " Web search for your plan follows your Claude organization's settings." : ''}`
    return on
      ? `When you ask what research says, or about something current, Claude Code can search the web on your Claude plan, and MEW lists its sources under the reply. MEW asks it for up to three searches a turn, each in general terms. The searches count toward your plan's usage.`
      : `Research questions get answers from what Claude knows and ${table}. Switch this on and Claude Code runs live, cited web searches on your Claude plan.`
  }
  const openai = s.remoteProvider === 'openai'
  const provider = openai ? ('openai' as const) : ('anthropic' as const)
  const name = openai ? 'OpenAI' : 'Anthropic'
  const key = (openai ? s.openaiKey : s.anthropicKey).trim()
  if (!key || !PROVIDER_CONTRACT[provider].hostedSearch)
    return on
      ? `Research questions get answers from ${table}. Add your ${name} key for live, cited web search.`
      : `Research questions get answers from ${table}. Add your ${name} key and switch this on for live, cited web search.`
  /* a refusal reads first, switch on or off: either way search waits for the
     next time the app opens */
  const refusal = searchRefusalFor(provider, key)
  if (refusal) {
    const where = refusal.switchedOff
      ? provider === 'anthropic'
        ? ' An admin can switch web search on in the Claude Console under Settings → Capabilities.'
        : " Web search for this key follows your OpenAI organization's settings."
      : ''
    return `${name} turned web search away for this key, so research questions get answers from what the model knows and ${table}. MEW asks ${name} again the next time you open the app${on ? '' : ' with this switch on'}.${where}`
  }
  if (!on)
    return `Research questions get answers from what the model knows and ${table}. Switch this on and ${name} runs live, cited web searches, billed to your ${name} key.`
  return `When you ask what research says, or about something current, MEW can search the web, up to three searches a turn, and lists its sources under the reply. MEW asks for each search in general terms, and ${name} runs it. Each search is billed to your ${name} key, plus the tokens its results add.`
}

/** The Settings line under "Show the plan first" (#166). With a key, the switch buys a
    thinking budget, billed to the key. On the Claude plan there is no key: Claude Code
    decides when it thinks, and the switch shows what it shares. */
export function reasoningNote(s: Pick<Settings, 'remoteProvider' | 'modelAccess'>): string {
  return s.remoteProvider === 'anthropic' && s.modelAccess === 'plan'
    ? 'When Claude Code shares its thinking, see that plan, collapsed under each reply.'
    : 'Claude thinks before it acts; see that plan, collapsed under each reply. A little slower, costs a touch more on your key.'
}

/** The DEFAULT_SETTINGS field each provider's default model must match — the
    join contract.test.ts checks so the contract and the app defaults stay in
    lockstep. */
export const DEFAULT_MODEL_SETTING: Readonly<Record<ProviderKey, keyof Settings>> = {
  anthropic: 'anthropicModel',
  openai: 'openaiModel',
  ollama: 'ollamaModel',
}
