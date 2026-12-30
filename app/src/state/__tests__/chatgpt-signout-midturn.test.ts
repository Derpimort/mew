/* SEC 6 (task 148): a sign-out is the last word, inside a running turn too. A
   ChatGPT-plan turn reads its access token for every request, so the owner's
   sign-out between two steps of a turn ends it at the next step: that request is
   never sent, and the turn ends with the sign-in line, said once. What the turn
   already changed stays, and one undo takes it back. The token reaches no storage,
   log line or backup.

   The store's own turn, through the real AI SDK on a stand-in Responses wire (no
   plan sign-in exists here; the token is a fixture string). Only `Date` is faked. */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { brainMock, desktopMock, fakeDb, freshStore, notifyMock, storageMock } from './storeHarness'

/* the plan's session as the desktop shell holds it: signed in until the test signs out */
const plan = vi.hoisted(() => ({
  signedIn: true,
  token: 'stand-in-plan-access',
  /* how many reads find the session; a case that signs out after the turn's
     adapter is built sets 1 */
  liveReads: Infinity,
  reads: 0,
}))

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  chatGptAccessToken: async () =>
    plan.signedIn && ++plan.reads <= plan.liveReads
      ? { token: plan.token, expiresAt: Date.now() + 3_600_000 }
      : null,
}))

import { useMew, makeExecutor } from '../store'
import { runTool } from '../../adapters/model/tools'
import { setLoggerSink } from '../../adapters/logger'
import { setChatGptPlanIssue, getChatGptPlanIssue } from '../../adapters/model/planState'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)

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
const completed = {
  type: 'response.completed',
  sequence_number: 1,
  response: { status: 'completed', incomplete_details: null },
}
/* step 1: the model places a block (a change the owner can undo) */
const placeStep = () =>
  sse([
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
    completed,
  ])

const requests: { authorization: string | null }[] = []
const logged: string[] = []
const SIGN_IN_LINE =
  '(Your ChatGPT plan is signed out. Choose Continue with ChatGPT in Settings to sign in again. Everything above did go through.)'

beforeAll(async () => {
  await import('../../adapters/model/aiAdapter')
  await import('../../adapters/model/chatgptPlan')
}, 30_000)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(WED)
  plan.signedIn = true
  plan.liveReads = Infinity
  plan.reads = 0
  requests.length = 0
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
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url) !== 'https://api.openai.com/v1/responses')
        throw new Error(`no stand-in for ${String(url)}`)
      requests.push({ authorization: new Headers(init?.headers).get('authorization') })
      if (requests.length === 1) {
        /* the owner signs out while the model's first step is on its way */
        plan.signedIn = false
        return placeStep()
      }
      return sse([completed])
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

const deck = () => useMew.getState().blocks.filter((b) => b.title === 'deck outline')

describe('SEC 6: a sign-out between two steps of a ChatGPT-plan turn', () => {
  it('the next request is never sent, and the turn ends with the sign-in line, once', async () => {
    await useMew.getState().speak('put the deck outline at 15:00')

    expect(requests).toHaveLength(1)
    expect(requests[0].authorization).toBe(`Bearer ${plan.token}`)
    const lines = useMew
      .getState()
      .chat.filter((m) => m.role === 'mew')
      .map((m) => m.body)
    expect(lines.filter((l) => l === SIGN_IN_LINE)).toHaveLength(1)
    expect(lines.at(-1)).toBe(SIGN_IN_LINE)
    expect(lines.join('\n')).not.toMatch(/hiccuped/)
    /* Settings shows the sign-in state too */
    expect(getChatGptPlanIssue()).toBe('signed-out')
  })

  it('what the first step changed stays, and one undo takes it back', async () => {
    await useMew.getState().speak('put the deck outline at 15:00')
    expect(deck()).toHaveLength(1)
    expect(deck()[0].startMin).toBe(900)

    await runTool('undo_last_action', {}, await makeExecutor())
    expect(deck()).toHaveLength(0)
  })

  it('signed out before the first step: no request goes out, and the floor says the sign-in line', async () => {
    /* the turn's adapter found the session; the owner signs out before its first
       request. Nothing ran on the model's side, so the keyless floor takes the
       message, and its line names the fixing step and what it did */
    plan.liveReads = 1
    await useMew.getState().speak('put the deck outline at 15:00')

    expect(requests).toHaveLength(0)
    const lines = useMew
      .getState()
      .chat.filter((m) => m.role === 'mew')
      .map((m) => m.body)
    const said = lines.filter((l) =>
      l.startsWith('(Your ChatGPT plan is signed out. Choose Continue with ChatGPT in Settings')
    )
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/I handled this one myself/)
    expect(lines.join('\n')).not.toMatch(/hiccuped|Everything above did go through/)
    expect(getChatGptPlanIssue()).toBe('signed-out')
  })

  it('the token reaches no storage, log line or backup', async () => {
    await useMew.getState().speak('put the deck outline at 15:00')
    const stored = JSON.stringify({
      blocks: [...fakeDb.blocks.values()],
      chat: [...fakeDb.chat.values()],
      memory: [...fakeDb.memory.values()],
      captures: [...fakeDb.captures.values()],
      settings: fakeDb.settings,
    })
    expect(stored).not.toContain(plan.token)
    expect(JSON.stringify(useMew.getState().settings)).not.toContain(plan.token)
    expect(logged.join('\n')).not.toContain(plan.token)
  })
})
