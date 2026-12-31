/* Adapter selection + graceful fallback. The configured adapter is tried
   first; any failure (no key, network, malformed output) falls through to the
   deterministic rules floor — never a blocking error (PRD §9). */

import type { Settings } from '../../domain/types'
import type { AiAdapterSpec } from './aiAdapter'
/* the default ids alone, not the whole contract: this module rides in main
   (PERF 14, task 203) */
import { DEFAULT_MODEL } from './defaultModels'
import { keyless } from './keylessChunk'
import type { ChatTurn, ModelPort, ToolExecutor, WeekContext } from './types'

export type {
  ChatTurn,
  BatchArgs,
  RuleToTodoArgs,
  CompleteArgs,
  UncompleteArgs,
  DuplicateArgs,
  EditArgs,
  FindSlotArgs,
  ForgetArgs,
  ListBlocksArgs,
  MergeArgs,
  ModelPort,
  MoveArgs,
  ToolExecutor,
  ToolOffer,
  WeekContext,
  OfferChoicesArgs,
  PlaceSpec,
  PlanArgs,
  ProposeScenariosArgs,
  ProposeWeekArgs,
  RelativeMoveArgs,
  ResizeArgs,
  SuggestSlotsArgs,
  RemoveArgs,
  RememberAllArgs,
  ReorderPrioritiesArgs,
  PlanningContextArgs,
  ProposeDayArgs,
  SplitArgs,
  SwapArgs,
  FreeSpec,
  ChoiceOption,
  ScenarioTaskSpec,
} from './types'
export { CHOICES_POSTED } from './choicesPosted'
export { classifyFailure, type FailureKind } from './retry'
export type { RemoteProvider } from './aiAdapter'
/* The guided-setup key probe (#161) lives in './validate': plain fetch, no SDK.
   The key screens import it from there directly, so it stays in their lazy
   chunk; a re-export here would put it on the entry's static chain, and the
   build's `app` group (vite.config.ts, PERF 17) would then ship it in main. */

/* The Vercel AI SDK + its provider packages load lazily — the app must not pay
   for them until a conversational model is actually spoken to; a zero-key
   session stays on the rules floor and never imports them. Every non-rules
   provider (Anthropic, OpenAI, local Ollama) runs through the one unified
   adapter (#150, #152). */
function createLazyAi(spec: AiAdapterSpec): ModelPort {
  let real: Promise<ModelPort> | null = null
  const get = () => {
    real ??= import('./aiAdapter').then((m) => m.createAiAdapter(spec))
    return real
  }
  return {
    id: spec.provider,
    async *converse(
      thread: ChatTurn[],
      ctx: WeekContext,
      exec: ToolExecutor,
      signal?: AbortSignal
    ) {
      yield* (await get()).converse(thread, ctx, exec, signal)
    },
  }
}

function createLazyChatGpt(model: string): ModelPort {
  let real: Promise<ModelPort> | null = null
  const get = () => {
    real ??= import('./chatgptPlan').then((m) => m.createChatGptPlanAdapter(model))
    return real
  }
  return {
    id: 'openai',
    async *converse(
      thread: ChatTurn[],
      ctx: WeekContext,
      exec: ToolExecutor,
      signal?: AbortSignal
    ) {
      yield* (await get()).converse(thread, ctx, exec, signal)
    },
  }
}

function createLazyClaude(options: {
  model: string
  reasoning?: boolean
  planMode?: Settings['planMode']
  webResearch?: boolean
  keysAside?: boolean
}): ModelPort {
  let real: Promise<ModelPort> | null = null
  const get = () => {
    real ??= import('./claudeCode').then((m) => m.createClaudeCodeAdapter(options))
    return real
  }
  return {
    id: 'anthropic',
    async *converse(
      thread: ChatTurn[],
      ctx: WeekContext,
      exec: ToolExecutor,
      signal?: AbortSignal
    ) {
      yield* (await get()).converse(thread, ctx, exec, signal)
    },
  }
}

/* PERF 8 (task 119): the rules floor rides the keyless floor's chunk, which
   hydrate starts. A turn that reaches the floor awaits that one loader; while
   the chunk stays out, the floor says the reload line with its chip through
   the executor, and the week stays as it is (lazy-load rule 7). */
function createLazyRules(now: () => Date, planMode: Settings['planMode']): ModelPort {
  return {
    id: 'rules',
    async *converse(
      thread: ChatTurn[],
      ctx: WeekContext,
      exec: ToolExecutor,
      signal?: AbortSignal
    ) {
      const floor = await keyless.load()
      if (!floor) {
        exec.keylessOut?.()
        return
      }
      yield* floor.createRulesAdapter(now, planMode).converse(thread, ctx, exec, signal)
    },
  }
}

export function selectAdapters(settings: Settings, now: () => Date): ModelPort[] {
  const chain: ModelPort[] = []
  /* pre-tool reasoning capture is opt-in (#166); the adapter further no-ops it
     for any provider whose contract has no reasoning budget, so this flag is
     safe to pass through unconditionally. */
  const reasoning = settings.showReasoning
  /* plan mode's auto-offer gear (#293) rides into every adapter the same way:
     models get a re-geared tool registry, the rules floor a routing floor —
     one setting, identical meaning keyed or keyless. */
  const planMode = settings.planMode
  /* cited web research (PLANNER 4), on unless the user switched it off; the
     adapter adds the search tool only where the provider hosts one */
  const webResearch = settings.webResearch !== 'off'
  if (settings.modelLocation === 'remote') {
    if (settings.remoteProvider === 'anthropic' && settings.modelAccess === 'plan') {
      chain.push(
        createLazyClaude({
          model: settings.claudePlanModel || 'sonnet',
          reasoning,
          planMode,
          webResearch,
          keysAside: settings.claudeKeysAside === true,
        })
      )
    } else if (settings.remoteProvider === 'openai' && settings.modelAccess === 'plan') {
      chain.push(createLazyChatGpt(settings.chatgptPlanModel || DEFAULT_MODEL.openai))
    } else if (settings.remoteProvider === 'openai' && settings.openaiKey.trim()) {
      chain.push(
        createLazyAi({
          provider: 'openai',
          apiKey: settings.openaiKey.trim(),
          model: settings.openaiModel || DEFAULT_MODEL.openai,
          reasoning,
          planMode,
          webResearch,
        })
      )
    } else if (settings.remoteProvider !== 'openai' && settings.anthropicKey.trim()) {
      chain.push(
        createLazyAi({
          provider: 'anthropic',
          apiKey: settings.anthropicKey.trim(),
          model: settings.anthropicModel || DEFAULT_MODEL.anthropic,
          reasoning,
          planMode,
          webResearch,
        })
      )
    }
  }
  if (settings.modelLocation === 'local') {
    chain.push(
      createLazyAi({
        provider: 'ollama',
        baseUrl: settings.ollamaUrl,
        /* parity with the remote branches (#152): an emptied model field falls
           back to the contract default instead of riding an empty id to the
           server. */
        model: settings.ollamaModel || DEFAULT_MODEL.ollama,
        reasoning,
        planMode,
        webResearch,
      })
    )
  }
  chain.push(createLazyRules(now, planMode))
  return chain
}
