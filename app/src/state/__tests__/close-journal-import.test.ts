/* Task 139, review M1: a restore or a put-back replaces this device's copy,
   and a close's journal waiting meanwhile goes with the copy it was written
   for, as the write keeper's held rows do (writeKeeper.ts, `replace`). A
   journal waits mid-session after a start whose replay chunk was out (the
   reload line), or after another tab's close. Laid at the import's read-back,
   or at the next start, it would put rows of the week before the restore
   into the week the restore brought, where its way back holds none of them.
   These run the real store over the real Dexie on fake-indexeddb; a start is
   a fresh copy of the app's modules over the same database and the same
   localStorage. Fixtures are neutral. */

import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SCHEMA_VERSION } from '../../adapters/storage-port'
import { DEFAULT_SETTINGS, type Block, type ChatMessage, type Settings } from '../../domain/types'
import { dayKey } from '../../domain/time'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fenceLost,
  fencePerTest,
  notifyMock,
  suiteClockPerTest,
} from './storeHarness'
import { TEST_NOW } from './testClock'
import { memStorage } from './memStorage'

/* the restore's way back, kept on this device's disk across starts. Only
   the desktop keeps it there: on the web it lives in the tab that made it
   (task 77, H8), so a row that puts back from a later start runs as the
   desktop (`tauri`) */
const disk = vi.hoisted(() => ({ snapshots: new Map<string, string>(), tauri: false }))
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  isTauri: () => disk.tauri,
  writeRestoreSnapshot: async (json: string, which = 'restore') => {
    disk.snapshots.set(which, json)
    return true
  },
  readRestoreSnapshot: async (which = 'restore') => disk.snapshots.get(which) ?? null,
  restoreSnapshotPath: (which = 'restore') => `Documents/MEW/mew-before-${which}.json`,
}))
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

const TODAY = dayKey(TEST_NOW)
const block = (id: string, title: string, startMin: number): Block => ({
  id,
  title,
  tag: 'work',
  dayKey: TODAY,
  startMin,
  endMin: startMin + 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
const OWN = [block('own-1', 'Spec review', 10 * 60), block('own-2', 'Walk', 12 * 60)]
const HERE: Settings = { ...DEFAULT_SETTINGS, mewName: 'Pixie' }
const BACKUP = JSON.stringify({
  blocks: [block('kept-1', 'Plan the quarter', 9 * 60)],
  captures: [],
  chat: [],
  memory: [],
  settings: { ...DEFAULT_SETTINGS, mewName: 'Mochi' },
})
const JOURNAL = 'mew-close-journal'
/* what a close left on its way: an edit of a row and a new one */
const JOURNAL_ROWS = {
  blocks: {
    'own-1': block('own-1', 'Spec review, edited just before the close', 10 * 60),
    'late-1': block('late-1', 'Call the dentist', 15 * 60),
  },
}
const journalText = () => JSON.stringify({ v: SCHEMA_VERSION, rows: JOURNAL_ROWS })

/* a step run once, as the next read of the copy begins (an import's
   read-back, after the import has committed and the keeper has let go) */
const hook = vi.hoisted(() => ({ beforeLoad: null as (() => void) | null }))
/* whether the replay's chunk arrives when the app asks for it */
const chunk = vi.hoisted(() => ({ out: false }))

let ls: ReturnType<typeof memStorage>
/** the page's window events, one target per start */
let page: EventTarget

/** A start: the app's modules, fresh, over the same database and
    localStorage. `chunkOut`: the replay's chunk does not arrive (until a
    case lets it, `chunk.out = false`). */
async function start({ chunkOut = false } = {}) {
  vi.resetModules()
  chunk.out = chunkOut
  vi.doMock('../closeReplay', async (original) => {
    if (chunk.out) throw new TypeError('Failed to fetch dynamically imported module')
    return original()
  })
  vi.doMock('../../adapters/storage', async (real) => {
    const mod = await real<typeof import('../../adapters/storage')>()
    return {
      ...mod,
      createDexieStorage: () => {
        const port = mod.createDexieStorage()
        return fenceLost({
          ...port,
          load: () => {
            const step = hook.beforeLoad
            hook.beforeLoad = null
            step?.()
            return port.load()
          },
        })
      },
    }
  })
  page = new EventTarget()
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page))
  vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page))
  const { useMew } = await import('../store')
  const { writesSettled } = await import('../pendingWrites')
  const at = Date.now()
  useMew.setState({ lastTickDay: dayKey(new Date(at)), nowMs: at, lastActivityMs: at })
  await useMew.getState().hydrate()
  return { useMew, writesSettled }
}
type Started = Awaited<ReturnType<typeof start>>

/** another tab of the profile closed and left a journal (a storage event) */
function journalFromAnotherTab() {
  const value = journalText()
  ls.setItem(JOURNAL, value)
  page.dispatchEvent(Object.assign(new Event('storage'), { key: JOURNAL, newValue: value }))
}

/** the blocks table, as storage holds it */
async function storedBlocks(): Promise<Block[]> {
  const { MewDb } = await import('../../adapters/storage')
  const db = new MewDb()
  const rows = await db.blocks.toArray()
  db.close()
  return rows
}
const week = (blocks: Block[]) =>
  blocks
    .map((b) => `${b.id}: ${b.title}`)
    .sort()
    .join(' | ')
const OWN_WEEK = week(OWN)
const RESTORED_WEEK = week([block('kept-1', 'Plan the quarter', 9 * 60)])

/** the restore's way back, tapped; it lands with its line. A start checks
    for a put-back to finish (resumePutBack), and a tap made meanwhile joins
    that check (task 202), so the tap is made again until its line comes, as
    the owner would make it. With something changed since the restore, the
    first tap names it and its own chip confirms. */
async function putBack({ useMew, writesSettled }: Started) {
  const chips = (prefix: string) =>
    useMew
      .getState()
      .chat.flatMap((m: ChatMessage) =>
        (m.choices ?? []).filter((c) => c.id.startsWith(prefix)).map((c) => [m.id, c.id] as const)
      )
  await vi.waitFor(
    async () => {
      const [msgId, chipId] = (chips('set-aside-').at(-1) ?? chips('put-back-').at(-1))!
      await useMew.getState().pickChoice(msgId, chipId)
      expect(useMew.getState().chat.some((m) => /^Put back: /.test(m.body))).toBe(true)
    },
    { timeout: 4_000 }
  )
  await writesSettled()
}

/** the rows a way back holds (a restore's copy, or what a put-back set aside) */
const heldIn = (json: string | undefined) => week((JSON.parse(json!) as { blocks: Block[] }).blocks)
/** the journal's own rows, as the week shows them */
const EDITED = 'own-1: Spec review, edited just before the close'
const LATE = 'late-1: Call the dentist'

/** what each case checks once the import has landed: the week is the one
    the import brought, on screen and on disk; the journal is gone; and the
    next start lays nothing over it */
async function weekStands({ useMew }: Started, want: string) {
  expect(week(useMew.getState().blocks)).toBe(want)
  expect(week(await storedBlocks())).toBe(want)
  expect(ls.getItem(JOURNAL), 'the journal went with the copy it was written for').toBeNull()
  const next = await start()
  expect(week(next.useMew.getState().blocks)).toBe(want)
  expect(week(await storedBlocks())).toBe(want)
}

fencePerTest()
/* task 134: real timers and the real database, Date from the suite clock */
suiteClockPerTest()
beforeEach(async () => {
  hook.beforeLoad = null
  disk.snapshots.clear()
  disk.tauri = false
  ls = memStorage()
  vi.stubGlobal('localStorage', ls)
  await new Promise<void>((done) => {
    const req = indexedDB.deleteDatabase('mew')
    req.onsuccess = req.onerror = req.onblocked = () => done()
  })
  const { MewDb } = await import('../../adapters/storage')
  const db = new MewDb()
  await db.kv.put({ key: 'settings', value: HERE })
  await db.blocks.bulkPut(OWN)
  db.close()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

/* the first row brings the store's module graph in, cold: 1.8 s alone, and
   past 5 s on a loaded machine */
describe('M1: a waiting journal goes with the copy an import replaces', { timeout: 20_000 }, () => {
  /* browser rows 5b and 5c (6318): a journal older than a restore never
     lands on the restored copy; it lands in what the restore sets aside,
     laid at the tap as a start lays it, or goes with the copy when its
     chunk is still out */
  it("a restore, with the journal of another tab's close: the restored week stands, and its way back holds the edits", async () => {
    const a = await start()
    journalFromAnotherTab()
    expect(await a.useMew.getState().importData(BACKUP)).toBe('restored')
    await a.writesSettled()
    const held = heldIn(a.useMew.getState().restoreSnapshot?.json)
    expect(held).toContain(EDITED)
    expect(held).toContain(LATE)
    await weekStands(a, RESTORED_WEEK)
  })

  /* task 139 x task 171 (the join of #347 and #355): a waiting journal is the
     owner's last edits to the copy of before the restore, so it is laid
     before the import's landing window opens and before the way back's copy.
     Laid after the copy, the way back would lose it; laid inside the window,
     a settings edit in it would be laid on the restored row. A journal that
     holds a settings edit: the way back holds it, and the restored settings
     stand without it, on screen and on disk */
  it('a restore, with a journal that holds a settings edit: the way back holds the edit, and the restored settings stand', async () => {
    const a = await start()
    const value = JSON.stringify({
      v: SCHEMA_VERSION,
      rows: { ...JOURNAL_ROWS, settings: { settings: { ...HERE, briefMin: 6 * 60 + 15 } } },
    })
    ls.setItem(JOURNAL, value)
    page.dispatchEvent(Object.assign(new Event('storage'), { key: JOURNAL, newValue: value }))
    expect(await a.useMew.getState().importData(BACKUP)).toBe('restored')
    await a.writesSettled()
    const way = a.useMew.getState().restoreSnapshot?.json
    expect(
      (JSON.parse(way!) as { settings: Settings }).settings.briefMin,
      "the way back holds the journal's setting"
    ).toBe(6 * 60 + 15)
    expect(heldIn(way)).toContain(EDITED)
    const { MewDb } = await import('../../adapters/storage')
    const db = new MewDb()
    const row = (await db.kv.get('settings'))?.value as Settings
    db.close()
    for (const [where, settings] of [
      ['on screen', a.useMew.getState().settings],
      ['on disk', row],
    ] as const) {
      expect(settings.mewName, `the restored settings stand, ${where}`).toBe('Mochi')
      expect(settings.briefMin, `the journal's setting is not laid on them, ${where}`).toBe(
        DEFAULT_SETTINGS.briefMin
      )
    }
    await weekStands(a, RESTORED_WEEK)
  })

  it('a restore, with the journal of a start whose replay chunk was out and is in at the tap: the same', async () => {
    ls.setItem(JOURNAL, journalText())
    const a = await start({ chunkOut: true })
    expect(ls.getItem(JOURNAL), 'the journal waits for a start that lays it').not.toBeNull()
    expect(week(a.useMew.getState().blocks)).toBe(OWN_WEEK)
    chunk.out = false
    expect(await a.useMew.getState().importData(BACKUP)).toBe('restored')
    await a.writesSettled()
    expect(heldIn(a.useMew.getState().restoreSnapshot?.json)).toContain(LATE)
    await weekStands(a, RESTORED_WEEK)
  })

  it('a restore, with that journal and the chunk still out at the tap: the restored week stands, and the journal goes with the copy', async () => {
    ls.setItem(JOURNAL, journalText())
    const a = await start({ chunkOut: true })
    expect(await a.useMew.getState().importData(BACKUP)).toBe('restored')
    await a.writesSettled()
    expect(heldIn(a.useMew.getState().restoreSnapshot?.json)).toBe(OWN_WEEK)
    await weekStands(a, RESTORED_WEEK)
  })

  it("a put-back, with the journal of another tab's close: the week from before the restore stands, and what it sets aside holds the edits", async () => {
    const a = await start()
    expect(await a.useMew.getState().importData(BACKUP)).toBe('restored')
    await a.writesSettled()
    journalFromAnotherTab()
    await putBack(a)
    const aside = heldIn(a.useMew.getState().putBackSnapshot?.json)
    expect(aside).toContain(EDITED)
    expect(aside).toContain(LATE)
    await weekStands(a, OWN_WEEK)
  })

  it('a put-back, with the journal of a start whose replay chunk was out and is in at the tap: the same', async () => {
    disk.tauri = true // the put-back is a later start's
    const first = await start()
    expect(await first.useMew.getState().importData(BACKUP)).toBe('restored')
    await first.writesSettled()
    ls.setItem(JOURNAL, journalText())
    const a = await start({ chunkOut: true })
    expect(week(a.useMew.getState().blocks)).toBe(RESTORED_WEEK)
    chunk.out = false
    await putBack(a)
    expect(heldIn(a.useMew.getState().putBackSnapshot?.json)).toContain(LATE)
    await weekStands(a, OWN_WEEK)
  })

  it('a put-back, with that journal and the chunk still out at the tap: the week from before the restore stands, and the journal goes with the copy', async () => {
    disk.tauri = true // the put-back is a later start's
    const first = await start()
    expect(await first.useMew.getState().importData(BACKUP)).toBe('restored')
    await first.writesSettled()
    ls.setItem(JOURNAL, journalText())
    const a = await start({ chunkOut: true })
    expect(ls.getItem(JOURNAL)).not.toBeNull()
    await putBack(a)
    expect(heldIn(a.useMew.getState().putBackSnapshot?.json)).toBe(RESTORED_WEEK)
    await weekStands(a, OWN_WEEK)
  })

  it("a restore, with another tab's close after its commit and before its read-back: the restored week stands", async () => {
    const a = await start()
    hook.beforeLoad = journalFromAnotherTab
    expect(await a.useMew.getState().importData(BACKUP)).toBe('restored')
    await a.writesSettled()
    await weekStands(a, RESTORED_WEEK)
  })

  it('an import that does not land leaves the journal waiting, for the start that lays it', async () => {
    ls.setItem(JOURNAL, journalText())
    const a = await start({ chunkOut: true })
    await expect(a.useMew.getState().importData('{"not": "a backup"}')).resolves.toBe(
      'not-a-backup'
    )
    expect(ls.getItem(JOURNAL)).not.toBeNull()
    const next = await start()
    expect(next.useMew.getState().blocks.find((b) => b.id === 'own-1')?.title).toBe(
      'Spec review, edited just before the close'
    )
    expect(ls.getItem(JOURNAL)).toBeNull()
  })
})
