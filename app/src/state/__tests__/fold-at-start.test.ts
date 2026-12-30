/* Task 125 (PERF 12), through the REAL store with brain records off: the
   overnight fold runs for an owner who closes MEW at night. Before it, the
   fold ran only at a midnight MEW was open for (a day change inside a
   running tick), so a profile closed at night kept every raw row for good.

   Settings.lastFoldDay is the day of the last overnight pass. A start whose
   mark is before today runs that pass once, at idle, through the same fold
   a running midnight runs, and the result is the one a profile open every
   midnight reaches. The web build: no desktop. Neutral fixtures; nothing
   touches the network. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent } from '../../domain/types'
import { addDaysKey } from '../../domain/time'
import {
  aiAdapterMock,
  brainMock,
  clearTimersKeepClock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  storageMock,
} from './storeHarness'

const h = vi.hoisted(() => ({
  /* every memory write that reached the disk, in order */
  writes: [] as string[],
  /* the next N folds are cut off before they commit (one transaction) */
  foldFails: 0,
  /* a restore's import waits here until released */
  hold: null as null | Promise<void>,
  /* the fold's write waits here, and fails if it rejects (#344 m2) */
  foldGate: null as null | Promise<void>,
  /* cuts the gate when a row ends, so a fold a failed row left in flight
     ends there (the store's module outlives the row) */
  cutGate: null as null | ((err: Error) => void),
}))

/* Dexie's fold commits its rows in one transaction; a backup holds the
   tables, and a restore replaces them with it (the shape exportJson writes) */
vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  return {
    ...real,
    createDexieStorage: () => {
      const disk = real.createDexieStorage()
      return {
        ...disk,
        foldMemory: async (put: MemoryEvent[], removeIds: string[]) => {
          if (h.foldGate) await h.foldGate
          if (h.foldFails) {
            h.foldFails--
            throw new Error('cut off before the fold committed')
          }
          h.writes.push('fold')
          removeIds.forEach((id) => fakeDb.memory.delete(id))
          put.forEach((e) => fakeDb.memory.set(e.id, e))
        },
        putMemory: async (es: MemoryEvent[]) => {
          h.writes.push('put')
          return disk.putMemory(es)
        },
        deleteMemory: async (ids: string[]) => {
          h.writes.push('delete')
          return disk.deleteMemory(ids)
        },
        exportJson: async () => {
          h.writes.push('export')
          return JSON.stringify({
            blocks: [...fakeDb.blocks.values()],
            memory: [...fakeDb.memory.values()],
            settings: fakeDb.settings,
          })
        },
        importJson: async (json: string) => {
          if (h.hold) await h.hold
          h.writes.push('import')
          const v = JSON.parse(json) as { blocks: Block[]; memory: MemoryEvent[] }
          fakeDb.blocks.clear()
          fakeDb.memory.clear()
          v.blocks.forEach((b) => fakeDb.blocks.set(b.id, b))
          v.memory.forEach((e) => fakeDb.memory.set(e.id, e))
          const { settings } = JSON.parse(json) as { settings: object }
          fakeDb.settings = { ...fakeDb.settings!, ...settings }
        },
      }
    },
  }
})
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
/* the owner last had MEW open on the mark day; today is five weeks on */
const MARK = '2026-05-01'
const TODAY = new Date(2026, 5, 10, 9, 40)
const TODAY_KEY = '2026-06-10'
const at = (day: string, h = 12, m = 0) => {
  const [y, mo, d] = day.split('-').map(Number)
  return new Date(y, mo - 1, d, h, m)
}

/* history from January to the day before the mark: a finished block each
   day (every other one deep), a roll every third day, a drift every fifth */
const history = (): MemoryEvent[] => {
  const rows: MemoryEvent[] = []
  for (let i = 0, day = '2026-01-05'; day < MARK; i++, day = addDaysKey(day, 1)) {
    const ts = at(day).getTime()
    rows.push({
      id: `raw-${day}-c`,
      ts,
      kind: 'completed',
      dayKey: day,
      title: `Report ${i}`,
      tag: 'work',
      plannedMin: 60,
      ...(i % 2 ? {} : { deep: true }),
    } as MemoryEvent)
    if (i % 3 === 0)
      rows.push({ id: `raw-${day}-r`, ts: ts + 1, kind: 'rolled', dayKey: day } as MemoryEvent)
    if (i % 5 === 0)
      rows.push({ id: `raw-${day}-d`, ts: ts + 2, kind: 'drift', dayKey: day } as MemoryEvent)
  }
  return rows
}

const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)
/* the page goes idle: in node there is no idle callback, so its timer */
const idle = () => run(1_000)
const memory = () => useMew.getState().memory
/* what a fold decides: the raw rows and the weekly summaries, by id, with
   the moment each summary was folded left out (it is the fold's own clock) */
const folded = (rows: MemoryEvent[]) =>
  rows
    .filter((e) => e.id.startsWith('raw-') || e.kind === 'weekly_summary')
    .map(({ foldedAt: _at, ...e }) => e)
    .sort((a, b) => a.id.localeCompare(b.id))
const disk = () => [...fakeDb.memory.values()] as MemoryEvent[]

/* a start on `day` with the history on disk and the fold's mark at `mark` */
const start = async (when: Date, mark: string | undefined, blocks: Block[] = []) => {
  vi.setSystemTime(when)
  await freshStore(useMew, {
    at: when,
    blocks,
    memory: history(),
    settings: { sustenance: 'off', ...(mark ? { lastFoldDay: mark } : {}) } as never,
    pristine,
  })
  h.writes = []
}
/* MEW starts again on the same disk */
const restart = async (when = TODAY) => {
  clearTimersKeepClock()
  vi.setSystemTime(when)
  useMew.setState(pristine, true)
  await useMew.getState().hydrate()
}
/* the owner who keeps MEW open: started on the mark day, ticked at every
   midnight through today */
const openEveryMidnight = async () => {
  await start(at(MARK, 9, 40), MARK)
  await run(0)
  for (let day = addDaysKey(MARK, 1); day <= TODAY_KEY; day = addDaysKey(day, 1)) {
    vi.setSystemTime(at(day, 0, 1))
    useMew.getState().tick()
    await run(0)
  }
  return { memory: folded(memory()), disk: folded(disk()) }
}

beforeEach(() => {
  vi.useFakeTimers()
  h.writes = []
  h.foldFails = 0
  h.hold = null
  h.foldGate = null
  h.cutGate = null
})
afterEach(async () => {
  h.cutGate?.(new Error('the row ended'))
  await run(0)
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('task 125: the overnight fold runs at the next start', () => {
  it('a start with a stale fold day folds once, at idle, as a profile open every midnight did', async () => {
    const open = await openEveryMidnight()
    expect(open.memory.some((e) => e.kind === 'weekly_summary')).toBe(true)

    await start(TODAY, MARK)
    /* off the paint path: hydrate has shown the raw history, and the fold
       waits for idle */
    expect(memory().filter((e) => e.kind === 'weekly_summary')).toEqual([])
    h.writes = []
    await idle()
    expect(folded(memory())).toEqual(open.memory)
    expect(folded(disk())).toEqual(open.disk)
    /* one fold, in one transaction, and the day is marked once it landed */
    expect(h.writes).toEqual(['fold'])
    expect(useMew.getState().settings.lastFoldDay).toBe(TODAY_KEY)
    expect(fakeDb.settings?.lastFoldDay).toBe(TODAY_KEY)
  })

  it('a profile with no mark yet (before this change) folds at its first start, and marks the day', async () => {
    const open = await openEveryMidnight()
    await start(TODAY, undefined)
    await idle()
    expect(folded(disk())).toEqual(open.disk)
    expect(fakeDb.settings?.lastFoldDay).toBe(TODAY_KEY)
  })

  it('a second start the same day folds nothing', async () => {
    await start(TODAY, MARK)
    await idle()
    const once = folded(disk())
    h.writes = []
    await restart()
    await run(5_000)
    expect(h.writes).toEqual([])
    expect(folded(disk())).toEqual(once)
  })

  it('a fold cut off before it committed leaves the disk as it was and the day unmarked; the next start folds it, nothing counted twice', async () => {
    const open = await openEveryMidnight()
    await start(TODAY, MARK)
    h.foldFails = 1
    await idle()
    expect(h.writes).toEqual([])
    expect(disk().filter((e) => e.kind === 'weekly_summary')).toEqual([])
    expect(fakeDb.settings?.lastFoldDay).toBe(MARK)

    /* MEW closes before its write is tried again (#291's keeper tries it a
       second later): the next start folds the rows as they are on disk */
    await restart()
    await idle()
    expect(h.writes).toEqual(['fold'])
    expect(folded(disk())).toEqual(open.disk)
    expect(fakeDb.settings?.lastFoldDay).toBe(TODAY_KEY)
  })

  it('a fold write that failed and landed on its retry (#291) leaves the day unmarked; the next start finds nothing to fold and marks it', async () => {
    const open = await openEveryMidnight()
    await start(TODAY, MARK)
    h.foldFails = 1
    await idle()
    await run(5_000)
    expect(h.writes).toEqual(['fold'])
    expect(folded(disk())).toEqual(open.disk)
    expect(fakeDb.settings?.lastFoldDay).toBe(MARK)

    await restart()
    await idle()
    expect(h.writes).toEqual(['fold'])
    expect(folded(disk())).toEqual(open.disk)
    expect(fakeDb.settings?.lastFoldDay).toBe(TODAY_KEY)
  })

  it('a restore under way holds the fold until it has landed; the fold then runs over the restored rows', async () => {
    const open = await openEveryMidnight()
    await start(TODAY, MARK)
    /* the backup holds the same history, marked at the same day */
    const backup = JSON.stringify({
      blocks: [],
      memory: history(),
      settings: { lastFoldDay: MARK },
    })
    let release!: () => void
    h.hold = new Promise<void>((r) => (release = r))
    const restoring = useMew.getState().importData(backup)
    await run(0)
    useMew.getState().tick()
    await run(5_000)
    expect(h.writes.filter((w) => w === 'fold')).toEqual([])
    release()
    expect(await restoring).toBe('restored')
    useMew.getState().tick()
    await idle()
    expect(h.writes.filter((w) => w === 'fold')).toEqual(['fold'])
    expect(folded(disk())).toEqual(open.disk)
  })

  /* #344 m2: a restore or a put-back tapped while the fold's write is in
     flight. What each wrote, in order: the fold, the restore's snapshot of
     the tables (export) and its import */
  const order = () => h.writes.filter((w) => w === 'fold' || w === 'export' || w === 'import')
  /** the fold's write waits until `open`, or fails at `cut` */
  const gate = () => {
    let open!: () => void
    let cut!: (err: Error) => void
    h.foldGate = new Promise<void>((resolve, reject) => {
      open = resolve
      cut = reject
    })
    h.foldGate.catch(() => {})
    h.cutGate = cut
    return { open, cut }
  }
  const backupOf = (mark: string) =>
    JSON.stringify({ blocks: [], memory: history(), settings: { lastFoldDay: mark } })

  it("a restore tapped while the fold's write is in flight waits for it: its snapshot and import come after the fold lands", async () => {
    await start(TODAY, MARK)
    const { open: land } = gate()
    await idle() // the start's pass: its write waits at the gate
    const restoring = useMew.getState().importData(backupOf(MARK))
    await run(5_000)
    expect(order()).toEqual([])
    land()
    expect(await restoring).toBe('restored')
    expect(order()).toEqual(['fold', 'export', 'import'])
  })

  it("a put-back tapped while the night's fold is in flight waits for it: it reads the tables once the fold lands", async () => {
    await start(TODAY, TODAY_KEY) // folded today already: this start runs no pass
    await idle()
    expect(await useMew.getState().importData(backupOf(TODAY_KEY))).toBe('restored')
    const chipOf = (prefix: string) => {
      const msg = useMew
        .getState()
        .chat.findLast((m) => m.choices?.some((c) => c.id.startsWith(prefix)))!
      return { msg, choice: msg.choices!.find((c) => c.id.startsWith(prefix))! }
    }
    const said = () => useMew.getState().chat.at(-1)!.body
    const tap = chipOf('put-back-')
    const { open: land } = gate()
    /* midnight: the night's fold, its write held at the gate */
    vi.setSystemTime(new Date(2026, 5, 11, 0, 1))
    useMew.getState().tick()
    await run(0)
    h.writes = []
    void useMew.getState().pickChoice(tap.msg.id, tap.choice.id)
    await run(5_000)
    /* the tap waits: no word, no write */
    expect(said()).toMatch(/^Restored/)
    expect(order()).toEqual([])
    land()
    await run(5_000)
    /* the fold landed first; what it folded is among what changed since the
       restore, which the put-back offers to set aside first */
    expect(said()).toMatch(
      /^Putting it back sets aside what changed here since the restore: \d+ memory changes/
    )
    const aside = chipOf('set-aside-')
    await useMew.getState().pickChoice(aside.msg.id, aside.choice.id)
    await run(5_000)
    expect(order()).toEqual(['fold', 'export', 'import'])
    expect(said()).toMatch(/^Put back/)
  })

  it('a fold whose write fails while a restore waits on it: the restore still lands (#344 m1)', async () => {
    await start(TODAY, MARK)
    const { cut } = gate()
    await idle()
    const restoring = useMew.getState().importData(backupOf(MARK))
    await run(5_000)
    expect(order()).toEqual([])
    cut(new Error('cut off before the fold committed'))
    expect(await restoring).toBe('restored')
    expect(order()).toEqual(['export', 'import'])
    /* the backup's rows, as it holds them, and the day left for a fold */
    expect(folded(disk())).toEqual(folded(history()))
    expect(useMew.getState().settings.lastFoldDay).toBe(MARK)
  })

  it("the start's backup offer holds the fold; once the owner has answered, the next tick folds", async () => {
    const open = await openEveryMidnight()
    vi.setSystemTime(TODAY)
    await freshStore(useMew, {
      at: TODAY,
      memory: history(),
      settings: { sustenance: 'off', lastFoldDay: MARK, backupHold: 'offer' } as never,
      pristine,
    })
    h.writes = []
    await idle()
    useMew.getState().tick()
    await idle()
    expect(h.writes.filter((w) => w === 'fold')).toEqual([])
    expect(useMew.getState().settings.lastFoldDay).toBe(MARK)
    /* the owner answers: the hold lets go */
    useMew.getState().updateSettings({ backupHold: undefined })
    useMew.getState().tick()
    await idle()
    expect(h.writes.filter((w) => w === 'fold')).toEqual(['fold'])
    expect(folded(disk())).toEqual(open.disk)
    expect(useMew.getState().settings.lastFoldDay).toBe(TODAY_KEY)
  })
})

describe('task 125: the rest verdict for the night MEW was closed', () => {
  /* a rest block on the mark day, with work left open that day */
  const markDay: Block[] = [
    {
      id: 'rest-1',
      title: 'Evening off',
      dayKey: MARK,
      startMin: 19 * 60,
      endMin: 21 * 60,
      tag: 'rest',
      status: 'open',
    },
    {
      id: 'work-1',
      title: 'Budget review',
      dayKey: MARK,
      startMin: 10 * 60,
      endMin: 11 * 60,
      tag: 'work',
      status: 'open',
    },
    /* a day MEW was never opened on holds a rest block too */
    {
      id: 'rest-2',
      title: 'Evening off',
      dayKey: addDaysKey(MARK, 3),
      startMin: 19 * 60,
      endMin: 21 * 60,
      tag: 'rest',
      status: 'open',
    },
  ].map((b) => ({ ...b, protected: false, calendarRefs: [], estimateSource: 'user' }) as Block)
  const verdicts = () =>
    memory()
      .filter((e) => e.kind === 'rest_kept' || e.kind === 'rest_skipped')
      .map((e) => [e.kind, e.dayKey])

  it('the start says the verdict on the day MEW last ran, once; a day it never ran on gets none', async () => {
    await start(TODAY, MARK, markDay)
    await idle()
    expect(verdicts()).toEqual([['rest_skipped', MARK]])
    await restart()
    await run(5_000)
    expect(verdicts()).toEqual([['rest_skipped', MARK]])
  })

  it('a fold cut off after the verdict: the next start says no second verdict', async () => {
    await start(TODAY, MARK, markDay)
    h.foldFails = 1
    await idle()
    expect(verdicts()).toEqual([['rest_skipped', MARK]])
    expect(fakeDb.settings?.lastFoldDay).toBe(MARK)
    await restart()
    await idle()
    expect(verdicts()).toEqual([['rest_skipped', MARK]])
    expect(fakeDb.settings?.lastFoldDay).toBe(TODAY_KEY)
  })
})
