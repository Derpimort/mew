/* Task 144, the cold path of the keyless floor's line reads (lazy-load rules
   1, 2, 5 and 7). adapters/model/lineReads.ts rides its own chunk, loaded by
   adapters/model/lineReadsChunk.ts; hydrate starts it. Each case starts the
   store's modules afresh, with the chunk's import answered as the case says.
   Keyless, on Wednesday 2026-12-30 at 08:30. Neutral fixtures. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, Settings } from '../../domain/types'
import { NOT_LOADED } from '../firstUse'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  scriptedModel,
  settle,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

const CHUNK = '../../adapters/model/lineReads'
/* lazy-load rule 7: the line says what stays and that a reload brings it */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i
const AT = new Date(2026, 11, 30, 8, 30)
const TWO = 'add fitness at 7am and paperwork at 3pm'

/* one block of the owner's on Monday, so the start seeds no sample week */
const desk: Block = {
  id: 'desk',
  title: 'Desk tidy',
  tag: 'work',
  dayKey: '2026-12-28',
  startMin: 16 * 60,
  endMin: 16 * 60 + 30,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}

/** The store's modules afresh, booted, with each ask for the chunk answered
    by `answer` (the real module comes from `real`). */
async function boot(
  answer: (real: () => Promise<unknown>) => Promise<unknown>,
  settings?: Partial<Settings>
) {
  vi.doMock(CHUNK, async (importOriginal) => answer(importOriginal))
  vi.resetModules()
  const { useMew } = await import('../store')
  vi.setSystemTime(AT)
  await freshStore(useMew, {
    at: AT,
    blocks: [desk],
    ...(settings ? { settings } : {}),
    pristine: useMew.getState(),
  })
  const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
  return {
    useMew,
    say: async (t: string) => {
      await useMew.getState().speak(t)
      await flush()
    },
    added: () =>
      useMew
        .getState()
        .blocks.filter((b) => b.id !== 'desk' && !b.placedBy)
        .map((b) => [b.title, b.startMin])
        .sort((a, b) => +a[1] - +b[1]),
  }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  scriptedModel.reset()
  vi.doUnmock(CHUNK)
  vi.useRealTimers()
})

describe("the keyless floor's line reads, cold", () => {
  it('(a) the start asks for the chunk once, and the first line typed after it reads with it', async () => {
    let asked = 0
    const { say, added } = await boot((real) => {
      asked++
      return real()
    })
    expect(asked).toBe(1)
    await say(TWO)
    expect(added()).toEqual([
      ['fitness', 420],
      ['paperwork', 900],
    ])
    expect(asked).toBe(1)
  })

  it('(b) a line typed while the load is on its way is answered once it lands', async () => {
    let open: () => void = () => {}
    const gate = new Promise<void>((r) => (open = r))
    let asked = 0
    const { useMew, say, added } = await boot(async (real) => {
      /* the start's load fails; the line's own ask waits at the gate */
      if (++asked === 1) throw new Error('chunk load failed')
      await gate
      return real()
    })
    const saying = useMew.getState().speak(TWO)
    await Promise.resolve()
    expect(added()).toEqual([])
    open()
    await saying
    await say('')
    expect(added()).toEqual([
      ['fitness', 420],
      ['paperwork', 900],
    ])
  })

  it('(c) a failed load: a line the chunk would read gets the reload line and its chip, and places nothing; a plain line reads as before; the next ask retries and reads it', async () => {
    let fail = true
    const { useMew, say, added } = await boot((real) => {
      if (fail) throw new Error('chunk load failed')
      return real()
    })
    await say(TWO)
    expect(added()).toEqual([])
    const offer = useMew.getState().chat.at(-1)!
    expect(offer).toMatchObject({ role: 'nudge', nudgeType: 'reload', body: NOT_LOADED.lines })
    expect(offer.actions!.map((a) => a.label)).toEqual(['reload MEW'])
    expect(offer.body).not.toMatch(NEGATION)
    /* task 73's two titles in one line wait for the chunk the same way */
    await say('plan paperwork and partner time')
    expect(added()).toEqual([])
    expect(useMew.getState().chat.at(-1)!.body).toBe(NOT_LOADED.lines)
    /* a length written "1:30 hours" waits too: the gate reads what the reads
       reword (reviewer-mem on #326, round 2) */
    await say('add focus 1:30 hours on friday')
    expect(added()).toEqual([])
    expect(useMew.getState().chat.at(-1)!.body).toBe(NOT_LOADED.lines)
    /* and after a resize verb, a bare hour the reads take as a clock and a
       pair they read as a span (rounds 6 and 7) */
    for (const line of [
      'change desk tidy to 14h',
      'change desk tidy from 9h to 11h',
      'change desk tidy from 9:30 to 11:30',
    ]) {
      await say(line)
      expect(useMew.getState().chat.at(-1)!.body, line).toBe(NOT_LOADED.lines)
    }
    /* a line the chunk has no read for goes to the grammar, as before */
    await say('add gym at 6pm')
    expect(added()).toEqual([['gym', 18 * 60]])
    fail = false
    await say(TWO)
    expect(added()).toEqual([
      ['fitness', 420],
      ['paperwork', 900],
      ['gym', 18 * 60],
    ])
  })

  /* reviewer-mem on #326 (m8, from reviewer-gate's B1 on #339): an owner with
     a key whose model fails while the chunk is out reads the reload line and
     the model's own part; the note claims nothing handled */
  it("(d) keyed, the model out of reach and the chunk out: the reload line, then the model's note, which claims nothing handled", async () => {
    const { useMew, say, added } = await boot(
      () => {
        throw new Error('chunk load failed')
      },
      { modelLocation: 'remote', remoteProvider: 'anthropic', anthropicKey: 'sk-test' }
    )
    await say(TWO)
    expect(added()).toEqual([])
    const tail = useMew
      .getState()
      .chat.slice(-2)
      .map((m) => [m.role, m.body])
    expect(tail).toEqual([
      ['nudge', NOT_LOADED.lines],
      ['mew', '(the model was busy just now.)'],
    ])
    expect(tail[1][1]).not.toMatch(NEGATION)
  })

  /* the same note, per class: each line is the handled form's own part */
  it.each([
    [
      'a rejected key',
      { statusCode: 401 },
      '(your API key was rejected — open Settings to check it.)',
    ],
    [
      'an unknown model',
      { statusCode: 404 },
      '(that model was out of reach — check the model name in Settings.)',
    ],
    ['a refused request', { statusCode: 400 }, '(the model rejected that request.)'],
    ['a busy local model', { statusCode: 503 }, '(the local model was busy, also after a retry.)'],
    [
      'a dropped reply',
      { name: 'AI_APICallError', statusCode: 200, isRetryable: true },
      '(the connection to the model hiccuped.)',
    ],
    ['an unknown failure', {}, '(the model was out of reach just now.)'],
    [
      "a transport's own line",
      { mewNote: 'Sign in to the model app.' },
      '(Sign in to the model app.)',
    ],
  ])('(e) %s, with the chunk out: the reload line, then that note', async (_name, fields, note) => {
    const { useMew, say, added } = await boot(
      () => {
        throw new Error('chunk load failed')
      },
      { modelLocation: 'local' }
    )
    scriptedModel.midTurn = () => {
      throw Object.assign(new Error('model failed'), fields)
    }
    await say(TWO)
    expect(added()).toEqual([])
    const tail = useMew
      .getState()
      .chat.slice(-2)
      .map((m) => [m.role, m.body])
    expect(tail).toEqual([
      ['nudge', NOT_LOADED.lines],
      ['mew', note],
    ])
    expect(note).not.toMatch(NEGATION)
  })
})
