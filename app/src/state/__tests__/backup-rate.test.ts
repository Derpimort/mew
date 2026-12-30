/* PERF 11 (task 124): how often the desktop backup writes, and what it
   writes. A backup goes after a write that changed what a backup holds, one
   per quiet 30 s window; the dated copy goes with the first backup of each
   local day, and the rest of that day's backups keep mew-backup.json
   current. An idle hour writes none. Each test drives the store's clock and
   its tick by hand and awaits what it drives. Fixtures are neutral. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aiAdapterMock, brainMock, fakeDb, notifyMock, storageMock } from './storeHarness'
import type { Block, Settings } from '../../domain/types'

/* what the store hands the desktop's writer: each backup, and whether it
   asked for the dated copy too */
const disk = vi.hoisted(() => ({ writes: [] as { dated: boolean }[] }))
/* the brain outbox's hooks into the store, as the store hands them in */
const outbox = vi.hoisted(() => ({ deps: null as { reconciled?: () => Promise<void> } | null }))

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())
vi.mock('../brainSync', async (importOriginal) => {
  const real = await importOriginal<typeof import('../brainSync')>()
  return {
    ...real,
    createBrainSync: (deps: Parameters<typeof real.createBrainSync>[0]) => {
      outbox.deps = deps
      return real.createBrainSync(deps)
    },
  }
})
vi.mock('../../adapters/desktop', async () => {
  const { desktopMock } = await import('./storeHarness')
  return {
    ...desktopMock(),
    isTauri: () => true,
    setCaptureHotkey: async () => true,
    hasBackup: async () => true,
    writeBackup: async (_json: string, opts: { dated?: boolean } = {}) => {
      disk.writes.push({ dated: opts.dated !== false })
      return true
    },
  }
})

type Store = typeof import('../store')
let useMew: Store['useMew']
const st = () => useMew.getState()

/* a Tuesday afternoon, between the morning's rituals and the evening's */
const AT = new Date(2026, 5, 9, 14, 0)
const WINDOW = 30_000

function block(id: string, dayKey: string, startMin: number, endMin: number): Block {
  return {
    id,
    title: 'Planning',
    tag: 'work',
    dayKey,
    startMin,
    endMin,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
  }
}

/** A desktop start on an owner's week (no offer open, no seed), with the
    writes the start itself makes backed up: gives what the start wrote, and
    the next test starts counting from there. */
async function boot(): Promise<{ dated: boolean }[]> {
  fakeDb.blocks.set('b1', block('b1', '2026-06-10', 600, 660))
  fakeDb.blocks.set('b2', block('b2', '2026-06-11', 600, 660))
  fakeDb.settings = {
    brainRecords: false,
    hasSeenOnboarding: true,
  } as Settings
  await st().hydrate()
  await vi.advanceTimersByTimeAsync(2 * WINDOW)
  const atStart = disk.writes
  disk.writes = []
  return atStart
}

/** `ms` of the owner away: the clock moves and the store ticks every 5 s,
    as the app's timer does. */
async function idle(ms: number) {
  for (let t = 0; t < ms; t += 5_000) {
    await vi.advanceTimersByTimeAsync(5_000)
    st().tick()
  }
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(AT)
  vi.resetModules()
  fakeDb.reset()
  disk.writes = []
  ;({ useMew } = await import('../store'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PERF 11 — the desktop backup writes when something changed, and the dated copy once a day', () => {
  it('an idle hour writes no backup', async () => {
    await boot()
    await idle(60 * 60_000)
    await vi.advanceTimersByTimeAsync(2 * WINDOW)
    expect(disk.writes).toEqual([])
  })

  it("the day's first backup writes the dated copy; the rest keep the latest current; the next day writes its own", async () => {
    /* the start's own backup (its settings filled in) is the day's first */
    expect((await boot()).map((w) => w.dated)).toEqual([true])
    for (const title of ['Call the dentist', 'Book the train', 'Renew the library card']) {
      st().capture(title)
      await vi.advanceTimersByTimeAsync(WINDOW + 1_000)
    }
    expect(disk.writes.map((w) => w.dated)).toEqual([false, false, false])

    vi.setSystemTime(new Date(2026, 5, 10, 9, 0))
    st().capture('Water the plants')
    await vi.advanceTimersByTimeAsync(WINDOW + 1_000)
    expect(disk.writes.map((w) => w.dated)).toEqual([false, false, false, true])
  })

  it('changes inside one quiet window write one backup', async () => {
    await boot()
    st().capture('Call the dentist')
    st().capture('Book the train')
    await vi.advanceTimersByTimeAsync(WINDOW + 1_000)
    expect(disk.writes).toHaveLength(1)
  })

  it('a settings write that changes nothing a backup carries queues none: an equal one, or a key alone', async () => {
    await boot()
    st().updateSettings({ ...st().settings })
    st().updateSettings({ anthropicKey: 'sk-ant-test-0000' })
    await vi.advanceTimersByTimeAsync(2 * WINDOW)
    expect(disk.writes).toEqual([])
    expect(fakeDb.settings?.anthropicKey).toBe('sk-ant-test-0000')

    st().updateSettings({ mewName: 'Juniper' })
    await vi.advanceTimersByTimeAsync(WINDOW + 1_000)
    expect(disk.writes).toHaveLength(1)
  })

  it("the brain's reconcile goes through the one queue: its backup waits for the window", async () => {
    await boot()
    await outbox.deps!.reconciled!()
    expect(disk.writes).toEqual([])
    await vi.advanceTimersByTimeAsync(WINDOW + 1_000)
    expect(disk.writes).toHaveLength(1)
  })

  it('a chat-only session reaches the disk copy', async () => {
    await boot()
    const rows = fakeDb.chat.size
    await st().speak('thanks')
    expect(fakeDb.chat.size).toBeGreaterThan(rows)
    expect(fakeDb.blocks.size).toBe(2)
    await vi.advanceTimersByTimeAsync(WINDOW + 1_000)
    expect(disk.writes).toHaveLength(1)
  })
})
