import { chatGptAccessToken } from '../desktop'
import { createAiAdapter } from './aiAdapter'
import { noteChatGptPlanError, setChatGptPlanIssue, type ChatGptPlanIssue } from './planState'
import type { ModelPort } from './types'

const RESPONSES_URL = 'https://api.openai.com/v1/responses'
const UNSUPPORTED_FIELDS = [
  'background',
  'conversation',
  'max_output_tokens',
  'max_tool_calls',
  'metadata',
  'moderation',
  'multi_agent',
  'prompt',
  'prompt_cache_retention',
  'safety_identifier',
  'temperature',
  'top_logprobs',
  'top_p',
  'truncation',
  'user',
  'previous_response_id',
] as const

function systemText(item: unknown): string {
  if (!item || typeof item !== 'object') return ''
  const content = (item as { content?: unknown }).content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((part) =>
      part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string'
        ? (part as { text: string }).text
        : ''
    )
    .filter(Boolean)
    .join('\n')
}

/* SEC 6: the plan's session lives in the desktop shell, and each request reads its
   access token there. A sign-out, an expiry or a revoked session between two steps
   of a turn ends the turn at the next step, before that request goes out, with
   this line. It reads true whether the turn had already acted or the keyless floor
   then takes the message. */
const SIGNED_OUT =
  'Your ChatGPT plan is signed out. Choose Continue with ChatGPT in Settings to sign in again'

/* the adapter's apiKey slot: each request's own header carries the token */
const READ_PER_REQUEST = 'read-per-request'

/* Task 313: what a failed plan turn says, by what failed. The store puts a
   transport's own line (mewNote) where its catch-all would be, so each line
   names the class in plain words and one next step, with no promise about
   when. Lines end without a full stop: the store closes the sentence. The
   classes follow OpenAI's plan-usage errors ("Errors and recovery", Sign in
   with ChatGPT), and the shell's own refusals (mew-chatgpt), which reach the
   webview as plain strings. */
const SIGN_IN = 'Choose Continue with ChatGPT in Settings to sign in'
/* a refusal the plan gives again and again: the way round it that Settings has */
const TO_KEY = 'Settings can switch MEW to a key of your own'
export const PLAN_LINES = {
  notSignedIn: `Your ChatGPT plan isn't signed in on this device. ${SIGN_IN}`,
  expired: `Your ChatGPT sign-in has expired. ${SIGN_IN} again`,
  renew:
    "MEW couldn't reach OpenAI to renew your ChatGPT sign-in. Check this device's connection, then try again",
  unreadable: `MEW couldn't read your saved ChatGPT sign-in on this device. ${SIGN_IN} again`,
  offline: "MEW couldn't reach OpenAI. Check this device's connection, then try again",
  /* OpenAI's pages: the code alone gives no reset time, and the limit can be
     this app's own, so the line names neither a time nor an empty plan */
  limit:
    "Your ChatGPT plan has reached its usage limit for MEW. Wait for it to reset; ChatGPT's settings show it under Usage",
  notEligible: `OpenAI says this ChatGPT account or workspace can't use its plan in other apps. ${TO_KEY}`,
  unavailable: "OpenAI couldn't take ChatGPT plan requests just now. Try again",
  slowDown: 'OpenAI asked MEW to slow down just now. Try again',
  notAccepted: (reason: string) =>
    `OpenAI didn't accept your ChatGPT sign-in${reason ? ` (${reason})` : ''}. ${SIGN_IN} again`,
  refused: (reason: string) => `OpenAI refused the request: ${reason}. ${TO_KEY}`,
  stopped: (reason: string) => `OpenAI stopped the reply: ${reason}. Try again`,
  unreadableReply: "OpenAI's reply came in a shape MEW can't read. Try again",
  /* the shell's sentences end in their own step ("; try again", "; sign in again") */
  shell: (reason: string) => `Your ChatGPT sign-in could not be used: ${reason}`,
  other: (reason: string) => `The request to your ChatGPT plan failed: ${reason}. Try again`,
} as const

/** A reason from OpenAI or the shell, made safe to show and log: one line,
    no email, link, key, token, or request or account id, and at most 160
    characters, cut at a word. An id or token is a run of 12 or more
    characters with a digit and a capital, three digits, or an id's prefix;
    OpenAI's error codes stay, as lowercase words joined by underscores. */
export function planReason(text: string): string {
  const line = text
    .replace(/\s+/g, ' ')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '…')
    .replace(/\bhttps?:\/\/\S+/gi, '…')
    .replace(/\bBearer\s+\S+/gi, 'Bearer …')
    .replace(/[A-Za-z0-9][\w+/=.~-]{11,}/g, (run) =>
      /\d/.test(run) &&
      (/[A-Z]/.test(run) ||
        (run.match(/\d/g) ?? []).length >= 3 ||
        /^(?:sk|req|resp|user|org|acct|proj|sess)[-_]/i.test(run))
        ? '…'
        : run
    )
    .trim()
    .replace(/[.\s]+$/, '')
  if (line.length <= 160) return line
  const cut = line.slice(0, 160)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 120))}…`
}

interface PlanFailure {
  line: string
  issue?: Exclude<ChatGptPlanIssue, null>
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')
const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : null

/** The parts of a failed request's answer: a Responses error object (HTTP, or a
    stream's `error` or `response.failed` frame), or a direct-admission
    `{ "detail": "…" }` body */
function answerOf(err: Record<string, unknown>): {
  code: string
  message: string
  detail: string
  frame: boolean
} {
  let data: unknown = err.data
  if (data == null && typeof err.responseBody === 'string') {
    try {
      data = JSON.parse(err.responseBody)
    } catch {
      data = null
    }
  }
  const body = record(data)
  const frame = body?.type === 'response.failed' || body?.type === 'error'
  const error =
    body?.type === 'response.failed'
      ? record(record(body.response)?.error)
      : (record(body?.error) ?? (body?.type === 'error' ? body : null))
  return {
    code: text(error?.code),
    message: text(error?.message),
    detail: text(body?.detail),
    frame,
  }
}

/** The shell's refusal (mew-chatgpt's ServiceError text), by what it says */
function shellFailure(said: string): PlanFailure {
  if (/session expired/i.test(said)) return { line: PLAN_LINES.expired, issue: 'signed-out' }
  if (
    /could not renew|could not connect|could not be fetched|networking is unavailable/i.test(said)
  )
    return { line: PLAN_LINES.renew }
  if (/secret store|could not be read/i.test(said)) return { line: PLAN_LINES.unreadable }
  return { line: PLAN_LINES.shell(planReason(said) || 'no reason given') }
}

/** What a plan-route failure was, in the owner's words; null leaves it to the
    store (a reply that broke after it began, or a stop) */
export function planFailure(err: unknown): PlanFailure | null {
  if (typeof err === 'string') return shellFailure(err)
  const e = record(err)
  if (!e) return null
  const name = text(e.name)
  if (name === 'AbortError') return null
  const status = typeof e.statusCode === 'number' ? e.statusCode : undefined
  if (name === 'TypeError' || (status === undefined && e.isRetryable === true))
    return { line: PLAN_LINES.offline }
  if (name === 'AI_TypeValidationError' || name === 'AI_JSONParseError')
    return { line: PLAN_LINES.unreadableReply }
  if (status === undefined) {
    const said = text(e.message)
    return said ? { line: PLAN_LINES.other(planReason(said)) } : null
  }
  const { code, message, detail, frame } = answerOf(e)
  /* the reply began, then the connection broke: the store's own line */
  if (status >= 200 && status < 300) return null
  const reason = planReason(message || detail) || code || `HTTP ${status}`
  switch (code) {
    case 'subscription_sharing_usage_limit_exceeded':
      return { line: PLAN_LINES.limit, issue: 'usage-limit' }
    case 'subscription_sharing_user_not_eligible':
      return { line: PLAN_LINES.notEligible, issue: 'not-eligible' }
    case 'subscription_sharing_invalid_user':
      return { line: PLAN_LINES.notAccepted(''), issue: 'signed-out' }
    case 'subscription_sharing_usage_unavailable':
    case 'subscription_sharing_user_unavailable':
      return { line: PLAN_LINES.unavailable }
  }
  if (frame && status >= 500) return { line: PLAN_LINES.stopped(reason) }
  if (status === 401) return { line: PLAN_LINES.notAccepted(planReason(detail || message)) }
  if (status === 429) return { line: PLAN_LINES.slowDown }
  if (status >= 500) return { line: PLAN_LINES.unavailable }
  return { line: PLAN_LINES.refused(reason) }
}

/** The error a failed plan turn ends with: its line as the store's mewNote and
    as its message, so a log line carries the same safe words and nothing of
    OpenAI's answer beyond them. A line the transport already wrote (a sign-out
    between two steps) and a stop go on as they are. */
function planError(err: unknown): unknown {
  if (typeof record(err)?.mewNote === 'string') return err
  const failure = planFailure(err)
  if (!failure) return err
  if (failure.issue) setChatGptPlanIssue(failure.issue)
  return Object.assign(new Error(failure.line), { name: 'ChatGptPlanError', mewNote: failure.line })
}

export const chatGptPlanFetch: typeof fetch = async (input, init) => {
  if (String(input) !== RESPONSES_URL || (init?.method ?? 'POST') !== 'POST') {
    throw new Error('ChatGPT plan requests must use the Responses API endpoint.')
  }
  const access = await chatGptAccessToken()
  if (!access) {
    setChatGptPlanIssue('signed-out')
    throw Object.assign(new Error(SIGNED_OUT), { mewNote: SIGNED_OUT })
  }
  const headers = new Headers(init?.headers)
  headers.set('authorization', `Bearer ${access.token}`)
  const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
  for (const field of UNSUPPORTED_FIELDS) delete body[field]
  body.store = false
  body.stream = true
  if (Array.isArray(body.input)) {
    const system = body.input
      .filter(
        (item) =>
          item &&
          typeof item === 'object' &&
          (item as { type?: unknown }).type === 'message' &&
          (item as { role?: unknown }).role === 'system'
      )
      .map(systemText)
      .filter(Boolean)
    if (system.length) {
      body.instructions = [body.instructions, ...system].filter(Boolean).join('\n\n')
      body.input = body.input.filter(
        (item) =>
          !item ||
          typeof item !== 'object' ||
          (item as { type?: unknown }).type !== 'message' ||
          (item as { role?: unknown }).role !== 'system'
      )
    }
  }
  const response = await fetch(input, {
    ...init,
    headers,
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    const copy = response.clone()
    const body = (await copy.json().catch(() => null)) as { error?: { code?: string } } | null
    noteChatGptPlanError({ code: body?.error?.code })
  }
  return response
}

export async function createChatGptPlanAdapter(model: string): Promise<ModelPort> {
  const access = await chatGptAccessToken().catch((err: unknown) => {
    throw planError(err)
  })
  if (!access) {
    throw Object.assign(new Error(PLAN_LINES.notSignedIn), {
      name: 'ChatGptPlanError',
      mewNote: PLAN_LINES.notSignedIn,
    })
  }
  setChatGptPlanIssue(null)
  const plan = createAiAdapter({
    provider: 'openai',
    apiKey: READ_PER_REQUEST,
    model,
    planAccess: true,
    fetch: chatGptPlanFetch,
  })
  return {
    id: plan.id,
    async *converse(thread, ctx, exec, signal) {
      try {
        yield* plan.converse(thread, ctx, exec, signal)
      } catch (err) {
        throw signal?.aborted ? err : planError(err)
      }
    },
  }
}
