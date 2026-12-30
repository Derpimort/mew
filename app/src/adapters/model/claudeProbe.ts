import type { AgentProbe } from '../desktop'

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

/* Task 195, the manager's ruling on review round 2: what the card says of the environment
   MEW starts Claude Code in, from the probe. Nothing is set aside without the owner's tap:
   a key or token in MEW's environment that sits above a plan sign-in is said, with one chip
   that offers the plan here (round 3: or above a token sign-in, with one chip that offers
   that), and after the tap one chip takes it back. */

/** The sign-in Claude Code reports for the plan: `claude auth login`. Review round 3, as
    ruled: Claude Code reports 'oauth_token' for a token from `claude setup-token` and for an
    ANTHROPIC_AUTH_TOKEN alike (measured on 2.1.336), so a token is said as a token sign-in,
    with no plan claim. */
const PLAN_METHODS = ['claude.ai']
const isPlanMethod = (method?: string | null) => !!method && PLAN_METHODS.includes(method)
const TOKEN_METHOD = 'oauth_token'
const TOKEN_READINGS =
  'A token from claude setup-token counts toward your plan, and an ANTHROPIC_AUTH_TOKEN in its settings is billed where it sends its turns.'

/** A sign-in Claude Code reports with the two set aside that ranks above a plan sign-in. */
function asideWords(method: string): string {
  if (method === 'api_key_helper') return 'the key helper (apiKeyHelper) in its settings'
  if (method === 'api_key') return 'a Claude Console API key it keeps'
  if (method === 'third_party') return 'your cloud provider'
  return 'another sign-in of its own'
}

const KEY_LINE =
  'Claude Code here runs on the ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN in the environment MEW starts from, and turns through it are billed to that key.'
const SET_ASIDE_LINE =
  'As you chose, MEW sets any ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN in its environment aside for the Claude Code it starts'

/** The card's chips: the offer of the plan, the offer of a token sign-in of Claude Code's
    own, and the tap back. */
export const CLAUDE_ROUTE_CHIPS = {
  aside: 'Run on your plan here',
  own: "Run on Claude Code's own sign-in here",
  back: 'Use the environment as it is',
} as const

export interface ClaudeRouteView {
  /** the sign-in in words, after the version; null leaves it to the sign-in Claude Code
      reports */
  said: string | null
  /** the line under it, or null */
  note: string | null
  /** the one chip it offers, or null */
  chip: keyof typeof CLAUDE_ROUTE_CHIPS | null
  /** the line's step sends the owner to a terminal, so the card keeps Check again beside
      it, as the signed-out state does */
  check?: true
}

/** What the card says of the route, from the probe and the owner's switch. */
export function claudeRouteView(
  probe: AgentProbe | null | undefined,
  keysAside = false
): ClaudeRouteView {
  const none: ClaudeRouteView = { said: null, note: null, chip: null }
  if (!probe) return none
  const method = probe.authMethod
  const tapped = probe.route === 'withoutKeys'
  /* a gateway in MEW's environment decides where its turns are billed, and MEW cannot see
     which, so it is said first, after the owner's tap too, with the chip back there (the
     look by eye, ruled). A cloud provider ranks above it, and is named as itself */
  if (probe.environmentGateway && method !== 'third_party') {
    const chip = tapped ? 'back' : null
    if (isPlanMethod(method))
      return {
        said: 'signed in with your Claude plan, through your gateway',
        note: 'Claude Code here sends its turns through the gateway in ANTHROPIC_BASE_URL, signed in with your Claude plan, and they are billed where that gateway sends them.',
        chip,
      }
    return {
      said: 'running through your gateway',
      note: tapped
        ? 'Claude Code here sends its turns through the gateway in ANTHROPIC_BASE_URL, and they are billed where that gateway sends them.'
        : 'Claude Code here sends its turns through the gateway in ANTHROPIC_BASE_URL, with the environment MEW starts from as it is, and they are billed where that gateway sends them.',
      chip,
    }
  }
  /* the owner's tap: the two set aside, said as the owner chose, with the chip back */
  if (tapped) {
    /* MEW sees a gateway in its own environment only, and one in Claude Code's own
       settings decides the billing, so the line ends as the offer does (the second look,
       ruled) */
    if (isPlanMethod(method))
      return {
        said: null,
        note: `${SET_ASIDE_LINE}, and your shell and your Claude Code settings stay as they are. Claude Code then signs in with your plan wherever its own settings send it.`,
        chip: 'back',
      }
    if (probe.loggedIn && method === TOKEN_METHOD)
      return {
        said: null,
        note: `${SET_ASIDE_LINE}. Claude Code then reports a token sign-in. ${TOKEN_READINGS}`,
        chip: 'back',
      }
    return {
      said: null,
      note: `${SET_ASIDE_LINE}.${
        probe.loggedIn && method
          ? ` Claude Code then signs in with ${asideWords(method)}, which ranks above your plan sign-in.`
          : ''
      }`,
      chip: 'back',
    }
  }
  /* a cloud provider ranks above every other sign-in, and is named as itself */
  if (method === 'third_party') return none
  /* a key or token in MEW's environment is said whatever the method the status reports
     (review round 3), but for the plan sign-in: where the status reports that, the card
     says the plan as reported */
  if (!probe.environmentKey || isPlanMethod(method)) return none
  const aside = probe.asideMethod
  if (isPlanMethod(aside))
    return {
      said: 'signed in with the key in your environment',
      note: `${KEY_LINE} Your Claude plan is signed in too: on your plan here, MEW sets those two aside for the Claude Code it starts, and your shell and your Claude Code settings stay as they are. Claude Code then signs in with your plan wherever its own settings send it.`,
      chip: keysAside ? null : 'aside',
    }
  if (aside === TOKEN_METHOD)
    return {
      said: 'signed in with the key in your environment',
      note: `${KEY_LINE} Claude Code also holds a token sign-in of its own: to run on it here, MEW sets those two aside for the Claude Code it starts, and your shell and your Claude Code settings stay as they are. ${TOKEN_READINGS}`,
      chip: keysAside ? null : 'own',
    }
  if (aside)
    return {
      said: 'signed in with the key in your environment',
      note: `${KEY_LINE} With those two set aside, Claude Code here signs in with ${asideWords(aside)}, which ranks above a plan sign-in.`,
      chip: null,
    }
  return {
    said: 'signed in with the key in your environment',
    note: `${KEY_LINE} For your Claude plan, run claude auth login in a terminal and come back to MEW: MEW then offers to run Claude Code here on your plan.`,
    chip: null,
    check: true,
  }
}

/** The commands and variable names in the card's notes, which it sets as code. */
export const CLAUDE_NOTE_CODES = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'claude auth login',
  'claude setup-token',
  'claude auth logout',
  'apiKeyHelper',
  /* the family of Claude Code's provider switches (BEDROCK, VERTEX, FOUNDRY, ANTHROPIC_AWS,
     ANTHROPIC_GOOGLE_CLOUD, MANTLE), so the line holds for each */
  'CLAUDE_CODE_USE_…',
]

/** How the card words the sign-in Claude Code reports for the plan route, where the route
    has no words of its own (task 208). It reads the status probe's `authMethod`, the one
    field MEW reads besides `loggedIn`, and never a credential. A sign-in that bills
    elsewhere carries a line: where its turns are billed, and the step in Claude Code itself
    that puts them on the plan. The values are Claude Code's own (`claude auth status`); one
    with no words here reads plainly. */
export const CLAUDE_SIGN_INS: Record<string, { said: string; note?: string; check?: true }> = {
  'claude.ai': { said: 'signed in with your Claude plan' },
  /* review round 3: a token from claude setup-token and an ANTHROPIC_AUTH_TOKEN both report
     'oauth_token' (measured on 2.1.336), so a token is said as one, with both readings */
  oauth_token: { said: 'signed in with a token', note: TOKEN_READINGS },
  /* a key Claude Code keeps from a Console sign-in, or one its settings set: a key in MEW's
     own environment is the environmentKey route's */
  api_key: {
    said: 'signed in with a Claude Console API key',
    note: 'Turns through Claude Code here are billed to that API key. For your Claude plan, run claude auth logout and then claude auth login in a terminal, sign in with your Claude account, and come back to MEW. If your Claude Code settings set ANTHROPIC_API_KEY in their env, take it out there as well.',
    check: true,
  },
  api_key_helper: {
    said: 'signed in with the key from apiKeyHelper',
    note: 'Claude Code here takes its key from apiKeyHelper in its settings, and turns through it are billed to that key. For your Claude plan, remove apiKeyHelper from your Claude Code settings, or ask whoever manages them, then come back to MEW.',
    check: true,
  },
  third_party: {
    said: 'signed in through a cloud provider',
    note: 'Claude Code here runs through the cloud provider that a CLAUDE_CODE_USE_… variable sets, and turns through it are billed there. For your Claude plan, take that variable out of your environment and your Claude Code settings, then restart MEW.',
  },
}

const signIn = (authMethod?: string | null) =>
  authMethod && Object.hasOwn(CLAUDE_SIGN_INS, authMethod) ? CLAUDE_SIGN_INS[authMethod] : null

/** How the card words Claude Code's sign-in: the route's own words where it has them
    (claudeRouteView's `said`), else the sign-in Claude Code reports, by name. */
export function claudeSignedIn(authMethod?: string | null, said?: string | null): string {
  return said ?? signIn(authMethod)?.said ?? 'signed in'
}

/** The line under the sign-in: the route's (claudeRouteView's `note`), else the sign-in's,
    or null. */
export function claudeSignInNote(authMethod?: string | null, note?: string | null): string | null {
  return note ?? signIn(authMethod)?.note ?? null
}

/** Whether Check again stays beside that line: the route's flag where the route has the
    line, else the sign-in's. Each step that ends "come back to MEW" carries it (the second
    look, ruled). */
export function claudeSignInCheck(
  authMethod: string | null | undefined,
  view: Pick<ClaudeRouteView, 'note' | 'check'>
): boolean {
  return view.note ? !!view.check : !!signIn(authMethod)?.check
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
