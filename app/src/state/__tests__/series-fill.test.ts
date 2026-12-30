/* Task 81, through the REAL store: a recurring series keeps going. A series is
   made through the executor, then MEW starts again weeks or a year later, or
   the day rolls over, and the series still reaches 52 weeks ahead. What the
   owner deleted or moved stays as they left it, a second pass adds nothing,
   and a series removed whole stays removed. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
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

import { useMew } from '../store'
import { addDaysKey, dayKey } from '../../domain/time'
import type { Rrule } from '../../domain/recurrence'
import type { Block } from '../../domain/types'

const pristine = useMew.getState()
const MON = new Date(2026, 5, 8, 6, 0) // Monday 8 June 2026, before the gym
const MON_KEY = '2026-06-08'
const WEEKS = (n: number) => new Date(2026, 5, 8 + n * 7, 6, 0)
const keyIn = (n: number) => addDaysKey(MON_KEY, n * 7)

/* one block of the owner's, so the start finds their week and seeds no demo */
const desk: Block = {
  id: 'desk',
  title: 'Desk tidy',
  tag: 'work',
  dayKey: MON_KEY,
  startMin: 16 * 60,
  endMin: 16 * 60 + 30,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}

const gyms = () =>
  useMew
    .getState()
    .blocks.filter((b) => b.title === 'Gym')
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey))
const gymDays = () => gyms().map((b) => b.dayKey)

/* "gym every Monday at 7", placed by the model through the executor */
async function makeGym(rrule: Rrule = { freq: 'WEEKLY', interval: 1, byday: ['MO'] }) {
  await freshStore(useMew, { at: MON, blocks: [desk], pristine })
  useMew.getState().updateSettings({ modelLocation: 'local' })
  scriptedModel.chunks = ['On it.']
  scriptedModel.midTurn = (exec) => {
    exec.plan({
      places: [
        { title: 'Gym', tag: 'private', dayOffset: 0, startMin: 7 * 60, durationMin: 60, rrule },
      ],
      frees: [],
    })
  }
  await useMew.getState().speak('gym every monday at 7')
  await settle((ms) => vi.advanceTimersByTime(ms))
}

/* MEW opens again on a later day: what the device holds is read anew */
async function startAt(when: Date) {
  vi.setSystemTime(when)
  useMew.setState({ lastTickDay: dayKey(when), nowMs: when.getTime() })
  await useMew.getState().hydrate()
}

/* the owner says something that changes nothing: from here "undo that" no
   longer reaches the change before, so the rollover fill runs */
async function chat(text = 'thanks') {
  scriptedModel.chunks = ['Sure.']
  scriptedModel.midTurn = null
  await useMew.getState().speak(text)
  await settle((ms) => vi.advanceTimersByTime(ms))
}

/* MEW stays open across midnight into `when` */
function rollTo(when: Date) {
  vi.setSystemTime(when)
  useMew.getState().tick()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(MON)
  scriptedModel.reset()
})
afterEach(() => vi.useRealTimers())

describe('task 81: a recurring series keeps going past 52 weeks', () => {
  it("a weekly series made 53 weeks ago still has next week's occurrence", async () => {
    await makeGym()
    expect(gymDays()[0]).toBe(MON_KEY)
    expect(gymDays().at(-1)).toBe(keyIn(52)) // made: today through 52 weeks ahead
    await startAt(WEEKS(53))
    expect(gymDays()).toContain(keyIn(54)) // next Monday
    /* and it reaches 52 weeks ahead of the day it is now, every Monday */
    expect(gymDays().at(-1)).toBe(keyIn(53 + 52))
    const ahead = gymDays().filter((d) => d > keyIn(52))
    expect(ahead).toEqual(Array.from({ length: 53 }, (_, i) => keyIn(53 + i)))
    /* on the device too */
    const stored = [...fakeDb.blocks.values()] as Block[]
    expect(stored.filter((b) => b.title === 'Gym')).toHaveLength(gyms().length)
  })

  it('the day rolling over while MEW is open reaches one day further', async () => {
    await makeGym({ freq: 'DAILY', interval: 1 })
    await chat()
    const before = gyms().length
    rollTo(new Date(2026, 5, 9, 0, 5))
    expect(gymDays().at(-1)).toBe(addDaysKey('2026-06-09', 52 * 7))
    expect(gyms()).toHaveLength(before + 1)
  })

  it('a change at 23:59 is undone after midnight: the fill waits for the undo, then catches up', async () => {
    await makeGym({ freq: 'DAILY', interval: 1 })
    await chat()
    const before = gyms().length
    vi.setSystemTime(new Date(2026, 5, 8, 23, 59))
    scriptedModel.chunks = ['Placed.']
    scriptedModel.midTurn = (exec) => {
      exec.plan({
        places: [{ title: 'Call', tag: 'work', dayOffset: 1, startMin: 9 * 60, durationMin: 30 }],
        frees: [],
      })
    }
    await useMew.getState().speak('call tomorrow at 9')
    await settle((ms) => vi.advanceTimersByTime(ms))
    const calls = () => useMew.getState().blocks.filter((b) => b.title === 'Call')
    expect(calls()).toHaveLength(1)
    rollTo(new Date(2026, 5, 9, 0, 5))
    expect(gyms()).toHaveLength(before) // the fill waits while the call can be undone
    let reply = ''
    scriptedModel.midTurn = (exec) => {
      reply = exec.undoLast()
    }
    await useMew.getState().speak('undo that')
    await settle((ms) => vi.advanceTimersByTime(ms))
    expect(reply).not.toMatch(/something else changed/)
    expect(calls()).toEqual([])
    /* the next rollover fills the day it waited and its own */
    rollTo(new Date(2026, 5, 10, 0, 5))
    expect(gymDays().at(-1)).toBe(addDaysKey('2026-06-10', 52 * 7))
    expect(gyms()).toHaveLength(before + 2)
  })

  it('a clear of everything ahead stays clear: rollovers and a year away add nothing', async () => {
    await makeGym()
    const today = gyms()[0]
    useMew.getState().toggleComplete(today.id) // this morning's gym, done
    scriptedModel.chunks = ['Cleared.']
    scriptedModel.midTurn = (exec) => {
      exec.clear('upcoming')
    }
    await useMew.getState().speak('clear everything ahead')
    await settle((ms) => vi.advanceTimersByTime(ms))
    expect(gymDays()).toEqual([MON_KEY])
    await chat()
    for (let d = 1; d <= 21; d++) rollTo(new Date(2026, 5, 8 + d, 0, 5))
    expect(gymDays()).toEqual([MON_KEY])
    /* the clear ended the series on the Monday left, so a start a year and
       more on (past the mark's last day) brings nothing back either */
    await startAt(WEEKS(60))
    expect(gymDays()).toEqual([MON_KEY])
  })

  it('a clear of today alone leaves the series going', async () => {
    await makeGym({ freq: 'DAILY', interval: 1 })
    scriptedModel.chunks = ['Cleared.']
    scriptedModel.midTurn = (exec) => {
      exec.clear('today')
    }
    await useMew.getState().speak('clear today')
    await settle((ms) => vi.advanceTimersByTime(ms))
    expect(gymDays()[0]).toBe(addDaysKey(MON_KEY, 1))
    await chat()
    rollTo(new Date(2026, 5, 9, 0, 5))
    expect(gymDays().at(-1)).toBe(addDaysKey('2026-06-09', 52 * 7))
  })

  it('extending twice adds nothing the second time', async () => {
    await makeGym()
    await startAt(WEEKS(10))
    const once = gyms().map((b) => b.id)
    await startAt(WEEKS(10))
    expect(gyms().map((b) => b.id)).toEqual(once)
    rollTo(new Date(WEEKS(10).getTime() + 60_000)) // the same day: no rollover
    expect(gyms().map((b) => b.id)).toEqual(once)
    expect(new Set(gymDays()).size).toBe(gymDays().length) // one gym a Monday
  })

  it('an occurrence the owner deleted or moved stays as they left it after an extension', async () => {
    await makeGym()
    const byDay = (d: string) => gyms().find((b) => b.dayKey === d)!
    /* the owner deletes two Mondays (one the last of the series) and moves one */
    useMew.getState().removeBlock(byDay(keyIn(3)).id)
    useMew.getState().removeBlock(byDay(keyIn(52)).id)
    const moved = byDay(keyIn(4)).id
    useMew.getState().dragMove(moved, addDaysKey(keyIn(4), 1), 18 * 60)
    await settle((ms) => vi.advanceTimersByTime(ms))
    rollTo(new Date(2026, 5, 9, 0, 5))
    await startAt(WEEKS(2))
    expect(gymDays()).not.toContain(keyIn(3))
    expect(gymDays()).not.toContain(keyIn(52))
    expect(gymDays()).not.toContain(keyIn(4))
    const m = gyms().find((b) => b.id === moved)!
    expect([m.dayKey, m.startMin]).toEqual([addDaysKey(keyIn(4), 1), 18 * 60])
    /* and the series goes on past them */
    expect(gymDays()).toContain(keyIn(53))
    expect(gymDays().at(-1)).toBe(keyIn(54))
  })

  it('a series removed whole stays removed, though its done Mondays stay', async () => {
    await makeGym()
    vi.setSystemTime(new Date(2026, 5, 8, 8, 5))
    useMew.getState().toggleComplete(gyms()[0].id) // this morning's gym, done
    scriptedModel.reset()
    scriptedModel.chunks = ['Done.']
    scriptedModel.midTurn = (exec) => {
      exec.remove({ query: 'gym', scope: 'series' })
    }
    await useMew.getState().speak('remove the whole gym series')
    await settle((ms) => vi.advanceTimersByTime(ms))
    expect(gyms().map((b) => b.status)).toEqual(['done'])
    await startAt(WEEKS(3))
    rollTo(new Date(WEEKS(3).getTime() + 86_400_000))
    expect(gyms().map((b) => b.dayKey)).toEqual([MON_KEY])
    expect(gyms()[0].rrule?.until).toBe(MON_KEY)
  })

  it('a repeating copy keeps going the same way', async () => {
    await freshStore(useMew, { at: MON, blocks: [desk], pristine })
    useMew.getState().updateSettings({ modelLocation: 'local' })
    scriptedModel.chunks = ['Copied.']
    scriptedModel.midTurn = (exec) => {
      exec.duplicate({ query: 'desk tidy', toDayOffset: 1, rrule: { freq: 'WEEKLY', interval: 1 } })
    }
    await useMew.getState().speak('copy desk tidy to every tuesday')
    await settle((ms) => vi.advanceTimersByTime(ms))
    const tidy = () =>
      useMew
        .getState()
        .blocks.filter((b) => b.title === 'Desk tidy' && b.recurringBlockId)
        .map((b) => b.dayKey)
        .sort()
    const tue = addDaysKey(MON_KEY, 1)
    expect(tidy().at(-1)).toBe(addDaysKey(tue, 52 * 7))
    await startAt(WEEKS(53))
    expect(tidy()).toContain(addDaysKey(tue, 54 * 7))
    expect(tidy().at(-1)).toBe(addDaysKey(tue, 104 * 7)) // the last Tuesday within 52 weeks
  })

  it('a series with an end date stops where it says', async () => {
    await makeGym({ freq: 'WEEKLY', interval: 1, byday: ['MO'], until: keyIn(60) })
    await startAt(WEEKS(30))
    expect(gymDays().at(-1)).toBe(keyIn(60))
    await startAt(WEEKS(70))
    expect(gymDays().at(-1)).toBe(keyIn(60))
  })

  it('a series with a count stops at its last occurrence', async () => {
    await makeGym({ freq: 'WEEKLY', interval: 1, byday: ['MO'], count: 60 })
    expect(gyms()).toHaveLength(53) // the first window holds 53 Mondays
    await startAt(WEEKS(30))
    expect(gyms()).toHaveLength(60)
    expect(gymDays().at(-1)).toBe(keyIn(59))
  })
})

describe('task 81: series made before the fill existed', () => {
  const RULE: Rrule = { freq: 'WEEKLY', interval: 1, byday: ['MO'] }
  const occurrence = (n: number, over: Partial<Block> = {}): Block => ({
    ...desk,
    id: `old-${n}`,
    title: 'Gym',
    tag: 'private',
    dayKey: keyIn(n),
    startMin: 7 * 60,
    endMin: 8 * 60,
    recurringBlockId: 'old',
    rrule: RULE,
    ...over,
  })

  it('a series with Mondays still ahead is filled from its last one, and gets its mark', async () => {
    /* an older MEW made it 40 weeks ago: its Mondays run 12 weeks ahead of now */
    const made = Array.from({ length: 53 }, (_, n) => occurrence(n - 40))
    await freshStore(useMew, { at: MON, blocks: [desk, ...made], pristine })
    expect(gymDays().at(-1)).toBe(keyIn(52))
    expect(gymDays()).toHaveLength(53 + 40)
    expect(useMew.getState().settings.seriesFill?.old).toEqual({
      from: keyIn(12),
      through: keyIn(52),
    })
  })

  it('a series an older MEW removed (only its done Mondays left) stays removed', async () => {
    const left = [occurrence(-3, { status: 'done' }), occurrence(-2, { status: 'done' })]
    await freshStore(useMew, { at: MON, blocks: [desk, ...left], pristine })
    expect(gymDays()).toEqual([keyIn(-3), keyIn(-2)])
    expect(useMew.getState().settings.seriesFill?.old).toBeUndefined()
  })
})

/* The numbers for the PR: MEW_BENCH=1 npx vitest run series-fill. A start
   with 50 series (40 weekly, 10 daily), each made 26 weeks ago, so 5 770
   blocks: the first start after this change (no marks yet), a start that has
   nothing to fill, and a start after a month closed. Run on the code before
   this change too: it reads no marks and fills nothing. */
describe.skipIf(!process.env.MEW_BENCH)('task 81: what a start costs with 50 series', () => {
  const seriesOf = (k: number, daily: boolean): Block[] =>
    Array.from({ length: daily ? 365 : 53 }, (_, n) => ({
      ...desk,
      id: `b${k}-${n}`,
      title: `Series ${k}`,
      dayKey: daily ? addDaysKey(keyIn(-26), n) : keyIn(n - 26),
      startMin: 6 * 60 + (k % 12) * 60,
      endMin: 6 * 60 + (k % 12) * 60 + 30,
      recurringBlockId: `r${k}`,
      rrule: daily
        ? { freq: 'DAILY' as const, interval: 1 }
        : { freq: 'WEEKLY' as const, interval: 1 },
    }))
  const all = [desk, ...Array.from({ length: 50 }, (_, k) => seriesOf(k, k < 10)).flat()]
  const marks = (through: string) =>
    Object.fromEntries(
      Array.from({ length: 50 }, (_, k) => [`r${k}`, { from: keyIn(-26), through }])
    )
  async function median(at: Date, seriesFill?: Record<string, { from: string; through: string }>) {
    const ms: number[] = []
    for (let i = 0; i < 7; i++) {
      vi.setSystemTime(at)
      const t = performance.now()
      await freshStore(useMew, {
        at,
        blocks: all,
        settings: seriesFill ? { seriesFill } : {},
        pristine,
      })
      ms.push(performance.now() - t)
    }
    return ms.sort((a, b) => a - b)[3]
  }

  it('hydrate ms', async () => {
    vi.useRealTimers()
    vi.useFakeTimers({ toFake: ['Date'] })
    const upgrade = await median(MON)
    const steady = await median(MON, marks(keyIn(52)))
    const month = await median(WEEKS(4), marks(keyIn(52)))
    console.log(
      `BENCH task 81, 50 series / ${all.length} blocks: first start ${upgrade.toFixed(1)} ms, nothing to fill ${steady.toFixed(1)} ms, after a month closed ${month.toFixed(1)} ms (median of 7)`
    )
    expect(useMew.getState().blocks.length).toBeGreaterThan(all.length)
  })
})
