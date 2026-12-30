import type { AgentProbe, ClaudePlanRoute } from '../desktop'

export function claudeNote(message: string): Error {
  return Object.assign(new Error(message), { mewNote: message })
}

/* The models the Settings card offers, and the only values that start a turn. Rust's
   mew-agent PLAN_MODELS is the same list (model-select.test.ts reads it). */
export const CLAUDE_PLAN_MODELS = [
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'opus', label: 'Opus' },
  { id: 'fable', label: 'Fable' },
] as const

export const isClaudePlanModel = (model: string): boolean =>
  CLAUDE_PLAN_MODELS.some((offered) => offered.id === model)

/** Rust's MODEL_FIX: the saved model is outside the card's list. The fixing step and
    what follows from it, never a resend (task 95): the rules floor may already have
    acted on this message, and sending it again would act on it twice. */
export const CLAUDE_MODEL_FIX =
  'Choose a model under Use your Claude plan in Settings, and your next message uses it.'

export type ClaudeProbeState = 'web' | 'missing' | 'update' | 'signed-out' | 'ready'

export function claudeProbeState(desktop: boolean, probe?: AgentProbe | null): ClaudeProbeState {
  if (!desktop) return 'web'
  if (!probe?.installed) return 'missing'
  if (!probe.supported) return 'update'
  if (!probe.loggedIn) return 'signed-out'
  return 'ready'
}

/** One check of the install: the probe's answer, or, when the probe did not
    run (PERF 6: MEW's desktop side one reload away), the line its refusal
    gives. A probe that did not run says nothing about the install, so the
    card shows that line, never "install", as the ChatGPT card does. */
export async function checkClaude(
  probe: () => Promise<AgentProbe>
): Promise<{ probe: AgentProbe } | { error: string }> {
  try {
    return { probe: await probe() }
  } catch (reason) {
    return {
      error: reason instanceof Error ? reason.message : 'Check again to hear from Claude Code.',
    }
  }
}

/* Each line says what works, and how: where Claude Code comes from, the command that
   updates it, the command that signs it in. The card checks again when MEW gets focus
   back, and the next message checks again in chat, so "come back to MEW" is the step. */
export const CLAUDE_PROBE_FIXES: Record<Exclude<ClaudeProbeState, 'ready'>, string> = {
  web: 'Open MEW on your desktop to use your installed Claude Code.',
  missing: 'Install Claude Code from code.claude.com/docs/en/setup, then come back to MEW.',
  update:
    'Update Claude Code to 2.1.221 or newer: run claude update in a terminal, then come back to MEW.',
  'signed-out':
    'Sign in to Claude Code: run claude auth login in a terminal, then come back to MEW.',
}

export function claudeProbeFix(desktop: boolean, probe?: AgentProbe | null): string | null {
  const state = claudeProbeState(desktop, probe)
  return state === 'ready' ? null : CLAUDE_PROBE_FIXES[state]
}

/** How the card says the route MEW starts Claude Code on (task 195): what its turns run on,
    where they are billed, and the step that puts them on the plan. A route with no words
    here leaves the sign-in Claude Code reports as the line. */
export const CLAUDE_ROUTES: Record<ClaudePlanRoute, { said?: string; note?: string }> = {
  asIs: {},
  withoutKeys: {
    note: 'MEW sets the ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN in its environment aside for Claude Code here, so these turns count toward your plan.',
  },
  environmentKey: {
    said: 'signed in with the key in your environment',
    note: 'Claude Code here runs on the ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN in the environment MEW starts from, and turns through it are billed to that key. For your Claude plan, run claude auth login in a terminal, sign in with your Claude account, and come back to MEW: MEW then sets that key aside for Claude Code here.',
  },
  gateway: {
    said: 'running through your gateway',
    note: 'Claude Code here sends its turns through the gateway in ANTHROPIC_BASE_URL, with the environment MEW starts from as it is, and they are billed where that gateway sends them. For your Claude plan, unset ANTHROPIC_BASE_URL in the environment MEW starts from, then restart MEW.',
  },
}

/** The commands and variable names in the card's notes, which it sets as code. */
export const CLAUDE_NOTE_CODES = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'claude auth login',
  'claude auth logout',
  'apiKeyHelper',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
]

/** How the card words the sign-in Claude Code reports for the plan route, where the route
    has no words of its own (task 208). It reads the status probe's `authMethod`, the one
    field MEW reads besides `loggedIn`, and never a credential. A sign-in that bills
    elsewhere carries a line: where its turns are billed, and the step in Claude Code itself
    that puts them on the plan. The values are Claude Code's own (`claude auth status`); one
    with no words here reads plainly. */
export const CLAUDE_SIGN_INS: Record<string, { said: string; note?: string }> = {
  'claude.ai': { said: 'signed in with your Claude plan' },
  /* a claude setup-token token authenticates with the Claude subscription */
  oauth_token: { said: 'signed in with your Claude plan, through a token from claude setup-token' },
  /* a key Claude Code keeps from a Console sign-in, or one its settings set: a key in MEW's
     own environment is the environmentKey route's */
  api_key: {
    said: 'signed in with a Claude Console API key',
    note: 'Turns through Claude Code here are billed to that API key. For your Claude plan, run claude auth logout and then claude auth login in a terminal, sign in with your Claude account, and come back to MEW. If your Claude Code settings set ANTHROPIC_API_KEY in their env, take it out there as well.',
  },
  api_key_helper: {
    said: 'signed in with the key from apiKeyHelper',
    note: 'Claude Code here takes its key from apiKeyHelper in its settings, and turns through it are billed to that key. For your Claude plan, remove apiKeyHelper from your Claude Code settings, then come back to MEW.',
  },
  third_party: {
    said: 'signed in through a cloud provider',
    note: "Claude Code here runs through Amazon Bedrock, Google Cloud's Agent Platform or Microsoft Foundry, and turns through it are billed there. For your Claude plan, take CLAUDE_CODE_USE_BEDROCK, CLAUDE_CODE_USE_VERTEX or CLAUDE_CODE_USE_FOUNDRY out of your environment and your Claude Code settings, then restart MEW.",
  },
}

const routeLine = (route?: ClaudePlanRoute) =>
  route && Object.hasOwn(CLAUDE_ROUTES, route) ? CLAUDE_ROUTES[route] : null

const signIn = (authMethod?: string | null) =>
  authMethod && Object.hasOwn(CLAUDE_SIGN_INS, authMethod) ? CLAUDE_SIGN_INS[authMethod] : null

/** How the card words Claude Code's sign-in: the route's own words where it has them, else
    the sign-in Claude Code reports, by name. */
export function claudeSignedIn(authMethod?: string | null, route?: ClaudePlanRoute): string {
  return routeLine(route)?.said ?? signIn(authMethod)?.said ?? 'signed in'
}

/** The line under the sign-in: the route's, else the sign-in's, or null. */
export function claudeSignInNote(
  authMethod?: string | null,
  route?: ClaudePlanRoute
): string | null {
  return routeLine(route)?.note ?? signIn(authMethod)?.note ?? null
}

/* Fix lines Rust's claude_start answers with, passed to the user as written. Tauri rejects
   a command's Err(String) with the bare string, not an Error. */
/** Rust's answer when Local tool server is off, the same rule as CLAUDE_MODEL_FIX:
    the step, then what is true (task 95). */
export const CLAUDE_TOOLS_OFF =
  'Turn on Local tool server in Settings, and your next message uses it.'

export const CLAUDE_START_FIXES = [
  CLAUDE_PROBE_FIXES.missing,
  CLAUDE_PROBE_FIXES.update,
  CLAUDE_PROBE_FIXES['signed-out'],
  CLAUDE_TOOLS_OFF,
  CLAUDE_MODEL_FIX,
]

/** Rust's START_FIX, the same rule as CLAUDE_MODEL_FIX: the step, then what is true. */
export const CLAUDE_START_FIX =
  'Claude Code failed to start. Restart MEW, and your next message starts it fresh.'

export function claudeStartNote(error: unknown): Error {
  const message = typeof error === 'string' ? error : error instanceof Error ? error.message : ''
  return claudeNote(CLAUDE_START_FIXES.includes(message) ? message : CLAUDE_START_FIX)
}

export const CLAUDE_MCP_FIX =
  'Claude Code could not connect to MEW’s tool server. Turn Local tool server off and on in Settings, and your next message uses it.'
