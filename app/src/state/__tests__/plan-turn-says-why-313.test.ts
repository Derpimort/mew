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
  /* 'in': a token; 'none': nothing held; a string the shell rejects with; or
     an Error the desktop seam rejects with (its side did not load) */
  session: 'in' as 'in' | 'none' | { refuse: string } | { error: string },
}))

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  chatGptAccessToken: async () => {
    if (plan.session === 'none') return null
    if (plan.session !== 'in' && 'error' in plan.session) throw new Error(plan.session.error)
    if (plan.session !== 'in') throw plan.session.refuse
    return { token: plan.token, expiresAt: Date.now() + 3_600_000 }
  },
}))

import { useMew } from '../store'
import { setLoggerSink } from '../../adapters/logger'
import { setChatGptPlanIssue } from '../../adapters/model/planState'
import { NOT_LOADED } from '../firstUse'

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
/* each log call's level and arguments, as the sink got them */
const entries: { level: string; args: unknown[] }[] = []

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
  entries.length = 0
  setChatGptPlanIssue(null)
  const keep =
    (level: string) =>
    (...args: unknown[]) => {
      entries.push({ level, args })
      logged.push(
        args
          .map((a) => (a instanceof Error ? `${a.message} ${a.stack ?? ''}` : JSON.stringify(a)))
          .join(' ')
      )
    }
  setLoggerSink({
    error: keep('error'),
    warn: keep('warn'),
    info: keep('info'),
    debug: keep('debug'),
    log: keep('log'),
  } as never)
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
/* the store closes a transport's line so when the floor answered the turn */
const handled = (line: string) => `(${line} — I handled this one myself.)`
const usageLimit = (status: number) =>
  apiError(
    status,
    'subscription_sharing_usage_limit_exceeded',
    'You have reached your usage limit for this app.'
  )

/* Each row reads its whole line aloud: true first, and one next step in
   plain words (sign in in Settings, check the connection, wait for the
   limit, try again, or switch to a key), never a promise about when. */
describe('task 313: a failed ChatGPT-plan turn says why, in plain words', () => {
  it('the plan chosen and no sign-in held (a sign-in that did not finish): says so and names Continue with ChatGPT', async () => {
    plan.session = 'none'
    expect(why(await turn())).toBe(
      handled(
        "Your ChatGPT plan isn't signed in on this device. Choose Continue with ChatGPT in Settings to sign in"
      )
    )
    expect(requests, 'nothing goes to OpenAI').toBe(0)
  })

  it("the sign-in expired (the shell's renewal was refused for good)", async () => {
    plan.session = {
      refuse: 'Choose Continue with ChatGPT to sign in again; the saved session expired.',
    }
    expect(why(await turn())).toBe(
      handled(
        'Your ChatGPT sign-in has expired. Choose Continue with ChatGPT in Settings to sign in again'
      )
    )
    expect(requests).toBe(0)
  })

  it('the shell could not renew the sign-in: no answer, or an answer that was not a final refusal', async () => {
    /* mew-chatgpt raises both when the refresh request never went out and when
       OpenAI answered with a status that does not end the session; the identity
       keys' text the same way. The line blames neither the connection nor OpenAI */
    const line = handled("MEW couldn't renew your ChatGPT sign-in just now. Try again")
    plan.session = { refuse: 'ChatGPT could not renew the session; try again shortly.' }
    expect(why(await turn())).toBe(line)
    plan.session = { refuse: 'ChatGPT identity keys could not be fetched; try again.' }
    expect(why(await turn())).toBe(line)
    expect(requests).toBe(0)
  })

  it('the shell could not build its connection at all: its own sentence and step (the certificate store, then a restart)', async () => {
    plan.session = {
      refuse:
        "ChatGPT networking is unavailable; check this device's certificate store and restart MEW.",
    }
    expect(why(await turn())).toBe(
      handled(
        "Your ChatGPT sign-in could not be used: ChatGPT networking is unavailable; check this device's certificate store and restart MEW"
      )
    )
    expect(requests).toBe(0)
  })

  it("MEW's desktop side did not load: its own sentence, one step (reload), no try again", async () => {
    plan.session = { error: NOT_LOADED.desktop }
    const line = why(await turn())
    expect(line).toBe(
      handled(
        "MEW's desktop side (backups, the tray, updates, sign-in) is one reload away: reloading MEW brings it, and your week and chats stay as they are"
      )
    )
    expect(line).not.toMatch(/try again/i)
    expect(requests).toBe(0)
  })

  it('the saved sign-in could not be read on this device', async () => {
    plan.session = { refuse: 'the OS secret store could not be read' }
    expect(why(await turn())).toBe(
      handled(
        "MEW couldn't read your saved ChatGPT sign-in on this device. Choose Continue with ChatGPT in Settings to sign in again"
      )
    )
  })

  it('any other refusal from the shell: its own words, which carry their step', async () => {
    plan.session = { refuse: "MEW's ChatGPT session changed in another window; try again." }
    expect(why(await turn())).toBe(
      handled(
        "Your ChatGPT sign-in could not be used: MEW's ChatGPT session changed in another window; try again"
      )
    )
  })

  it('no network (the request never reached OpenAI)', async () => {
    answer = () => {
      throw new TypeError('Failed to fetch')
    }
    expect(why(await turn())).toBe(
      handled("MEW couldn't reach OpenAI. Check this device's connection, then try again")
    )
  })

  it('any other failure on the way: its reason, and try again', async () => {
    answer = () => {
      throw new Error('socket closed by a proxy')
    }
    expect(why(await turn())).toBe(
      handled('The request to your ChatGPT plan failed: socket closed by a proxy. Try again')
    )
  })

  it('the plan limit (429 subscription_sharing_usage_limit_exceeded): wait for it to reset, no time promised', async () => {
    answer = () => usageLimit(429)
    expect(why(await turn())).toBe(
      handled(
        "Your ChatGPT plan has reached its usage limit for MEW. Wait for it to reset; ChatGPT's settings show it under Usage"
      )
    )
  })

  it('the plan limit arriving as response.failed inside the stream: the same line', async () => {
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
    expect(why(await turn())).toBe(
      handled(
        "Your ChatGPT plan has reached its usage limit for MEW. Wait for it to reset; ChatGPT's settings show it under Usage"
      )
    )
  })

  it('any other response.failed inside the stream: OpenAI stopped the reply, with its reason', async () => {
    answer = () =>
      sse([
        created(0),
        created(1),
        {
          type: 'response.failed',
          sequence_number: 2,
          response: responseObject('failed', {
            code: 'server_error',
            message: 'The server had an error while processing your request.',
          }),
        },
      ])
    expect(why(await turn())).toBe(
      handled(
        'OpenAI stopped the reply: The server had an error while processing your request. Try again'
      )
    )
  })

  it('a reply in a shape the SDK cannot read', async () => {
    answer = () => sse([{ type: 'response.created', sequence_number: 0, response: { id: 'x' } }])
    expect(why(await turn())).toBe(
      handled("OpenAI's reply came in a shape MEW can't read. Try again")
    )
  })

  it("a model the plan cannot run (404): names the model and the plan's model choice in Settings", async () => {
    answer = () =>
      apiError(
        404,
        'model_not_found',
        'The model `gpt-test-plan` does not exist or you do not have access to it.',
        'model'
      )
    expect(why(await turn())).toBe(
      handled(
        "OpenAI can't run the model gpt-test-plan on your ChatGPT plan. Choose another model under Use your ChatGPT plan in Settings"
      )
    )
  })

  it("the plan turns the model away (400 subscription_sharing_unsupported_capability, param 'model'): the same line", async () => {
    answer = () =>
      apiError(
        400,
        'subscription_sharing_unsupported_capability',
        "The model 'gpt-test-plan' is not supported with ChatGPT plan usage.",
        'model'
      )
    expect(why(await turn())).toBe(
      handled(
        "OpenAI can't run the model gpt-test-plan on your ChatGPT plan. Choose another model under Use your ChatGPT plan in Settings"
      )
    )
  })

  it('not eligible (403 subscription_sharing_user_not_eligible): Settings can switch to a key', async () => {
    answer = () =>
      apiError(
        403,
        'subscription_sharing_user_not_eligible',
        'ChatGPT plan usage is not available for this user.'
      )
    expect(why(await turn())).toBe(
      handled(
        "OpenAI says this ChatGPT account or workspace can't use its plan in other apps. Settings can switch MEW to a key of your own"
      )
    )
  })

  it('a refused request (400 subscription_sharing_unsupported_capability): its own short reason', async () => {
    answer = () =>
      apiError(
        400,
        'subscription_sharing_unsupported_capability',
        "The 'tools[0]' input is not supported with ChatGPT plan usage.",
        'tools[0]'
      )
    expect(why(await turn())).toBe(
      handled(
        "OpenAI refused the request: The 'tools[0]' input is not supported with ChatGPT plan usage. Settings can switch MEW to a key of your own"
      )
    )
  })

  it('the subscriber could not be validated (401 subscription_sharing_invalid_user)', async () => {
    answer = () =>
      apiError(
        401,
        'subscription_sharing_invalid_user',
        'The subscriber context could not be validated.'
      )
    expect(why(await turn())).toBe(
      handled(
        "OpenAI didn't accept your ChatGPT sign-in. Choose Continue with ChatGPT in Settings to sign in again"
      )
    )
  })

  it('direct admission turned the request away before a stream opened (401 {"detail"})', async () => {
    answer = () => json(401, { detail: 'Signed identity was not accepted.' })
    expect(why(await turn())).toBe(
      handled(
        "OpenAI didn't accept your ChatGPT sign-in (Signed identity was not accepted). Choose Continue with ChatGPT in Settings to sign in again"
      )
    )
  })

  it('direct admission refused by policy (403 {"detail"}): the reason', async () => {
    answer = () => json(403, { detail: 'Requests from this region are not permitted.' })
    expect(why(await turn())).toBe(
      handled(
        'OpenAI refused the request: Requests from this region are not permitted. Settings can switch MEW to a key of your own'
      )
    )
  })

  it('plan requests unavailable just now (503 {"detail"}, 503 subscription_sharing_usage_unavailable)', async () => {
    const line = handled("OpenAI couldn't take ChatGPT plan requests just now. Try again")
    answer = () => json(503, { detail: 'Direct routing is unavailable.' })
    expect(why(await turn())).toBe(line)
    answer = () =>
      apiError(503, 'subscription_sharing_usage_unavailable', 'Usage could not be checked.')
    expect(why(await turn())).toBe(line)
  })

  it('a rate limit without the plan code (429 rate_limit_exceeded)', async () => {
    answer = () => apiError(429, 'rate_limit_exceeded', 'Rate limit reached.')
    expect(why(await turn())).toBe(handled('OpenAI asked MEW to slow down just now. Try again'))
  })

  it('after the turn acted, the line says so: everything above did go through', async () => {
    answer = () =>
      requests === 1
        ? sse([
            {
              type: 'response.output_item.done',
              output_index: 0,
              item: {
                type: 'function_call',
                status: 'completed',
                id: 'fc_place',
                call_id: 'call_place',
                name: 'plan_blocks',
                arguments: JSON.stringify({
                  places: [{ title: 'deck outline', tag: 'work', startMin: 900, durationMin: 60 }],
                }),
                namespace: 'mew',
              },
            },
            {
              type: 'response.completed',
              sequence_number: 1,
              response: responseObject('completed'),
            },
          ])
        : usageLimit(429)
    const lines = await turn()
    expect(lines.at(-1)).toBe(
      "(Your ChatGPT plan has reached its usage limit for MEW. Wait for it to reset; ChatGPT's settings show it under Usage. Everything above did go through.)"
    )
    expect(useMew.getState().blocks.filter((b) => b.title === 'deck outline')).toHaveLength(1)
  })

  it('no token, request or account id, or email reaches a line, a log line or storage', async () => {
    /* ids built here, so no literal id sits in the source; the digit-free ones
       are as likely as any: OpenAI's ids are mixed-case letters and digits */
    const letters = (n: number) => 'AbCdEfGhIjKlMnOpQrStUvWxYz'.repeat(2).slice(0, n)
    const reqId = ['req', '8f3a2b1c9d0e7f6a5b4c'].join('_')
    const userId = ['user', 'Zq81LmN0pQ2rS3tU'].join('-')
    const bareUser = ['user', letters(24)].join('-')
    const bareReq = ['req', letters(24).toLowerCase()].join('_')
    const bareOrg = ['org', letters(16)].join('-')
    const planted = [plan.token, reqId, userId, bareUser, bareReq, bareOrg, 'owner@example.com']
    answer = () =>
      apiError(
        400,
        'subscription_sharing_unsupported_capability',
        `Request ${reqId} for ${userId} (owner@example.com) used ${plan.token}; then ${bareReq} for ${bareUser} in ${bareOrg}: the 'tools[0]' input is not supported.`,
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
    const line =
      "OpenAI refused the request: Request … for … (…) used …; then … for … in …: the 'tools[0]' input is not supported. Settings can switch MEW to a key of your own"
    expect(lines.at(-1)).toBe(handled(line))
    /* the error the store logs is that line and nothing more of OpenAI's answer */
    expect(logged.join('\n')).toContain(line)
  })

  it("a classified failure logs its class, the HTTP status and OpenAI's code at warn, and nothing else", async () => {
    const warned = () =>
      entries
        .filter((e) => e.level === 'warn' && String(e.args[0]).endsWith('model/plan-failed'))
        .map((e) => e.args.slice(1))
    answer = () => usageLimit(429)
    await turn()
    expect(warned()).toEqual([
      [{ class: 'limit', status: 429, code: 'subscription_sharing_usage_limit_exceeded' }],
    ])
    entries.length = 0
    answer = () => json(503, { detail: 'Direct routing is unavailable.' })
    await turn()
    expect(warned()).toEqual([[{ class: 'unavailable', status: 503, code: null }]])
    entries.length = 0
    plan.session = { refuse: 'ChatGPT could not renew the session; try again shortly.' }
    await turn()
    expect(warned()).toEqual([[{ class: 'renew', status: null, code: null }]])
    entries.length = 0
    plan.session = 'none'
    await turn()
    expect(warned()).toEqual([[{ class: 'notSignedIn', status: null, code: null }]])
  })

  it('a reason cut short ends with one mark: the ellipsis, then the next sentence', async () => {
    const long =
      'Requests from this region are not permitted for ChatGPT plan usage at this time, and this request asked for one of the regions the plan does not serve; ask your workspace admin about the serving regions.'
    answer = () => json(403, { detail: long })
    const refused = why(await turn())
    expect(refused).toMatch(
      /… Settings can switch MEW to a key of your own — I handled this one myself\.\)$/
    )
    expect(refused).not.toContain('….')
    /* a shell sentence cut short at the end of the line, on a turn that had acted */
    answer = () => {
      if (requests > 1) throw new Error('(premise) the second request never goes out')
      plan.session = {
        refuse: `MEW's ChatGPT session changed in another window while this turn ran. ${long}`,
      }
      return sse([
        {
          type: 'response.output_item.done',
          output_index: 0,
          item: {
            type: 'function_call',
            status: 'completed',
            id: 'fc_place',
            call_id: 'call_place',
            name: 'plan_blocks',
            arguments: JSON.stringify({
              places: [{ title: 'deck outline', tag: 'work', startMin: 900, durationMin: 60 }],
            }),
            namespace: 'mew',
          },
        },
        { type: 'response.completed', sequence_number: 1, response: responseObject('completed') },
      ])
    }
    requests = 0
    const acted = (await turn()).at(-1) ?? ''
    expect(acted).toMatch(
      /^\(Your ChatGPT sign-in could not be used: MEW's ChatGPT session changed/
    )
    expect(acted).toMatch(/… Everything above did go through\.\)$/)
    expect(acted).not.toContain('….')
  })
})

describe('task 313 CONTROL: the key route and a device with no model keep their own words', () => {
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

  it('with no model set, the floor keeps its tip to connect one', async () => {
    await freshStore(useMew, {
      at: WED,
      settings: {
        sustenance: 'off',
        modelLocation: 'remote',
        remoteProvider: 'openai',
        modelAccess: 'key',
        openaiKey: '',
        webResearch: 'off',
      },
      pristine,
    })
    const lines = await turn()
    expect(requests).toBe(0)
    expect(lines.join('\n')).toMatch(CONNECT_TIP)
  })
})
