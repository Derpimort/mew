/* Task 276: the shell's exit waits 3 s at most (FLUSH_WAIT in the shell),
   and a write still on its way when the exit asks for the backup (task 117)
   can outlast them. desktopShell gives each flush the first 1.5 s of the 3 s
   for writes on their way (WRITES_SHARE); a write that lands in that share
   is in the backup from this device's copy, as #469 has it. One still out
   rides the backup as sent, laid over this device's copy with what is held,
   so the exit still writes a whole backup inside the 3 s, holding all the
   window held when the wait began. The window's close and a reload set no
   bound: the app lives on. Each test drives the store's clock by hand and
   awaits what it drives. Fixtures are neutral. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aiAdapterMock, brainMock, fakeDb, notifyMock, storageMock } from './storeHarness'
import type { Block, Settings } from '../../domain/types'

/* what the store hands the desktop's writer: each backup, as each block's
   status by id; the hooks it registered for the window's close and the
   shell's exit; DS-1's held backup and its kept copies; and a block write
   held at the store (each put and delete waits for it) */
const disk = vi.hoisted(() => ({
  writes: [] as Record<string, string>[],
  close: [] as { dirty: () => boolean; flush: (writesWithin?: number) => Promise<void> }[],
  held: null as string | null,
  kept: [] as string[],
  shellOut: false,
  storeGate: null as Promise<void> | null,
}))

vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  return {
    ...real,
    createDexieStorage: () => {
      const port = real.createDexieStorage()
      return {
        ...port,
        putBlocks: async (bs: { id: string }[]) => {
          if (disk.storeGate) await disk.storeGate
          return port.putBlocks(bs)
        },
        deleteBlocks: async (ids: string[]) => {
          if (disk.storeGate) await disk.storeGate
          return port.deleteBlocks(ids)
        },
        /* this device's copy, as the export reads it: its blocks and chat */
        exportJson: async () =>
          JSON.stringify({ blocks: [...fakeDb.blocks.values()], chat: fakeDb.chatAsc() }),
      }
    },
  }
})
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())
vi.mock('../../adapters/desktop', async () => {
  const { desktopMock } = await import('./storeHarness')
  return {
    ...desktopMock(),
    isTauri: () => true,
    hasBackup: async () => true,
    readBackup: async () => (disk.shellOut ? null : disk.held),
    keepBackup: async (json: string) => {
      if (disk.shellOut) return null
      disk.kept.push(json)
      return 'Documents/MEW/mew-backup-kept-2026-06-09.json'
    },
    desktopShellReady: async () => !disk.shellOut,
    desktopShellLoaded: () => !disk.shellOut,
    writeBackup: async (json: string) => {
      const { blocks } = JSON.parse(json) as { blocks: { id: string; status: string }[] }
      disk.writes.push(Object.fromEntries(blocks.map((b) => [b.id, b.status])))
      return true
    },
    registerCloseFlush: (dirty: () => boolean, flush: (writesWithin?: number) => Promise<void>) => {
      disk.close.push({ dirty, flush })
    },
  }
})

type Store = typeof import('../store')
let useMew: Store['useMew']
const st = () => useMew.getState()

/* a Tuesday afternoon, between the morning's rituals and the evening's */
const AT = new Date(2026, 5, 9, 14, 0)
const WINDOW = 30_000
/* desktopShell's WRITES_SHARE: the first half of the shell's 3 s */
const SHARE = 1_500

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
    writes the start itself makes backed up. */
async function boot(settings: Partial<Settings> = {}): Promise<void> {
  fakeDb.blocks.set('b1', block('b1', '2026-06-10', 600, 660))
  fakeDb.blocks.set('b2', block('b2', '2026-06-11', 600, 660))
  fakeDb.settings = { brainRecords: false, hasSeenOnboarding: true, ...settings } as Settings
  await st().hydrate()
  await vi.advanceTimersByTimeAsync(2 * WINDOW)
  disk.writes = []
}

/** Block writes from here on wait at the store: `land` lets them go; never
    called, they never land. */
function holdBlockWrites(): { land: () => void } {
  const held = { land: () => {} }
  disk.storeGate = new Promise<void>((r) => (held.land = r))
  return held
}

/** The way out as desktopShell runs it: every hook with work flushes, with
    `writesWithin` from the shell's exit and none from the window's close,
    and the one answer goes back once they have all settled. */
function wayOut(writesWithin?: number): { answered: boolean } {
  const out = { answered: false }
  const due = disk.close.filter((hook) => hook.dirty())
  expect(due.length, 'the exit has work').toBeGreaterThan(0)
  void Promise.allSettled(due.map((hook) => hook.flush(writesWithin))).then(
    () => (out.answered = true)
  )
  return out
}

/** The page's own turns, the clock held: what a fired timer started runs
    to its end, unless it waits on something still held. */
async function turns() {
  for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(0)
}

const status = (id: string) => (fakeDb.blocks.get(id) as Block | undefined)?.status

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(AT)
  vi.resetModules()
  fakeDb.reset()
  disk.writes = []
  disk.close = []
  disk.held = null
  disk.kept = []
  disk.shellOut = false
  disk.storeGate = null
  ;({ useMew } = await import('../store'))
})
afterEach(async () => {
  await vi.dynamicImportSettled()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe("task 276: the shell's exit writes the backup inside its 3 s, a write still on its way included", () => {
  it('a block write that never lands: the backup at 1.5 s holds it as sent; the answer goes back; no line is said', async () => {
    await boot()
    holdBlockWrites()
    st().toggleComplete('b2')
    await vi.advanceTimersByTimeAsync(0)
    const lines = st().chat.length
    const exit = wayOut(SHARE)
    await vi.advanceTimersByTimeAsync(SHARE - 1)
    expect(disk.writes, 'the first 1.5 s wait for the write').toEqual([])
    expect(exit.answered).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await turns()
    expect(disk.writes, 'the backup goes once the share is over').toEqual([
      { b1: 'open', b2: 'done' },
    ])
    expect(exit.answered, 'the answer goes back inside the 3 s').toBe(true)
    /* this device's copy has the write only once it lands */
    expect(status('b2')).toBe('open')
    expect(st().chat, 'the exit says nothing of the write').toHaveLength(lines)
  })

  it('a block delete that never lands: the backup at 1.5 s goes without the block', async () => {
    await boot()
    holdBlockWrites()
    st().removeBlock('b1')
    await vi.advanceTimersByTimeAsync(0)
    expect(st().blocks.map((b) => b.id)).toEqual(['b2'])
    const exit = wayOut(SHARE)
    await vi.advanceTimersByTimeAsync(SHARE)
    await turns()
    expect(disk.writes).toEqual([{ b2: 'open' }])
    expect(exit.answered).toBe(true)
    expect(status('b1'), 'the delete has not landed').toBe('open')
  })

  it('a block write that lands late, at 2 s: the backup at 1.5 s holds it, and its landing writes no second one', async () => {
    await boot()
    const held = holdBlockWrites()
    st().toggleComplete('b2')
    await vi.advanceTimersByTimeAsync(0)
    const exit = wayOut(SHARE)
    await vi.advanceTimersByTimeAsync(SHARE)
    await turns()
    expect(disk.writes).toEqual([{ b1: 'open', b2: 'done' }])
    expect(exit.answered).toBe(true)
    await vi.advanceTimersByTimeAsync(500)
    held.land()
    await turns()
    expect(status('b2'), 'the write landed').toBe('done')
    expect(disk.writes, 'one backup, the one the exit wrote').toHaveLength(1)
  })

  /* guard (#469): a write that lands inside the share is in the backup
     from this device's copy, written once it lands */
  it('a block write that lands at 1 s, inside the share: the backup waits for it and holds it', async () => {
    await boot()
    const held = holdBlockWrites()
    st().toggleComplete('b2')
    await vi.advanceTimersByTimeAsync(0)
    const exit = wayOut(SHARE)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(disk.writes, 'no backup before the write lands').toEqual([])
    expect(exit.answered).toBe(false)
    held.land()
    await turns()
    expect(status('b2')).toBe('done')
    expect(disk.writes).toEqual([{ b1: 'open', b2: 'done' }])
    expect(exit.answered).toBe(true)
  })

  /* guard: the window's close (and a reload) set no bound, so the backup
     still waits for the write, past the exit's share */
  it("the window's close waits for a write past 1.5 s, and the backup holds it once it lands", async () => {
    await boot()
    const held = holdBlockWrites()
    st().toggleComplete('b2')
    await vi.advanceTimersByTimeAsync(0)
    const close = wayOut()
    await vi.advanceTimersByTimeAsync(2 * SHARE)
    await turns()
    expect(disk.writes, 'no backup before the write lands').toEqual([])
    expect(close.answered).toBe(false)
    held.land()
    await turns()
    expect(disk.writes).toEqual([{ b1: 'open', b2: 'done' }])
    expect(close.answered).toBe(true)
  })

  it('a disk DS-1 holds: the exit answers inside the 3 s with a write still out, and writes and keeps nothing', async () => {
    /* a start whose shell's calls were out holds the backup on disk as it
       is, its offer on mew-backup.json still owed (PERF 6, DS-1's keep) */
    disk.held = JSON.stringify({ blocks: [], chat: [] })
    disk.shellOut = true
    await boot({ backupHold: 'keep', backupOffer: 'mew-backup.json' })
    expect(st().settings.backupHold).toBe('keep')
    disk.shellOut = false
    holdBlockWrites()
    st().toggleComplete('b2')
    await vi.advanceTimersByTimeAsync(0)
    const exit = wayOut(SHARE)
    await vi.advanceTimersByTimeAsync(SHARE)
    await turns()
    expect(exit.answered, 'the answer goes back inside the 3 s').toBe(true)
    expect(disk.writes).toEqual([])
    expect(disk.kept).toEqual([])
  })
})
