/* Task 313: a failed ChatGPT-plan turn says what failed, in plain words. The
   owner chose the plan, typed a plain question, and got the keyless floor's
   answer with "Connect a model in Settings…" under it, then "(the model was
   out of reach just now — I handled this myself.)": the store's catch-all,
   which told them nothing they could act on, beside a tip to connect a model
   they had connected.

   Each row drives the store's own turn through the real AI SDK and the plan's
   real transport (chatgptPlan.ts) on a stand-in Responses wire, with the
   failure shapes OpenAI documents for plan usage (Sign in with ChatGPT,
   "Errors and recovery" and "Models and inference", read 2027-01-02):
   - a Responses error object `{ error: { code, message, param } }` with its
     HTTP status, for each documented `subscription_sharing_*` code;
   - a direct-admission body `{ "detail": "…" }` before a stream opens
     (401, 403, 503);
   - `response.failed` inside a 200 stream (a usage limit can arrive there).
   The shell's own refusals arrive as Tauri gives them: a plain string. No
   plan sign-in exists here: the token is a fixture string. Only `Date` is
   faked. */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { brainMock, desktopMock, fakeDb, freshStore, notifyMock, storageMock } from './storeHarness'

/* the plan's session as the desktop shell holds it */
const plan = vi.hoisted(() => ({
  token: 'stand-in-plan-access-7Qx3',
  /* 'in': a token; 'none': nothing held; or a string the shell rejects with */
  session: 'in' as 'in' | 'none' | { refuse: string },
}))

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  chatGptAccessToken: async () => {
    if (plan.session === 'none') return null
    if (plan.session !== 'in') throw plan.session.refuse
    return { token: plan.token, expiresAt: Date.now() + 3_600_000 }
  },
}))

import { useMew } from '../store'
import { setLoggerSink } from '../../adapters/logger'
import { setChatGptPlanIssue } from '../../adapters/model/planState'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
/* a plain question, as the owner typed one: the floor has no action for it */
const QUESTION = 'why do my mondays always feel so long?'
/* the catch-all the owner got, and the floor's tip for a device with no model */
const CATCH_ALL = /out of reach just now/
const CONNECT_TIP = /Connect a model in Settings/

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const apiError = (status: number, code: string, message: string, param: string | null = null) =>
  json(status, { error: { message, type: 'invalid_request_error', param, code } })
function sse(events: unknown[]): Response {
  const enc = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(c) {
        for (const e of events) c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`))
        c.close()
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } }
  )
}
/* the Response object a stream's lifecycle events carry, whole (the Responses
   streaming reference): created, in progress, then failed with its error */
const responseObject = (status: string, error: unknown = null) => ({
  id: 'resp_stand_in',
  object: 'response',
  created_at: 1781091600,
  status,
  model: 'gpt-test-plan',
  output: [],
  error,
  incomplete_details: null,
})
const created = (n: number) => ({
  type: n === 0 ? 'response.created' : 'response.in_progress',
  sequence_number: n,
  response: responseObject('in_progress'),
})

/* what the stand-in wire answers this row with; null: the wire is never reached */
let answer: (() => Response | Promise<Response>) | null = null
let requests = 0
const logged: string[] = []

beforeAll(async () => {
  await import('../../adapters/model/aiAdapter')
  await import('../../adapters/model/chatgptPlan')
}, 30_000)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(WED)
  plan.session = 'in'
  answer = null
  requests = 0
  logged.length = 0
  setChatGptPlanIssue(null)
  const keep = (...args: unknown[]) =>
    logged.push(
      args
        .map((a) => (a instanceof Error ? `${a.message} ${a.stack ?? ''}` : JSON.stringify(a)))
        .join(' ')
    )
  setLoggerSink({ error: keep, warn: keep, info: keep, debug: keep, log: keep } as never)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      if (String(url) !== 'https://api.openai.com/v1/responses')
        throw new Error(`no stand-in for ${String(url)}`)
      requests++
      if (!answer) throw new Error('(premise) this row reaches no wire')
      return answer()
    })
  )
  await freshStore(useMew, {
    at: WED,
    settings: {
      sustenance: 'off',
      modelLocation: 'remote',
      remoteProvider: 'openai',
      modelAccess: 'plan',
      chatgptPlanModel: 'gpt-test-plan',
      webResearch: 'off',
    },
    pristine,
  })
})
afterEach(() => {
  setLoggerSink(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** the turn's MEW lines, after the owner's question */
async function turn(): Promise<string[]> {
  const before = useMew.getState().chat.length
  await useMew.getState().speak(QUESTION)
  return useMew
    .getState()
    .chat.slice(before)
    .filter((m) => m.role === 'mew')
    .map((m) => m.body)
}

/** the line that says why the plan turn failed: the turn's last MEW line */
function why(lines: string[]): string {
  expect(lines.length, '(premise) the floor answered and a line says why').toBeGreaterThan(1)
  const said = lines.join('\n')
  expect(said, 'not the catch-all').not.toMatch(CATCH_ALL)
  expect(said, 'no tip to connect the model the owner connected').not.toMatch(CONNECT_TIP)
  return lines.at(-1) ?? ''
}

describe('task 313: a failed ChatGPT-plan turn says why, in plain words', () => {
  it('not signed in (the sign-in never finished): says so, and names the way to sign in', async () => {
    plan.session = 'none'
    const line = why(await turn())
    expect(requests, 'nothing goes to OpenAI').toBe(0)
    expect(line).toMatch(/ChatGPT plan isn't signed in/)
    expect(line).toMatch(/Continue with ChatGPT in Settings/)
  })

  it("the sign-in expired (the shell's renewal was refused for good): says it expired", async () => {
    plan.session = {
      refuse: 'Choose Continue with ChatGPT to sign in again; the saved session expired.',
    }
    const line = why(await turn())
    expect(requests).toBe(0)
    expect(line).toMatch(/ChatGPT sign-in has expired/)
    expect(line).toMatch(/Continue with ChatGPT in Settings/)
  })

  it("the shell could not renew the sign-in (no answer from OpenAI's sign-in): says the connection", async () => {
    plan.session = { refuse: 'ChatGPT could not renew the session; try again shortly.' }
    const line = why(await turn())
    expect(requests).toBe(0)
    expect(line).toMatch(/couldn't reach OpenAI to renew your ChatGPT sign-in/)
    expect(line).toMatch(/connection/)
  })

  it('the saved sign-in could not be read on this device: says so', async () => {
    plan.session = { refuse: 'the OS secret store could not be read' }
    const line = why(await turn())
    expect(line).toMatch(/couldn't read your saved ChatGPT sign-in/)
  })

  it('no network (the request never reached OpenAI): says OpenAI could not be reached', async () => {
    answer = () => {
      throw new TypeError('Failed to fetch')
    }
    const line = why(await turn())
    expect(line).toMatch(/couldn't reach OpenAI/)
    expect(line).toMatch(/connection/)
    expect(line).not.toMatch(/busy/)
  })

  it('the plan limit (429 subscription_sharing_usage_limit_exceeded): says the limit and where to see it', async () => {
    answer = () =>
      apiError(
        429,
        'subscription_sharing_usage_limit_exceeded',
        'You have reached your usage limit for this app.'
      )
    const line = why(await turn())
    expect(line).toMatch(/usage limit/)
    expect(line).toMatch(/Usage/)
    expect(line).not.toMatch(/busy/)
  })

  it('the plan limit arriving as response.failed inside the stream: the same words', async () => {
    answer = () =>
      sse([
        created(0),
        created(1),
        {
          type: 'response.failed',
          sequence_number: 2,
          response: responseObject('failed', {
            code: 'subscription_sharing_usage_limit_exceeded',
            message: 'You have reached your usage limit for this app.',
          }),
        },
      ])
    const line = why(await turn())
    expect(line).toMatch(/usage limit/)
    expect(line).not.toMatch(/busy/)
  })

  it('not eligible (403 subscription_sharing_user_not_eligible): says the account or workspace cannot use its plan here', async () => {
    answer = () =>
      apiError(
        403,
        'subscription_sharing_user_not_eligible',
        'ChatGPT plan usage is not available for this user.'
      )
    const line = why(await turn())
    expect(line).toMatch(/account or workspace/)
    expect(line).not.toMatch(/API key/)
  })

  it('a refused request (400 subscription_sharing_unsupported_capability): says OpenAI refused it, with its own short reason', async () => {
    answer = () =>
      apiError(
        400,
        'subscription_sharing_unsupported_capability',
        "The 'tools[0]' input is not supported with ChatGPT plan usage.",
        'tools[0]'
      )
    const line = why(await turn())
    expect(line).toMatch(/^\(OpenAI refused the request: /)
    expect(line).toMatch(/The 'tools\[0\]' input is not supported with ChatGPT plan usage/)
  })

  it('the subscriber could not be validated (401 subscription_sharing_invalid_user): says the sign-in was not accepted', async () => {
    answer = () =>
      apiError(
        401,
        'subscription_sharing_invalid_user',
        'The subscriber context could not be validated.'
      )
    const line = why(await turn())
    expect(line).toMatch(/didn't accept your ChatGPT sign-in/)
    expect(line).toMatch(/Continue with ChatGPT in Settings/)
    expect(line).not.toMatch(/API key/)
  })

  it('direct admission turned the request away before a stream opened (401 {"detail"})', async () => {
    answer = () => json(401, { detail: 'Signed identity was not accepted.' })
    const line = why(await turn())
    expect(line).toMatch(/didn't accept your ChatGPT sign-in/)
    expect(line).not.toMatch(/API key/)
  })

  it('direct admission refused by policy (403 {"detail"}): says OpenAI turned it away, with the reason', async () => {
    answer = () => json(403, { detail: 'Requests from this region are not permitted.' })
    const line = why(await turn())
    expect(line).toMatch(/Requests from this region are not permitted/)
    expect(line).not.toMatch(/API key/)
  })

  it('plan requests unavailable just now (503 {"detail"}, 503 subscription_sharing_usage_unavailable)', async () => {
    answer = () => json(503, { detail: 'Direct routing is unavailable.' })
    expect(why(await turn())).toMatch(/OpenAI couldn't take ChatGPT plan requests just now/)
    answer = () =>
      apiError(503, 'subscription_sharing_usage_unavailable', 'Usage could not be checked.')
    expect(why(await turn())).toMatch(/OpenAI couldn't take ChatGPT plan requests just now/)
  })

  it('no token, request or account id, or email reaches a line, a log line or storage', async () => {
    const planted = [
      plan.token,
      'req_8f3a2b1c9d0e7f6a5b4c',
      'user-Zq81LmN0pQ2rS3tU',
      'owner@example.com',
    ]
    answer = () =>
      apiError(
        400,
        'subscription_sharing_unsupported_capability',
        `Request req_8f3a2b1c9d0e7f6a5b4c for user-Zq81LmN0pQ2rS3tU (owner@example.com) used ${plan.token}: the 'tools[0]' input is not supported.`,
        'tools[0]'
      )
    const lines = await turn()
    const stored = JSON.stringify({
      chat: [...fakeDb.chat.values()],
      memory: [...fakeDb.memory.values()],
      settings: fakeDb.settings,
    })
    for (const secret of planted) {
      expect(lines.join('\n'), `a line carries ${secret}`).not.toContain(secret)
      expect(logged.join('\n'), `a log line carries ${secret}`).not.toContain(secret)
      expect(stored, `storage carries ${secret}`).not.toContain(secret)
    }
    /* the reason still reads, with what was taken out marked */
    expect(lines.at(-1)).toMatch(/OpenAI refused the request: .*input is not supported/)
  })
})

describe('task 313 CONTROL: the key route keeps its own words', () => {
  it('a rejected API key (401 on a key, not the plan) still says the key was rejected', async () => {
    await freshStore(useMew, {
      at: WED,
      settings: {
        sustenance: 'off',
        modelLocation: 'remote',
        remoteProvider: 'openai',
        modelAccess: 'key',
        openaiKey: 'stand-in-openai-key',
        webResearch: 'off',
      },
      pristine,
    })
    answer = () => apiError(401, 'invalid_api_key', 'Incorrect API key provided.')
    const lines = await turn()
    expect(lines.at(-1)).toMatch(/your API key was rejected/)
  })
})
