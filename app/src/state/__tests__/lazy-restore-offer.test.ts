/* PERF 16 (task 135), the answers to the restore offer, cold (lazy-load-rule.md
   §2, §5 and §7). DS-1's answers to the desktop's restore offer ("bring it
   back", "start fresh", "try again now") and their lines are a chunk of their
   own (state/backupCare.ts), off main. On the desktop hydrate starts it in its
   one wait, and a tap before it is in waits on that one load. Each test starts
   with a fresh module registry, so the chunk is cold when the store first asks
   for it. Every case awaits what it drives (hydrate, the tap); none waits by
   time. The profile is a desktop restart with the offer still open, so the
   offer is on screen once hydrate has set the chat. Fixtures are neutral. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aiAdapterMock, brainMock, fakeDb, notifyMock, storageMock } from './storeHarness'
import type { Block, ChatMessage, Settings } from '../../domain/types'

/* a desktop whose Documents/MEW holds a backup from an earlier install */
const disk = vi.hoisted(() => ({
  backup: null as string | null,
  /* the file is there and does not open (a cloud file offline) */
  unread: false,
  kept: [] as string[],
  snapshots: 0,
}))

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())
vi.mock('../../adapters/desktop', async () => {
  const { desktopMock } = await import('./storeHarness')
  return {
    ...desktopMock(),
    isTauri: () => true,
    readBackup: async () => (disk.unread ? null : disk.backup),
    hasBackup: async () => disk.backup !== null,
    keepBackup: async (json: string) => {
      disk.kept.push(json)
      return 'Documents/MEW/mew-backup-kept-2026-06-09.json'
    },
    latestBackupDate: async () => 'Tuesday',
    backupPath: (file = 'mew-backup.json') => `Documents/MEW/${file}`,
    restoreSnapshotPath: () => 'Documents/MEW/mew-backup-before-restore.json',
    writeRestoreSnapshot: async () => {
      disk.snapshots++
      return true
    },
  }
})

import { CHAT_BOOT_PAGE } from '../../adapters/storage-port'
import { NOT_LOADED } from '../firstUse'
import { writesSettled } from '../pendingWrites'

/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

/* the chunk, counted. `failing` makes each load fail the way a browser fails
   to fetch a chunk while offline; `gate` holds a load open until the test
   lets it through, and `started` says a load has begun. Registered per test
   (doMock, after resetModules), so each test's first import runs it afresh. */
const chunk = {
  loads: 0,
  failing: false,
  gate: null as Promise<void> | null,
  started: null as (() => void) | null,
}
const countedChunk = async (importOriginal: () => Promise<unknown>) => {
  chunk.loads++
  chunk.started?.()
  if (chunk.gate) await chunk.gate
  if (chunk.failing) throw new TypeError('Failed to fetch dynamically imported module')
  return importOriginal()
}

type Store = typeof import('../store')
let useMew: Store['useMew']
const st = () => useMew.getState()
const chat = () => st().chat
const open = (id: string) => !chat().find((m) => m.id === id)?.resolved

const AT = new Date(2026, 5, 9, 9, 40).getTime()
const THEIR_WEEK = JSON.stringify({
  blocks: [],
  captures: [],
  chat: [],
  memory: [],
  settings: null,
})

/* the offer, open since the start before this one */
function offer(id: string, retry: boolean): ChatMessage {
  return {
    id,
    role: 'nudge',
    body: retry
      ? 'Documents/MEW/mew-backup.json did not open just now, so this week stays as it is.'
      : 'found a backup from Tuesday in Documents/MEW — want me to bring it back?',
    ts: AT - 60_000,
    nudgeType: 'restore',
    nudgeLabel: 'backup found',
    actions: retry
      ? [{ id: 'retry', label: 'try again now', kind: 'primary' }]
      : [
          { id: 'accept', label: 'bring it back', kind: 'primary' },
          { id: 'decline', label: 'start fresh', kind: 'secondary' },
        ],
  }
}

/* a desktop restart: the sample week is on screen, the disk is held for the
   offer, and the offer is open in chat. With `retry`, the backup did not
   open at the start before, and it still does not: the card offers "try
   again now" */
function restartWithTheOfferOpen(retry = false) {
  disk.unread = retry
  const block: Block = {
    id: 'b1',
    title: 'Planning',
    tag: 'work',
    dayKey: '2026-06-09',
    startMin: 600,
    endMin: 660,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
  }
  fakeDb.blocks.set(block.id, block)
  fakeDb.chat.set('restore-offer', offer('restore-offer', retry))
  fakeDb.settings = {
    /* the brain keeps no records here: the answers never touch it */
    brainRecords: false,
    backupHold: retry ? 'keep' : 'offer',
    backupOffer: 'mew-backup.json',
  } as Settings
}

beforeEach(async () => {
  vi.setSystemTime(AT)
  vi.resetModules()
  vi.doMock('../backupCare', countedChunk)
  chunk.loads = 0
  chunk.failing = false
  chunk.gate = null
  chunk.started = null
  fakeDb.reset()
  disk.backup = THEIR_WEEK
  disk.unread = false
  disk.kept = []
  disk.snapshots = 0
  ;({ useMew } = await import('../store'))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  /* the storage every test starts on (task 171's rows read a windowed one) */
  vi.doMock('../../adapters/storage', () => storageMock())
})

describe('PERF 16 — the answers to the restore offer, cold', () => {
  it('a desktop start: hydrate resolves with the chunk in, and "bring it back" acts on that one load', async () => {
    restartWithTheOfferOpen()
    expect(chunk.loads).toBe(0)
    await st().hydrate()
    expect(chunk.loads).toBe(1)

    await st().nudgeAction('restore-offer', 'accept')
    expect(chat().at(-1)?.body).toMatch(/^Restored/)
    expect(open('restore-offer')).toBe(false)
    expect(disk.snapshots).toBeGreaterThan(0)
    expect(chunk.loads).toBe(1)
  })

  it('a tap during the load waits for it and acts once: "bring it back", then "start fresh", on one load', async () => {
    restartWithTheOfferOpen()
    /* the load hydrate starts is held open; it starts after the chat is set */
    let letThrough!: () => void
    chunk.gate = new Promise<void>((resolve) => (letThrough = resolve))
    const started = new Promise<void>((resolve) => (chunk.started = resolve))
    const booting = st().hydrate()
    await started
    expect(open('restore-offer')).toBe(true)

    const taps = [
      st().nudgeAction('restore-offer', 'accept'),
      st().nudgeAction('restore-offer', 'decline'),
    ]
    /* nothing is answered while the chunk is on its way */
    expect(open('restore-offer')).toBe(true)
    expect(chat().some((m) => /^Restored|Starting fresh/.test(m.body))).toBe(false)

    letThrough()
    await Promise.all([booting, ...taps])
    expect(chunk.loads).toBe(1)
    /* the first tap is the answer, once; the second finds the offer answered */
    expect(chat().filter((m) => /^Restored/.test(m.body))).toHaveLength(1)
    expect(chat().some((m) => /Starting fresh/.test(m.body))).toBe(false)
    expect(chat().find((m) => m.id === 'restore-offer')?.resolved).toBe('bring it back')
    expect(disk.kept).toEqual([])
  })

  it.each([
    ['restore-offer', 'accept', false],
    ['restore-offer', 'decline', false],
    ['restore-offer', 'retry', true],
  ] as const)(
    'a failed load: "%s" %s gives the reload line with its chip, the offer stays open and the file as it is; the loader retries on the next tap',
    async (id, action, retry) => {
      restartWithTheOfferOpen(retry)
      chunk.failing = true
      await st().hydrate()
      expect(st().hydrated).toBe(true)
      const held = { ...st().settings }

      await st().nudgeAction(id, action)
      /* the line says a reload brings it, in positive words, with one chip */
      const lines = chat().filter((m) => m.body === NOT_LOADED.backupCare)
      expect(lines).toHaveLength(1)
      expect(lines[0].body).not.toMatch(NEGATION)
      expect(lines[0]).toMatchObject({ role: 'nudge', nudgeType: 'reload' })
      expect(lines[0].actions).toEqual([{ id: 'reload', label: 'reload MEW', kind: 'primary' }])
      /* the offer is open as it was, and nothing is claimed about the file */
      expect(open(id)).toBe(true)
      expect(chat().some((m) => /no backup|holds no|Starting fresh|^Restored/.test(m.body))).toBe(
        false
      )
      expect(st().settings.backupHold).toBe(held.backupHold)
      expect(st().settings.backupOffer).toBe(held.backupOffer)
      expect(disk.kept).toEqual([])
      expect(disk.snapshots).toBe(0)

      /* the chip reloads MEW once the store's writes are in */
      const reload = vi.fn()
      vi.stubGlobal('location', { reload })
      st().nudgeAction(lines[0].id, 'reload')
      expect(reload).not.toHaveBeenCalled()
      await writesSettled()
      expect(reload).toHaveBeenCalledTimes(1)

      /* the loader itself retries: the next tap loads the chunk and acts */
      const loads = chunk.loads
      chunk.failing = false
      await st().nudgeAction(id, action)
      expect(chunk.loads).toBe(loads + 1)
      expect(open(id)).toBe(false)
    }
  )
})

/* Task 258: the card's buttons, typed while it is open, are its taps (the
   other nudge families are in typed-nudge-labels-258.test.ts) */
describe("task 258: the backup-found card's words, typed", () => {
  it('"bring it back" typed on the open card brings the backup back, as the tap does', async () => {
    restartWithTheOfferOpen()
    await st().hydrate()
    await st().speak('bring it back')
    expect(open('restore-offer'), 'CLAIM: the card is answered').toBe(false)
    expect(chat().at(-1)?.body, 'CLAIM: the backup comes back').toMatch(/^Restored/)
    expect(
      chat()
        .filter((m) => m.role === 'user')
        .map((m) => m.body),
      'as a tap: no line of the owner’s'
    ).toEqual([])
  })
})

/* Task 153: the offer's words ride the backup chunk (#291 J7). A seeded first
   start whose chunk does not arrive says the reload line in the offer's place
   and keeps the disk held for the offer; the reload line's promise is that a
   reload brings the notes, so the next start that still owes the offer says
   it, once. */
describe('task 153 — a start that still owes the offer says it again', () => {
  const OFFER = 'found a backup from Tuesday in Documents/MEW — want me to bring it back?'
  const offers = () => chat().filter((m) => m.nudgeType === 'restore')
  /* MEW starts again on the same disk and profile, with the chunk cold */
  async function nextStart() {
    vi.resetModules()
    vi.doMock('../backupCare', countedChunk)
    ;({ useMew } = await import('../store'))
    await st().hydrate()
  }
  /* the seeded first start, with every request for the chunk refused */
  async function firstStartWithTheChunkOut() {
    /* the brain keeps no records here: the offer never touches it */
    fakeDb.settings = { brainRecords: false } as Settings
    chunk.failing = true
    await st().hydrate()
    expect(chat().filter((m) => m.body === NOT_LOADED.backupLines)).toHaveLength(1)
    expect(offers()).toEqual([])
    expect(st().settings).toMatchObject({ backupHold: 'offer', backupOffer: 'mew-backup.json' })
    chunk.failing = false
  }

  it('the reload brings the offer: said once, with its two chips, and "bring it back" restores the backup it read', async () => {
    await firstStartWithTheChunkOut()
    await nextStart()
    expect(offers().map((m) => [m.body, m.actions!.map((a) => a.id)])).toEqual([
      [OFFER, ['accept', 'decline']],
    ])
    expect(disk.kept).toEqual([])
    await st().nudgeAction(offers()[0].id, 'accept')
    expect(chat().at(-1)?.body).toMatch(/^Restored/)
    expect(st().settings.backupHold).toBeUndefined()
  })

  it('a start after that says nothing more while its card is open', async () => {
    await firstStartWithTheChunkOut()
    await nextStart()
    await nextStart()
    expect(offers().map((m) => m.body)).toEqual([OFFER])
  })

  /* Task 171 (B): what a later start reads before it says the offer again. */
  /** a start that reads chat as storage does: the newest CHAT_BOOT_PAGE
      rows, older ones on request */
  async function nextStartWindowed() {
    vi.resetModules()
    vi.doMock('../backupCare', countedChunk)
    vi.doMock('../../adapters/storage', () => {
      const real = storageMock()
      return {
        createDexieStorage: () => {
          const port = real.createDexieStorage()
          return {
            ...port,
            load: async () => ({
              ...(await port.load()),
              chat: fakeDb.chatAsc().slice(-CHAT_BOOT_PAGE),
            }),
            loadChatOlderThan: async (ts: number) => fakeDb.chatAsc().filter((m) => m.ts < ts),
          }
        },
      }
    })
    ;({ useMew } = await import('../store'))
    await st().hydrate()
  }
  /** weeks of MEW's own lines, more than a start reads, and none of the owner's */
  function mewLines() {
    for (let i = 0; i < CHAT_BOOT_PAGE + 50; i++)
      fakeDb.chat.set(`line-${i}`, {
        id: `line-${i}`,
        role: 'mew',
        body: `a line of MEW's, ${i}`,
        ts: AT + 60_000 + i,
      })
  }

  it("(B1) the owner's change, then a start before any backup: nothing is offered, and the hold settles 'keep', so the next backup keeps the file under a dated name first", async () => {
    await firstStartWithTheChunkOut()
    /* the sample week is the owner's now */
    st().removeBlock(st().blocks[0].id)
    await writesSettled()
    expect(fakeDb.settings?.seedPrint).toBeUndefined()
    /* MEW is closed before its next backup, and starts again */
    await nextStart()
    expect(offers()).toEqual([])
    expect(fakeDb.settings?.backupHold).toBe('keep')
    expect(fakeDb.settings?.backupOffer).toBe('mew-backup.json')
    expect(disk.kept).toEqual([])
    /* and a start after that keeps the file first, and says where */
    await nextStart()
    expect(disk.kept).toEqual([THEIR_WEEK])
    expect(offers().map((m) => m.body)).toEqual([
      "Your earlier backup is kept as Documents/MEW/mew-backup-kept-2026-06-09.json, and this week's backups go on from here. Want me to bring it back?",
    ])
  })

  it("(B1) the owner's change with the offer's card open, then a start: the card stays the answer, and its accept keeps no second copy of the file it brings back", async () => {
    await firstStartWithTheChunkOut()
    await nextStart()
    expect(offers().map((m) => m.body)).toEqual([OFFER])
    st().removeBlock(st().blocks[0].id)
    await writesSettled()
    await nextStart()
    expect(fakeDb.settings?.backupHold).toBe('offer')
    expect(offers().map((m) => m.body)).toEqual([OFFER])
    await st().nudgeAction(offers()[0].id, 'accept')
    expect(chat().at(-1)?.body).toMatch(/^Restored/)
    expect(disk.kept).toEqual([])
  })

  it('(B2) an open card older than the chat a start reads: the start finds it, and says no second one', async () => {
    await firstStartWithTheChunkOut()
    await nextStart()
    expect(offers().map((m) => m.body)).toEqual([OFFER])
    mewLines()
    await nextStartWindowed()
    /* the card is past the start's window, and none is said in its place */
    expect(offers()).toEqual([])
    expect(fakeDb.chatAsc().filter((m) => m.nudgeType === 'restore')).toHaveLength(1)
    expect(st().settings.backupHold).toBe('offer')
  })

  it('(B3) with more chat than a start reads and no card anywhere, an untouched sample still hears the offer once', async () => {
    await firstStartWithTheChunkOut()
    mewLines()
    await nextStartWindowed()
    expect(offers().map((m) => m.body)).toEqual([OFFER])
    expect(fakeDb.chatAsc().filter((m) => m.nudgeType === 'restore')).toHaveLength(1)
  })

  it.each(['accept', 'decline'] as const)(
    'a start after the owner answered (%s) says nothing',
    async (answer) => {
      await firstStartWithTheChunkOut()
      await nextStart()
      await st().nudgeAction(offers()[0].id, answer)
      expect(st().settings.backupHold).toBeUndefined()
      const said = chat().length
      await nextStart()
      expect(
        chat()
          .slice(said)
          .filter((m) => m.nudgeType === 'restore')
      ).toEqual([])
    }
  )
})
