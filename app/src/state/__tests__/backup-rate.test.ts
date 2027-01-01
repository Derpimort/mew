/* PERF 11 (task 124): how often the desktop backup writes, and what it
   writes. A backup goes after a write that changed what a backup holds, one
   per quiet 30 s window; the dated copy goes with the first backup of each
   local day, and the rest of that day's backups keep mew-backup.json
   current. An idle hour writes none. PERF 22 (task 167): a chat line alone
   waits for a 10-minute window or the window's close, and the day of the
   dated copy outlives a restart. Each test drives the store's clock and
   its tick by hand and awaits what it drives. Fixtures are neutral. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aiAdapterMock, brainMock, fakeDb, notifyMock, storageMock } from './storeHarness'
import type { Block, Settings } from '../../domain/types'

/* what the store hands the desktop's writer: each backup, whether it
   asked for the dated copy too, and the chat lines it holds; every export
   the store asked for; the hooks it registered for the window's close; and
   for an update, the shell's ready call and the backups written when the
   installer took over */
const disk = vi.hoisted(() => ({
  writes: [] as { dated: boolean; chat: string[]; done?: string[] }[],
  exports: 0,
  close: [] as { dirty: () => boolean; flush: () => Promise<void> }[],
  updateReady: null as ((version: string) => void) | null,
  restarts: [] as { chat: string[] }[][],
  /* DS-1's held backup: the file on disk, the dated copies kept of it, and
     whether the shell's calls are out (PERF 6: a start that read none) */
  held: null as string | null,
  kept: [] as string[],
  shellOut: false,
  /* a write held at the disk: each write waits for it (a write under way) */
  gate: null as Promise<void> | null,
  /* a block write held at the store: each waits for it (task 117: a write
     in flight when the shell's exit asks for the backup) */
  storeGate: null as Promise<void> | null,
}))
/* the brain outbox's hooks into the store, as the store hands them in */
const outbox = vi.hoisted(() => ({ deps: null as { reconciled?: () => Promise<void> } | null }))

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
        /* what these tests read of a backup: the chat lines it holds, and
           the blocks done */
        exportJson: async () => {
          disk.exports++
          const done = [...fakeDb.blocks.values()] as { id: string; status: string }[]
          return JSON.stringify({
            chat: fakeDb.chatAsc().map((m) => m.id),
            done: done.filter((b) => b.status === 'done').map((b) => b.id),
          })
        },
      }
    },
  }
})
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
    hasBackup: async () => true,
    readBackup: async () => (disk.shellOut ? null : disk.held),
    keepBackup: async (json: string) => {
      if (disk.shellOut) return null
      disk.kept.push(json)
      return 'Documents/MEW/mew-backup-kept-2026-06-09.json'
    },
    desktopShellReady: async () => !disk.shellOut,
    desktopShellLoaded: () => !disk.shellOut,
    writeBackup: async (json: string, opts: { dated?: boolean } = {}) => {
      const { chat, done } = JSON.parse(json) as { chat: string[]; done?: string[] }
      disk.writes.push({ dated: opts.dated !== false, chat, done })
      if (disk.gate) await disk.gate
      return true
    },
    registerCloseFlush: (dirty: () => boolean, flush: () => Promise<void>) => {
      disk.close.push({ dirty, flush })
    },
    onUpdateReady: (cb: (version: string) => void) => {
      disk.updateReady = cb
    },
    applyUpdate: async () => {
      disk.restarts.push(disk.writes.map((w) => ({ chat: w.chat })))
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
  disk.exports = 0
  disk.close = []
  disk.updateReady = null
  disk.restarts = []
  disk.held = null
  disk.kept = []
  disk.shellOut = false
  disk.gate = null
  disk.storeGate = null
  ;({ useMew } = await import('../store'))
})
/* task 227: each row's store outlives the row and writes to the same disk
   mock as the rows after it. A store that still owes a backup (one DS-1's
   hold kept back) keeps that backup's due time, so any later ask arms it
   again, on whatever clock is installed then. A module load still under
   way when the row ends would make that ask in a later row, whose clock
   then writes the backup there: a kept copy from the seeded-offer row
   before it was the one stray line CI saw at the next row's `disk.kept`.
   So the row's own loads land here, on the row's clock, and the timers
   they arm go with the row. */
afterEach(async () => {
  await vi.dynamicImportSettled()
  vi.clearAllTimers()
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

  it('a chat-only session reaches the disk copy, within its 10-minute window', async () => {
    await boot()
    const rows = fakeDb.chat.size
    await st().speak('thanks')
    expect(fakeDb.chat.size).toBeGreaterThan(rows)
    expect(fakeDb.blocks.size).toBe(2)
    await vi.advanceTimersByTimeAsync(CHAT_WINDOW + 1_000)
    expect(disk.writes).toHaveLength(1)
    expect(disk.writes[0].chat).toEqual(fakeDb.chatAsc().map((m) => m.id))
  })
})

const CHAT_WINDOW = 10 * 60_000

describe('PERF 22 — a chat line alone waits for its own window; the dated copy once a day', () => {
  /* five minutes of talk: a line every 20 s, each with MEW's answer */
  async function talk() {
    for (let t = 0; t < 5 * 60_000; t += 20_000) {
      await st().speak('thanks')
      await vi.advanceTimersByTimeAsync(20_000)
    }
  }

  it('five minutes of chat export nothing; the next backup holds every line', async () => {
    await boot()
    const exportsAtStart = disk.exports
    await talk()
    expect(disk.exports - exportsAtStart).toBe(0)
    expect(disk.writes).toEqual([])
    await vi.advanceTimersByTimeAsync(CHAT_WINDOW)
    expect(disk.exports - exportsAtStart).toBe(1)
    expect(disk.writes).toHaveLength(1)
    expect(disk.writes[0].chat).toEqual(fakeDb.chatAsc().map((m) => m.id))
  })

  it('a change to the week inside the chat window writes at 30 s and takes the chat with it', async () => {
    await boot()
    await st().speak('thanks')
    await vi.advanceTimersByTimeAsync(5_000)
    st().capture('Call the dentist')
    await vi.advanceTimersByTimeAsync(WINDOW + 1_000)
    expect(disk.writes).toHaveLength(1)
    expect(disk.writes[0].chat).toEqual(fakeDb.chatAsc().map((m) => m.id))
    /* the chat it carried owes no backup of its own */
    await vi.advanceTimersByTimeAsync(CHAT_WINDOW)
    expect(disk.writes).toHaveLength(1)
  })

  /* task 188, review n1: a backup whose time came while its timer had not run yet (a
     wake from sleep, a busy thread) writes at once, at the next ask, a chat line's
     included: the ask keeps the sooner time, which has passed, and waits no window of
     its own. setSystemTime moves the clock and leaves the timer its own 29 s, as a
     sleep does */
  it("a backup overdue on its live timer writes at the next ask, a chat line's too, without its 10 minutes", async () => {
    await boot()
    st().capture('Call the dentist')
    await vi.advanceTimersByTimeAsync(1_000)
    vi.setSystemTime(Date.now() + WINDOW + 60_000)
    expect(disk.writes).toEqual([])
    await st().speak('thanks')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(disk.writes).toHaveLength(1)
    expect(disk.writes[0].chat).toEqual(fakeDb.chatAsc().map((m) => m.id))
  })

  it('closing the window writes the chat that waited', async () => {
    await boot()
    await st().speak('thanks')
    await vi.advanceTimersByTimeAsync(WINDOW + 1_000)
    expect(disk.writes).toEqual([])
    const owed = disk.close.filter((hook) => hook.dirty())
    expect(owed).toHaveLength(1)
    for (const hook of owed) await hook.flush()
    expect(disk.writes).toHaveLength(1)
    expect(disk.writes[0].chat).toEqual(fakeDb.chatAsc().map((m) => m.id))
    expect(disk.close.filter((hook) => hook.dirty())).toEqual([])
  })

  /* task 117 (1): the tray's quit, the app menu's Quit and an update's
     install on Windows ask through the shell's exit (task 188), as the
     window's close does: the ask waits for a block write still in flight,
     and the backup holds it */
  it("the shell's exit waits for a block write still in flight, and the backup holds it", async () => {
    await boot()
    let land = () => {}
    disk.storeGate = new Promise<void>((r) => (land = r))
    st().toggleComplete('b2')
    await vi.advanceTimersByTimeAsync(0)
    let answered = false
    const exit = (async () => {
      for (const hook of disk.close) if (hook.dirty()) await hook.flush()
    })().then(() => (answered = true))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(answered, 'the exit waits for the write').toBe(false)
    expect(disk.writes, 'no backup before the write lands').toEqual([])
    land()
    await exit
    expect(disk.writes).toHaveLength(1)
    expect(disk.writes[0].done).toEqual(['b2'])
  })

  it('a reload writes the chat that waited before the page goes', async () => {
    await boot()
    await st().speak('thanks')
    await vi.advanceTimersByTimeAsync(WINDOW + 1_000)
    expect(disk.writes).toEqual([])
    const { reloadMew } = await import('../reloadMew')
    const { writesSettled } = await import('../pendingWrites')
    const atReload: string[][] = []
    const reload = reloadMew(writesSettled, () => atReload.push(...disk.writes.map((w) => w.chat)))
    await vi.advanceTimersByTimeAsync(0)
    await reload
    expect(atReload).toEqual([fakeDb.chatAsc().map((m) => m.id)])
  })

  it('a reload with the backup on disk held writes nothing through the shell: the start after it keeps it', async () => {
    /* a start whose shell's calls were out holds the backup on disk as it
       is, its offer on mew-backup.json still owed (PERF 6, DS-1's keep) */
    disk.held = JSON.stringify({ blocks: [], chat: [] })
    disk.shellOut = true
    fakeDb.blocks.set('b1', block('b1', '2026-06-10', 600, 660))
    fakeDb.settings = {
      brainRecords: false,
      hasSeenOnboarding: true,
      backupHold: 'keep',
      backupOffer: 'mew-backup.json',
    } as Settings
    await st().hydrate()
    await vi.advanceTimersByTimeAsync(2 * WINDOW)
    expect(st().settings.backupHold).toBe('keep')
    /* the shell's calls are in by the tap on "reload MEW" */
    disk.shellOut = false
    disk.writes = []
    await st().speak('thanks')
    await vi.advanceTimersByTimeAsync(WINDOW + 1_000)
    const { reloadMew } = await import('../reloadMew')
    const { writesSettled } = await import('../pendingWrites')
    const reload = reloadMew(writesSettled, () => {})
    await vi.advanceTimersByTimeAsync(0)
    await reload
    expect(disk.kept).toEqual([])
    expect(disk.writes).toEqual([])
    expect(st().settings).toMatchObject({ backupHold: 'keep', backupOffer: 'mew-backup.json' })
  })

  it('a reload with the seeded offer open, on a sample week the owner touched, keeps no copy and writes nothing through the shell', async () => {
    /* a first start with a backup on disk: the sample week, and the offer
       of that backup, which holds the disk as it is (DS-1's offer) */
    disk.held = JSON.stringify({ blocks: [], chat: [] })
    await st().hydrate()
    await vi.advanceTimersByTimeAsync(0)
    expect(st().settings).toMatchObject({ backupHold: 'offer', backupOffer: 'mew-backup.json' })
    disk.writes = []
    /* the owner checks off a sample block, so the week is theirs now, and
       taps "reload MEW" inside the backup's window */
    const sample = st().blocks.find((b) => b.status === 'open' && !b.placedBy)!
    st().toggleComplete(sample.id)
    await vi.advanceTimersByTimeAsync(1_000)
    const { reloadMew } = await import('../reloadMew')
    const { writesSettled } = await import('../pendingWrites')
    const reload = reloadMew(writesSettled, () => {})
    await vi.advanceTimersByTimeAsync(0)
    await reload
    /* the start after the reload answers the offer: the page that goes
       keeps no copy, moves no offer and writes nothing */
    expect(disk.kept).toEqual([])
    expect(disk.writes).toEqual([])
    expect(st().settings).toMatchObject({ backupHold: 'offer', backupOffer: 'mew-backup.json' })
  })

  /* #341's round 4 (e), with the shell's close and exit (task 188 lands second, so it
     carries the check): the window's close and the shell's exit ask each run the flush
     it says it owes, as desktopShell's close hook and answerExit do */
  const closeAndExit = async () => {
    for (let ask = 0; ask < 2; ask++)
      for (const hook of disk.close) if (hook.dirty()) await hook.flush()
  }

  it("the shell's close and exit with the backup on disk held write nothing through the shell, and leave the hold and its offer for the next start", async () => {
    disk.held = JSON.stringify({ blocks: [], chat: [] })
    disk.shellOut = true
    fakeDb.blocks.set('b1', block('b1', '2026-06-10', 600, 660))
    fakeDb.settings = {
      brainRecords: false,
      hasSeenOnboarding: true,
      backupHold: 'keep',
      backupOffer: 'mew-backup.json',
    } as Settings
    await st().hydrate()
    await vi.advanceTimersByTimeAsync(2 * WINDOW)
    expect(st().settings.backupHold).toBe('keep')
    disk.shellOut = false
    disk.writes = []
    await st().speak('thanks')
    await vi.advanceTimersByTimeAsync(WINDOW + 1_000)
    await closeAndExit()
    expect(disk.kept).toEqual([])
    expect(disk.writes).toEqual([])
    expect(st().settings).toMatchObject({ backupHold: 'keep', backupOffer: 'mew-backup.json' })
  })

  it("the shell's close and exit with the seeded offer open, on a sample week the owner touched, keep no copy and write nothing", async () => {
    disk.held = JSON.stringify({ blocks: [], chat: [] })
    await st().hydrate()
    await vi.advanceTimersByTimeAsync(0)
    expect(st().settings).toMatchObject({ backupHold: 'offer', backupOffer: 'mew-backup.json' })
    disk.writes = []
    const sample = st().blocks.find((b) => b.status === 'open' && !b.placedBy)!
    st().toggleComplete(sample.id)
    await vi.advanceTimersByTimeAsync(1_000)
    await closeAndExit()
    expect(disk.kept).toEqual([])
    expect(disk.writes).toEqual([])
    expect(st().settings).toMatchObject({ backupHold: 'offer', backupOffer: 'mew-backup.json' })
  })

  /* a backup on disk that does not open: the start holds it for 'keep', and
     today's dated copy is the one write that hold allows (DS-1 ruling 7). A
     week change asks for it 30 s on; it is held at the disk, and a second
     change comes while it is under way */
  const keptWithAWriteUnderWay = async (): Promise<() => void> => {
    fakeDb.blocks.set('b1', block('b1', '2026-06-10', 600, 660))
    fakeDb.blocks.set('b2', block('b2', '2026-06-11', 600, 660))
    fakeDb.settings = {
      brainRecords: false,
      hasSeenOnboarding: true,
      backupHold: 'keep',
      backupOffer: 'mew-backup.json',
    } as Settings
    await st().hydrate()
    await vi.advanceTimersByTimeAsync(2 * WINDOW)
    expect(st().settings.backupHold).toBe('keep')
    disk.writes = []
    let land!: () => void
    disk.gate = new Promise<void>((done) => (land = done))
    st().toggleComplete('b1')
    await vi.advanceTimersByTimeAsync(WINDOW + 1_000)
    expect(disk.writes).toHaveLength(1)
    st().toggleComplete('b2')
    return land
  }

  it("under a hold, the shell's close and exit wait for a write already under way, then write nothing new", async () => {
    const land = await keptWithAWriteUnderWay()
    let answered = false
    const out = closeAndExit().then(() => (answered = true))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(answered).toBe(false)
    land()
    await out
    expect(disk.writes).toHaveLength(1)
    expect(disk.kept).toEqual([])
    expect(st().settings).toMatchObject({ backupHold: 'keep', backupOffer: 'mew-backup.json' })
  })

  it('under a hold, a reload waits for a write already under way, then writes nothing new', async () => {
    const land = await keptWithAWriteUnderWay()
    const { reloadMew } = await import('../reloadMew')
    const { writesSettled } = await import('../pendingWrites')
    let gone = false
    const reload = reloadMew(writesSettled, () => (gone = true))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(gone).toBe(false)
    land()
    await vi.advanceTimersByTimeAsync(0)
    await reload
    expect(gone).toBe(true)
    expect(disk.writes).toHaveLength(1)
    expect(st().settings).toMatchObject({ backupHold: 'keep', backupOffer: 'mew-backup.json' })
  })

  it("an update's restart writes the chat that waited before the installer runs", async () => {
    await boot()
    disk.updateReady!('0.2.0')
    const offer = st().chat.findLast((m) => m.nudgeType === 'update')!
    await st().speak('thanks')
    await vi.advanceTimersByTimeAsync(WINDOW + 1_000)
    expect(disk.writes).toEqual([])
    st().nudgeAction(offer.id, 'restart')
    await vi.advanceTimersByTimeAsync(0)
    expect(disk.restarts).toHaveLength(1)
    expect(disk.restarts[0]).toEqual([{ chat: fakeDb.chatAsc().map((m) => m.id) }])
  })

  it('a second start on the same day writes no dated copy; the next day writes its own', async () => {
    expect((await boot()).map((w) => w.dated)).toEqual([true])
    /* MEW closes and starts again on the same disk, later that day */
    vi.setSystemTime(new Date(2026, 5, 9, 16, 0))
    vi.resetModules()
    ;({ useMew } = await import('../store'))
    await st().hydrate()
    await vi.advanceTimersByTimeAsync(2 * WINDOW)
    st().capture('Book the train')
    await vi.advanceTimersByTimeAsync(WINDOW + 1_000)
    expect(disk.writes.map((w) => w.dated)).not.toContain(true)
    expect(disk.writes.length).toBeGreaterThan(0)

    vi.setSystemTime(new Date(2026, 5, 10, 9, 0))
    st().capture('Water the plants')
    await vi.advanceTimersByTimeAsync(WINDOW + 1_000)
    expect(disk.writes.at(-1)!.dated).toBe(true)
  })
})
