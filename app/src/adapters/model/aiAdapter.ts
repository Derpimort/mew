/* Unified model adapter on the Vercel AI SDK (#150) — one code path for EVERY
   conversational provider (Anthropic, OpenAI, and local Ollama; #152 retired the
   hand-rolled anthropic.ts / openai.ts / ollama.ts). The SDK owns the parts we
   kept getting wrong by hand:
     · request-param normalization — `maxOutputTokens` maps to each provider's
       real field, so the `max_tokens` vs `max_completion_tokens` 400 cannot recur;
     · streaming (`textStream`) and the multi-step tool loop (`stopWhen`);
     · retries on transient blips (local only — see maxRetries below).
   It still runs IN-BROWSER (key stays on-device; Ollama never leaves localhost)
   and keeps MEW's seams: tools bridge to the in-app executor via `runTool` (the
   only mutation path), and the adapter ids stay 'anthropic'/'openai'/'ollama' so
   selectAdapters + classifyFailure copy are unchanged. Provider quirks (default
   model, token ceiling, reasoning) read from the shared PROVIDER_CONTRACT
   (#149, #166). */

import {
  streamText,
  smoothStream,
  tool,
  jsonSchema,
  isStepCount,
  wrapLanguageModel,
  type LanguageModel,
  type Tool,
} from 'ai'
import type { PlanMode } from '../../domain/types'
import type { ChatTurn, ConverseChunk, ModelPort, ToolExecutor, WeekContext } from './types'
import { contextBlock, MEW_VOICE } from './types'
import { mewTools, runTool } from './tools'
import { isWebPart, searchWatch } from './webGate'
import { PROVIDER_CONTRACT, anthropicThinking } from './contract'
import { logger } from '../logger'
import { noteChatGptPlanError } from './planState'
import {
  RESEARCH_GUIDANCE,
  SEARCH_TOOL,
  evidenceCited,
  evidenceNote,
  isSearchRefusal,
  noteSearchRefused,
  searchCallOptions,
  searchRefusalNotice,
  searchStepPlanner,
  searchToolFor,
  sourceCollector,
} from './webResearch'

export type RemoteProvider = 'anthropic' | 'openai'

/** Everything the factory needs to reach one provider. A remote provider is a
    BYO key; Ollama is a keyless local server, so its credential IS the endpoint
    — the discriminated union keeps "which field authorizes this call" a
    compile-time fact instead of an overloaded string parameter.
    `webResearch` is the user's switch (Settings.webResearch, PLANNER 4);
    `hostedSearch` is the transport's capability flag: a transport that offers
    no hosted search sets it false, and absent means the provider's own
    capability (PROVIDER_CONTRACT.hostedSearch). */
export type AiAdapterSpec = {
  model: string
  reasoning?: boolean
  planMode?: PlanMode
  webResearch?: boolean
  hostedSearch?: boolean
  planAccess?: boolean
  fetch?: typeof fetch
} & ({ provider: RemoteProvider; apiKey: string } | { provider: 'ollama'; baseUrl: string })

/** One upfront sweep should place a day in ≤2 rounds (#102); 14 is headroom for a
    genuinely large plan, not room to thrash. The SDK enforces it via stopWhen. */
const MAX_STEPS = 14

/* The step cap hit mid-plan — pause gracefully with progress kept, never a dead
   stop (#153, word-for-word parity with the retired adapter's MAX_LOOP tail).
   Honest by construction: the SDK finishes the capped step's tool calls before
   stopping, so everything the message claims is saved really is. */
const STEP_CAP_PAUSE = `\n(that's a full turn of changes — everything I placed is saved and your plan's intact, I just paused here so every change is whole. say "keep going" and I'll pick the plan up right where I left off.)`

/* Anthropic's SSE deltas are chunky and network bursts drain the whole iterator
   in one microtask sweep — React batches those paints into one, and a reply
   reads as a paste (#281b). smoothStream re-chunks text word-by-word and yields
   the event loop between words, so each delta gets its own paint. Pinned by
   smoothing.test.ts against the installed SDK; the delay is smoothStream's own
   default pacing, not a typewriter effect (that stays out of scope). */
export const SMOOTHING = { delayInMs: 10, chunking: 'word' } as const

/* The honest activity label for a silent thinking window (#281a): 5-family
   models run adaptive thinking whether or not MEW requests it, so the stream
   carries reasoning parts the fast path used to drop — the user watched bare
   dots for the whole window. One MEW-voiced line, positive-only; it shows only
   while reasoning parts are actually streaming (no fake shimmer — the law). */
const THINKING_ACTIVITY: ConverseChunk = { activity: 'thinking it through…' }

/** A provider's own model. The SDK also takes a bare model id string and
    sends it to its default provider, the Vercel AI Gateway, which MEW's
    build replaces with a stub that refuses (gatewayStub.ts); so every model
    is built here, by its provider's factory, and the type holds each branch
    to that (bare-model-id-guard.test.ts). */
type ProviderModel = Exclude<LanguageModel, string>

/* PERF 4: each provider's package loads when it is the one chosen, from its
   own chunk (vite.config.ts), so a session on Anthropic never downloads
   OpenAI's package and the reverse. A package that fails to load fails the
   turn, and the store's chain carries it on to the next adapter, as it does
   when this file's own chunk fails. */
async function buildModel(spec: AiAdapterSpec): Promise<ProviderModel> {
  switch (spec.provider) {
    case 'openai': {
      const { createOpenAI } = await import('@ai-sdk/openai')
      return createOpenAI({ apiKey: spec.apiKey, ...(spec.fetch ? { fetch: spec.fetch } : {}) })(
        spec.model
      )
    }
    case 'ollama': {
      /* Ollama's OpenAI-compatible surface (`/v1`) through the official
         @ai-sdk/openai-compatible provider — maintained in the vercel/ai
         monorepo, versioned in lockstep with the SDK, no third-party maintainer
         risk (#152). Tools + streaming ride the same unified loop as the remote
         providers; a model that can't run them fails the turn and the store's
         chain lands on the rules floor, never a blocking error. */
      const { createOpenAICompatible } = await import('@ai-sdk/openai-compatible')
      return createOpenAICompatible({
        name: 'ollama',
        baseURL: `${spec.baseUrl.replace(/\/$/, '')}/v1`,
      })(spec.model)
    }
    default: {
      // browser-direct: Anthropic requires this header (from the contract) to
      // allow a web-origin call
      const { createAnthropic } = await import('@ai-sdk/anthropic')
      return createAnthropic({
        apiKey: spec.apiKey,
        headers: { ...PROVIDER_CONTRACT.anthropic.requiredHeaders },
      })(spec.model)
    }
  }
}

/** Tidy a raw thinking dump into one short, human-readable line and cap it (#166).
    The model's internal reasoning can run long and chatty; the user sees a brief
    plan, not a transcript — collapse whitespace, trim, and clip to the contract's
    displayChars at a word boundary with an ellipsis when it overruns. */
function trimReasoning(raw: string, max: number): string {
  const clean = raw.replace(/\s+/g, ' ').trim()
  if (clean.length <= max) return clean
  const cut = clean.slice(0, max)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`
}

/* `reasoning` opts the turn into pre-tool thinking capture (#166). Off (the
   default) the adapter runs exactly as before — the plain textStream path, no
   thinking requested, so no cost/latency change. On, AND only for a provider
   whose contract declares a reasoning budget, we ask the model to think first
   and stream that plan back ahead of the reply. */
export function createAiAdapter(spec: AiAdapterSpec): ModelPort {
  const reasoningCfg = spec.reasoning ? PROVIDER_CONTRACT[spec.provider].reasoning : null

  return {
    id: spec.provider, // keep ids stable so the store's fallback chain + honest-error copy match
    async *converse(
      thread: ChatTurn[],
      ctx: WeekContext,
      exec: ToolExecutor,
      signal?: AbortSignal
    ): AsyncIterable<ConverseChunk> {
      /* the chosen provider's model and, with research on, its search
         tool: the turn's first await loads that provider's package (PERF 4) */
      const model = await buildModel(spec)
      const search = await searchToolFor(spec)
      /* Whether a MEW tool ran this turn: a rerun after that could repeat a
         change, so the search refusal below reruns only a turn that has
         neither acted nor streamed. The adapter sees every tool the same way,
         so a read counts too. */
      let acted = false
      /* One run of the turn, with or without the provider's search tool. */
      const run = async function* (search: Tool | null): AsyncGenerator<ConverseChunk> {
        /* MEW tools → SDK tools. `execute` runs in-browser and calls the store
         executor (the ONLY mutation path); the SDK drives the multi-step loop.
         The registry is geared by Settings.planMode (#293): 'off' hides
         propose_scenarios, 'always' lowers its offer floor to two items. */
        /* PLANNER 4: with web research on, the provider's own search tool joins
         the map (the provider runs it; no MEW executor involved), capped per
         turn by the step planner below. */
        const tools = Object.fromEntries([
          ...mewTools(spec.planMode).map((t) => [
            t.name,
            tool({
              description: t.description,
              inputSchema: jsonSchema(t.parameters as Parameters<typeof jsonSchema>[0]),
              execute: (args: unknown) => {
                acted = true
                return runTool(t.name, args, exec)
              },
              ...(spec.planAccess
                ? {
                    providerOptions: {
                      openai: {
                        namespace: {
                          name: 'mew',
                          description:
                            'Read and shape the owner’s week through MEW’s confirmed tools.',
                        },
                      },
                    },
                  }
                : {}),
            }),
          ]),
          ...(search ? [[SEARCH_TOOL, search]] : []),
        ])
        const voice = search ? `${MEW_VOICE}\n\n${RESEARCH_GUIDANCE}` : MEW_VOICE
        /* the evidence table's entry for a research question rides the per-turn
         context, so every model (local ones included) answers from it */
        const context = `${contextBlock(ctx)}${evidenceNote(thread)}`
        const sources = sourceCollector()
        /* SEC 3: from the turn's first web result, every page its search returned,
           each time that list grows: a link in the reply opens only to these */
        let linkableSent = -1
        const linkableNow = function* (): Generator<ConverseChunk> {
          const urls = sources.returned()
          if (urls.length === linkableSent) return
          linkableSent = urls.length
          yield { linkable: urls }
        }
        /* the reply's words, so a keyed answer that quotes the evidence table
           can pin its paper when the provider returned no pages */
        let replyText = ''
        // v7 routes stream errors to onError and ends the stream WITHOUT throwing.
        // Capture it and rethrow after the stream so the store's chain sees the
        // failure (honest classification + failover) — never a silent empty turn.
        let streamErr: unknown = null
        /* the last step's finish reason: 'tool-calls' at stream end means the
         step cap cut the loop while the model still wanted to act (#153). */
        let finishReason: string | null = null
        /* dev-only latency attribution (#281): one debug line per turn — request
         start → first stream part → first text delta — so pre-reply dead air
         (the API side) and delta coalescing (the paint side) stay separable on
         a live key, before and after any tuning. logger.debug is dev-gated, so
         production consoles stay silent. */
        const t0 = performance.now()
        let firstPartMs: number | null = null
        let firstTextSeen = false
        const markPart = () => {
          firstPartMs ??= Math.round(performance.now() - t0)
        }
        const markText = () => {
          if (firstTextSeen) return
          firstTextSeen = true
          logger.debug('model/stream-timing', {
            provider: spec.provider,
            firstPartMs,
            firstTextMs: Math.round(performance.now() - t0),
          })
        }
        const result = streamText({
          /* SEC 3: the watch marks the turn searched as the provider's stream
             passes its first web result, before the SDK runs a tool called
             after it; runTool then offers each change instead of making it */
          model: wrapLanguageModel({
            model,
            middleware: searchWatch(() => exec.markSearched?.()),
          }),
          /* Anthropic prompt caching (#153): the frozen MEW_VOICE gets the cache
           breakpoint — on Anthropic's wire the prefix INCLUDING the tool
           definitions up to that block is cached, and the per-turn context
           block sits after it, uncached. Other providers take the same prompt
           as one plain string; only Anthropic needs the split, because the
           breakpoint must land between frozen and per-turn content. */
          instructions: spec.planAccess
            ? undefined
            : spec.provider === 'anthropic'
              ? [
                  {
                    role: 'system',
                    content: voice,
                    providerOptions: { anthropic: { cacheControl: { type: 'ephemeral' } } },
                  },
                  { role: 'system', content: context },
                ]
              : `${voice}\n\n${context}`,
          messages: thread.map((t) => ({ role: t.role, content: t.text })),
          tools,
          stopWhen: isStepCount(MAX_STEPS),
          /* the per-turn search budget (PLANNER 4): each step may spend only
           what the turn has left; a spent budget takes the tool off the request */
          ...(search ? { prepareStep: searchStepPlanner(spec, search, Object.keys(tools)) } : {}),
          // normalized by the SDK to each provider's real field — no max_tokens vs
          // max_completion_tokens. Ceiling from the shared contract (#149); Ollama
          // declares none (contract null), so the local server default governs,
          // exactly as the retired hand-rolled adapter left it.
          maxOutputTokens: spec.planAccess
            ? undefined
            : (PROVIDER_CONTRACT[spec.provider].tokenCeiling ?? undefined),
          /* Anthropic-only request options (namespaced; other providers get none):
           · cacheControl at the call level → the request's top-level
             cache_control, which auto-marks the last message — so history and
             the intra-turn tool loop reuse the whole prefix on every round
             trip (#153, parity with the retired adapter's two breakpoints);
           · thinking — extended reasoning, only when opted in (#166); the SDK
             surfaces the result as reasoning parts on the stream. The SHAPE is
             model-dependent (contract): 4.6+/5-family take {type:'adaptive'}
             and 400 on a budget; pre-4.6 still require the explicit budget.
             Reasoning off ⇒ no thinking field, so MEW adds no extra cost. */
          ...(spec.provider === 'anthropic'
            ? {
                providerOptions: {
                  anthropic: {
                    cacheControl: { type: 'ephemeral' },
                    ...(reasoningCfg ? { thinking: anthropicThinking(spec.model) } : {}),
                  },
                },
              }
            : spec.planAccess
              ? {
                  /* the ChatGPT plan's Responses transport (#241): MEW's voice
                     and context ride the instructions, and a search cap, when
                     the transport searches, joins the same options */
                  providerOptions: {
                    openai: {
                      store: false,
                      instructions: `${voice}\n\n${context}`,
                      ...(search ? searchCallOptions(spec).openai : {}),
                    },
                  },
                }
              : search
                ? { providerOptions: searchCallOptions(spec) }
                : {}),
          /* Two retry policies, split by what stands behind the adapter (#152):
           · remote (anthropic/openai) — OFF. Resilience is the store's chain
             (remote → local → rules floor); failing FAST hands the turn to the
             next adapter instead of parking it on a backoff timer (the slice-1
             decision, PR #156). One source of resilience, not two.
           · ollama — the SDK's own jittered exponential backoff (2 retries,
             the retired withRetry's schedule). The only thing behind the local
             model is the deterministic rules floor, and a local server reloading
             a model 503s routinely: one blip should clear on a retry, not
             degrade the turn (#116 behavior, preserved). */
          maxRetries: spec.provider === 'ollama' ? 2 : 0,
          /* word-granular deltas with the event loop yielded between words, so
           every delta can paint (#281b). Applies to the one stream both loops
           read; tool-loop parts pass through it untouched (smoothing.test.ts). */
          experimental_transform: smoothStream(SMOOTHING),
          abortSignal: signal,
          /* MEW sends no telemetry. Off, the SDK also skips its tracing hook,
           which outside Node leaves a turn with no output (a refused first
           request) holding one unobserved rejected promise */
          telemetry: { isEnabled: false },
          onError: (e: { error: unknown }) => {
            if (spec.planAccess) noteChatGptPlanError(e.error)
            streamErr = e.error
          },
        })

        /* How every turn ends, whichever path streamed it. Order is the honesty
         order: a captured failure first (the store's chain must see it — never
         a silent empty turn), then the user's stop (v7 ends the stream CLEANLY
         on abort; the store's contract is a rejection it reads against
         signal.aborted for the "(stopped — what's above stands.)" copy, #117 —
         so an aborted turn always throws, as the hand-rolled adapters did),
         and only a turn that truly ran out of steps mid-plan gets the pause. */
        const epilogue = function* (): Generator<ConverseChunk> {
          /* the pages the reply drew on (PLANNER 4), pinned under it whatever
           happens next: a reply that streamed keeps its sources */
          const found = sources.take()
          const refs = found.length ? found : evidenceCited(thread, replyText)
          if (refs.length) yield { sources: refs }
          if (streamErr) throw streamErr
          if (signal?.aborted) throw new DOMException('the user stopped this turn', 'AbortError')
          if (finishReason === 'tool-calls') yield STEP_CAP_PAUSE
        }

        /* A silent thinking window (#281a): a run of reasoning parts with nothing
         visible streaming. The first part of a window yields ONE activity chunk
         (deduped here — the store just shows the latest label); anything the
         user can see or that acts (text, a tool call) closes the window, so a
         later thinking stretch in the same turn may announce itself again. */
        let inThinkingWindow = false
        const thinkingWindowOpens = function* (): Generator<ConverseChunk> {
          if (inThinkingWindow) return
          inThinkingWindow = true
          yield THINKING_ACTIVITY
        }
        const thinkingWindowCloses = () => {
          inThinkingWindow = false
        }

        if (!reasoningCfg) {
          /* the reply-text path: thinking was not REQUESTED, but adaptive models
           (the 5-family default) think anyway and stream reasoning parts — the
           switch used to drop them, leaving bare dots for the whole window
           (#281a). Surface each window as one honest activity chunk; the reply
           deltas and the loop bookkeeping are unchanged. */
          for await (const part of result.stream) {
            markPart()
            switch (part.type) {
              case 'reasoning-start':
              case 'reasoning-delta':
                yield* thinkingWindowOpens()
                break
              case 'reasoning-end':
                thinkingWindowCloses()
                break
              case 'text-delta':
                thinkingWindowCloses()
                markText()
                replyText += part.text
                if (part.text) yield part.text
                break
              case 'tool-call':
                thinkingWindowCloses()
                break
              case 'source':
                sources.add(part)
                break
              case 'error':
                streamErr = part.error
                break
              case 'finish':
                finishReason = part.finishReason
                break
            }
            if (isWebPart(part)) yield* linkableNow()
          }
          yield* epilogue()
          return
        }

        /* reasoning ON: walk the full stream so we can pull the model's thinking
         BEFORE any tool runs or any reply text shows. We accumulate reasoning
         deltas and flush the captured plan exactly once — at the latest, the
         instant the model stops thinking and starts acting/speaking — so the
         snapshot always lands ahead of the first mutation, satisfying "what did
         it plan?" (#166). */
        let reasoningBuf = ''
        let flushed = false
        const flushReasoning = function* (): Generator<ConverseChunk> {
          if (flushed) return
          flushed = true
          const snap = trimReasoning(reasoningBuf, reasoningCfg.displayChars)
          if (snap) yield { reasoning: snap }
        }

        for await (const part of result.stream) {
          markPart()
          switch (part.type) {
            case 'reasoning-start':
              // the same honest activity as the fast path (#281a) — the note
              // capture below is untouched, so the flush-once contract holds
              yield* thinkingWindowOpens()
              break
            case 'reasoning-delta':
              yield* thinkingWindowOpens()
              reasoningBuf += part.text
              break
            case 'reasoning-end':
              thinkingWindowCloses()
              yield* flushReasoning()
              break
            case 'text-delta':
              // first visible token: the plan is settled — emit it before the reply
              thinkingWindowCloses()
              markText()
              replyText += part.text
              yield* flushReasoning()
              if (part.text) yield part.text
              break
            case 'tool-call':
              // a tool is about to run: the plan must be on the record first
              thinkingWindowCloses()
              yield* flushReasoning()
              break
            case 'source':
              sources.add(part)
              break
            case 'error':
              streamErr = part.error
              break
            case 'finish':
              finishReason = part.finishReason
              break
          }
          if (isWebPart(part)) yield* linkableNow()
        }
        // a thinking-only turn (no text, no tool) still surfaces its plan
        yield* flushReasoning()
        yield* epilogue()
      }

      /* PLANNER 4: a provider can turn the search tool away (an organization
         whose admin has web search switched off answers with a 400). Search
         then stays off for this key for the session, and the reply says so
         once. Before MEW acted or anything streamed, the turn runs once more
         with MEW's own tools. After that, the turn ends where it stands, and
         the line says everything above went through: a rerun could repeat a
         change. Any other failure keeps its usual path through the store's
         chain. */
      let streamed = false
      try {
        for await (const chunk of run(search)) {
          streamed = true
          yield chunk
        }
      } catch (e) {
        if (!search || signal?.aborted || !isSearchRefusal(e)) throw e
        noteSearchRefused(spec, e)
        logger.debug('model/search-refused', { provider: spec.provider, acted, streamed })
        if (acted || streamed) {
          /* after tool cards alone, the line opens its own row */
          const line = searchRefusalNotice(spec, true)
          yield streamed ? line : line.trimStart()
          return
        }
        yield* run(null)
      }
      const notice = searchRefusalNotice(spec)
      if (notice) yield notice
    },
  }
}
