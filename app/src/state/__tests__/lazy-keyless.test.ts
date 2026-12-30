/* PERF 8 (task 119), the cold path of the keyless floor's chunk (lazy-load
   rules 1, 2, 3, 5 and 7). The grammar (domain/parse.ts), the rules floor
   with its line reads and the chip resolver ride adapters/model/keylessFloor.ts,
   loaded by adapters/model/keylessChunk.ts; hydrate starts it. Each case
   starts the store's modules afresh, with the chunk's import answered as the
   case says. Keyless, on Wednesday 2026-12-30 at 08:30. Neutral fixtures. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage, Settings } from '../../domain/types'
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

const CHUNK = '../../adapters/model/keylessFloor'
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
  opts: { blocks?: Block[]; settings?: Partial<Settings>; at?: Date } = {}
) {
  const at = opts.at ?? AT
  vi.doMock(CHUNK, async (importOriginal) => answer(importOriginal))
  vi.resetModules()
  const { useMew } = await import('../store')
  vi.setSystemTime(at)
  await freshStore(useMew, {
    at,
    blocks: opts.blocks ?? [desk],
    ...(opts.settings ? { settings: opts.settings } : {}),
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

describe("PERF 8 — the keyless floor's chunk, cold", () => {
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

  it('(c) a failed load: a line for the floor gets the reload line and its chip, and places nothing; the next ask retries and reads it', async () => {
    let fail = true
    const { useMew, say, added } = await boot((real) => {
      if (fail) throw new Error('chunk load failed')
      return real()
    })
    await say(TWO)
    expect(added()).toEqual([])
    const offer = useMew.getState().chat.at(-1)!
    expect(offer).toMatchObject({ role: 'nudge', nudgeType: 'reload', body: NOT_LOADED.keyless })
    expect(offer.actions!.map((a) => a.label)).toEqual(['reload MEW'])
    expect(offer.body).not.toMatch(NEGATION)
    /* a plain line waits for the chunk the same way (the grammar is in it),
       and is answered with the same line */
    await say('add gym at 6pm')
    expect(added()).toEqual([])
    expect(useMew.getState().chat.at(-1)).toMatchObject({
      nudgeType: 'reload',
      body: NOT_LOADED.keyless,
    })
    fail = false
    await say(TWO)
    expect(added()).toEqual([
      ['fitness', 420],
      ['paperwork', 900],
    ])
  })

  it('(d) a chip offered yesterday and tapped while the chunk is out: the tap says the reload line and the chip stays live; tapped again, the floor arrives and the recheck reads it', async () => {
    /* the start's ask and the tap's ask fail; the next one brings the chunk */
    let asks = 0
    const { useMew, added } = await boot((real) => {
      if (++asks <= 2) throw new Error('chunk load failed')
      return real()
    })
    /* yesterday's offer, as a chip a past turn left on screen: its "tomorrow"
       was today */
    const offer = {
      id: 'offer-yesterday',
      role: 'mew' as const,
      body: 'Want it tomorrow instead?',
      ts: new Date(2026, 11, 29, 17, 0).getTime(),
      choices: [
        { id: 'tomorrow', label: 'paperwork tomorrow', reply: 'add paperwork tomorrow at 15' },
      ],
    }
    useMew.setState({ chat: [...useMew.getState().chat, offer] })
    await useMew.getState().pickChoice(offer.id, 'tomorrow')
    expect(added()).toEqual([])
    const said = useMew.getState().chat.at(-1)!
    expect(said).toMatchObject({ role: 'nudge', nudgeType: 'reload', body: NOT_LOADED.keylessTap })
    expect(said.body).not.toMatch(NEGATION)
    /* the chip stays live: tapped again, the floor arrives, and the recheck
       finds the chip meant yesterday's tomorrow */
    await useMew.getState().pickChoice(offer.id, 'tomorrow')
    expect(added()).toEqual([])
    expect(useMew.getState().chat.at(-1)!.body).toMatch(/^That choice was offered on /)
  })

  it('(e) a drop chip tapped while the chunk is out: its guard waits for the floor, so the tap says the reload line and the chip stays live; tapped again, it drops the block', async () => {
    /* the start's ask and the tap's ask fail; the next one brings the chunk */
    let asks = 0
    const { useMew } = await boot((real) => {
      if (++asks <= 2) throw new Error('chunk load failed')
      return real()
    })
    const files: Block = {
      ...desk,
      id: 'files',
      title: 'Files',
      dayKey: '2026-12-30',
      startMin: 14 * 60,
      endMin: 15 * 60,
    }
    const offer = {
      id: 'offer-today',
      role: 'mew' as const,
      body: 'Files and the review share 14:00–15:00 for now. How should it go?',
      ts: AT.getTime(),
      choices: [
        { id: 'drop-files', label: 'drop Files', reply: 'remove the Files today at 14:00' },
      ],
    }
    useMew.setState({
      blocks: [...useMew.getState().blocks, files],
      chat: [...useMew.getState().chat, offer],
    })
    const chip = () => useMew.getState().chat.find((m) => m.id === offer.id)!.choices![0]
    const hasFiles = () => useMew.getState().blocks.some((b) => b.id === 'files')
    await useMew.getState().pickChoice(offer.id, 'drop-files')
    const said = useMew.getState().chat.at(-1)!
    expect(said).toMatchObject({ role: 'nudge', nudgeType: 'reload', body: NOT_LOADED.keylessTap })
    expect(said.body).not.toMatch(NEGATION)
    expect(chip().picked).toBeFalsy()
    expect(hasFiles()).toBe(true)
    /* tapped again: the floor arrives, the guard singles Files out, and the
       chip's reply drops it */
    await useMew.getState().pickChoice(offer.id, 'drop-files')
    await settle((ms) => vi.advanceTimersByTime(ms))
    expect(chip().picked).toBe(true)
    expect(hasFiles()).toBe(false)
  })

  /* reviewer-gate on #339 (B1), with #326's m8 helper: a keyed owner whose
     model fails while the floor is out reads the reload line and the model's
     own part, and no line says it was handled */
  it("(f) keyed, the model out of reach and the chunk out: the reload line, and the model's note claims nothing handled", async () => {
    const { useMew, say, added } = await boot(
      () => {
        throw new Error('chunk load failed')
      },
      {
        settings: { modelLocation: 'remote', remoteProvider: 'anthropic', anthropicKey: 'sk-test' },
      }
    )
    await say(TWO)
    expect(added()).toEqual([])
    const chat = useMew.getState().chat
    expect(chat.slice(-2).map((m) => [m.role, m.body])).toEqual([
      ['nudge', NOT_LOADED.keyless],
      ['mew', '(the model was busy just now.)'],
    ])
    expect(chat.filter((m) => /handled/i.test(m.body))).toEqual([])
    expect(chat.at(-2)!.actions!.map((a) => a.label)).toEqual(['reload MEW'])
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
    /* the SDK's shape once its retries are spent (a 503 is retryable, so the
       local adapter's two retries ran first): task 139 claims a retry only then */
    [
      'a busy local model',
      { name: 'AI_RetryError', lastError: { statusCode: 503 } },
      '(the local model was busy, also after a retry.)',
    ],
    [
      'a local model cut after one request',
      { name: 'TypeError' },
      '(the model was busy just now.)',
    ],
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
  ])('(f) %s, with the chunk out: the reload line, then that note', async (_name, fields, note) => {
    const { useMew, say, added } = await boot(
      () => {
        throw new Error('chunk load failed')
      },
      { settings: { modelLocation: 'local' } }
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
      ['nudge', NOT_LOADED.keyless],
      ['mew', note],
    ])
    expect(note).not.toMatch(NEGATION)
  })

  /* reviewer-gate on #339 (B2): a same-day chip whose reply the floor reads */
  it('(g) keyless, a same-day chip tapped while the chunk is out: the tap line, the chip stays ready and the week as it is; tapped again once the floor is in, it acts once', async () => {
    /* the start's ask and the tap's ask fail; the next one brings the chunk */
    let asks = 0
    const { useMew, added } = await boot((real) => {
      if (++asks <= 2) throw new Error('chunk load failed')
      return real()
    })
    const offer: ChatMessage = {
      id: 'offer-today',
      role: 'mew',
      body: 'Want paperwork this afternoon?',
      ts: AT.getTime(),
      choices: [{ id: 'later', label: 'paperwork at 15:00', reply: 'add paperwork at 15' }],
    }
    useMew.setState({ chat: [...useMew.getState().chat, offer] })
    const chip = () => useMew.getState().chat.find((m) => m.id === offer.id)!.choices![0]
    await useMew.getState().pickChoice(offer.id, 'later')
    expect(added()).toEqual([])
    const said = useMew.getState().chat.at(-1)!
    expect(said).toMatchObject({ role: 'nudge', nudgeType: 'reload', body: NOT_LOADED.keylessTap })
    expect(said.body).not.toMatch(NEGATION)
    expect(chip().picked).toBeFalsy()
    await useMew.getState().pickChoice(offer.id, 'later')
    await settle((ms) => vi.advanceTimersByTime(ms))
    expect(added()).toEqual([['paperwork', 900]])
    expect(chip().picked).toBe(true)
  })

  /* reviewer-gate on #339 (Y2): the drift offer reads ready(). With the floor
     out, a keyed tool's block over another gets no shift chip and no drop
     chip, since neither reply can be checked; with only "keep both" left,
     the offer stays unasked (with the floor in, this week asks all three) */
  it('(h) the chunk out, a keyed plan lands on a flexible block: the offer leaves out the shift and drop chips', async () => {
    const block = (over: Partial<Block>): Block => ({ ...desk, dayKey: '2026-12-30', ...over })
    const { useMew, say } = await boot(
      () => {
        throw new Error('chunk load failed')
      },
      {
        blocks: [
          desk,
          block({
            id: 'groceries',
            title: 'Groceries',
            tag: 'private',
            startMin: 840,
            endMin: 930,
          }),
          block({ id: 'wall-am', title: 'Offsite', startMin: 480, endMin: 840, protected: true }),
          block({ id: 'wall-pm', title: 'Offsite', startMin: 930, endMin: 1350, protected: true }),
          block({
            id: 'thu-wall',
            title: 'Workshop',
            dayKey: '2026-12-31',
            startMin: 600,
            endMin: 1350,
            protected: true,
          }),
        ],
        settings: { modelLocation: 'local', sustenance: 'off' },
      }
    )
    scriptedModel.midTurn = (exec) => {
      exec.plan({
        places: [
          { title: 'release review', dayOffset: 0, startMin: 840, durationMin: 60, tag: 'work' },
        ],
        frees: [],
      })
    }
    scriptedModel.chunks = ['Placed it.']
    await say('block 1h for the release review today at 14')
    const offers = useMew.getState().chat.filter((m) => (m.choices?.length ?? 0) > 0)
    const ids = offers.flatMap((m) => m.choices!.map((c) => c.id))
    expect(ids).not.toContain('shift')
    expect(ids.filter((id) => id.startsWith('drop-'))).toEqual([])
  })

  /* Y2's third branch: the other option's move-to reply names the block's
     time as well as its title, since the floor that would check the title
     alone is out */
  it("(i) the chunk out, a keyed plan past the day's usual end: the other option's reply names the block's time", async () => {
    const { useMew, say } = await boot(
      () => {
        throw new Error('chunk load failed')
      },
      {
        at: new Date(2026, 11, 30, 21, 30),
        settings: { modelLocation: 'local', sustenance: 'off' },
      }
    )
    scriptedModel.midTurn = (exec) => {
      exec.plan({
        places: [{ title: 'paperwork', dayOffset: 0, durationMin: 120, tag: 'private' }],
        frees: [],
      })
    }
    scriptedModel.chunks = ['Placed it.']
    await say('add paperwork 2h')
    const replies = useMew
      .getState()
      .chat.flatMap((m) => m.choices ?? [])
      .map((c) => c.reply)
    /* task 101 (#337): past the day's usual end, the ask lands on the
       nearest day with room (tomorrow 8:00), and tonight's 21:30 is the
       other option; its reply still names the block's time */
    expect(replies.filter((r) => r.startsWith('move the paperwork'))).toEqual([
      'move the paperwork at 8:00 to today at 21:30',
    ])
  })

  /* VIEW 5 with PERF 8: keyed, a chip whose fresh picture draws a change
     speaks its reply on the rules floor, so its tap waits for the floor's
     chunk as a keyless tap does, and the model is not asked */
  it('(j) keyed, a drawn chip tapped while the chunk is out: the tap line, the chip stays ready and the model unasked; tapped again once the floor is in, it lands as drawn', async () => {
    /* the start's ask and the tap's ask fail; the next one brings the chunk */
    let asks = 0
    const { useMew, added } = await boot(
      (real) => {
        if (++asks <= 2) throw new Error('chunk load failed')
        return real()
      },
      { settings: { modelLocation: 'local', sustenance: 'off' } }
    )
    scriptedModel.chunks = ['Okay.']
    const offer: ChatMessage = {
      id: 'offer-drawn',
      role: 'mew',
      body: 'Want paperwork this afternoon?',
      ts: AT.getTime(),
      choices: [
        {
          id: 'later',
          label: 'paperwork at 15:00',
          reply: 'add paperwork at 15',
          preview: {
            v: 1,
            todayKey: '2026-12-30',
            ghosts: [
              {
                kind: 'add',
                title: 'paperwork',
                tag: 'work',
                dayKey: '2026-12-30',
                startMin: 900,
                endMin: 960,
              },
            ],
            notes: [],
          },
        },
      ],
    }
    useMew.setState({ chat: [...useMew.getState().chat, offer] })
    const chip = () => useMew.getState().chat.find((m) => m.id === offer.id)!.choices![0]
    await useMew.getState().pickChoice(offer.id, 'later')
    expect(added()).toEqual([])
    const said = useMew.getState().chat.at(-1)!
    expect(said).toMatchObject({ role: 'nudge', nudgeType: 'reload', body: NOT_LOADED.keylessTap })
    expect(chip().picked).toBeFalsy()
    expect(scriptedModel.ctxToday).toBeNull()
    await useMew.getState().pickChoice(offer.id, 'later')
    await settle((ms) => vi.advanceTimersByTime(ms))
    expect(added()).toEqual([['paperwork', 900]])
    expect(chip().picked).toBe(true)
    expect(scriptedModel.ctxToday).toBeNull()
  })
})
