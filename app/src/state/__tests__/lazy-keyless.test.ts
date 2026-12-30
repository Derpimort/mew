/* PERF 8 (task 119), the cold path of the keyless floor's chunk (lazy-load
   rules 1, 2, 3, 5 and 7). The grammar (domain/parse.ts), the rules floor
   with its line reads and the chip resolver ride adapters/model/keylessFloor.ts,
   loaded by adapters/model/keylessChunk.ts; hydrate starts it. Each case
   starts the store's modules afresh, with the chunk's import answered as the
   case says. Keyless, on Wednesday 2026-12-30 at 08:30. Neutral fixtures. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block } from '../../domain/types'
import { NOT_LOADED } from '../firstUse'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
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
async function boot(answer: (real: () => Promise<unknown>) => Promise<unknown>) {
  vi.doMock(CHUNK, async (importOriginal) => answer(importOriginal))
  vi.resetModules()
  const { useMew } = await import('../store')
  vi.setSystemTime(AT)
  await freshStore(useMew, { at: AT, blocks: [desk], pristine: useMew.getState() })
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
    expect(said).toMatchObject({ role: 'nudge', nudgeType: 'reload', body: NOT_LOADED.keyless })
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
    expect(said).toMatchObject({ role: 'nudge', nudgeType: 'reload', body: NOT_LOADED.keyless })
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
})
