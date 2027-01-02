import { chatGptAccessToken } from '../desktop'
import { createAiAdapter } from './aiAdapter'
import { noteChatGptPlanError, setChatGptPlanIssue } from './planState'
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
  if (!(await chatGptAccessToken())) {
    throw new Error('Choose Continue with ChatGPT in Settings to connect your plan.')
  }
  setChatGptPlanIssue(null)
  return createAiAdapter({
    provider: 'openai',
    apiKey: READ_PER_REQUEST,
    model,
    planAccess: true,
    fetch: chatGptPlanFetch,
  })
}
