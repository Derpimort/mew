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
import { aiAdapterMock, brainMock, desktopMock, notifyMock } from './storeHarness'
import { memStorage } from './memStorage'

/* the restore's way back, kept on this device's disk across starts */
const disk = vi.hoisted(() => ({ snapshots: new Map<string, string>() }))
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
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

const TODAY = dayKey(new Date())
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

let ls: ReturnType<typeof memStorage>
/** the page's window events, one target per start */
let page: EventTarget

/** A start: the app's modules, fresh, over the same database and
    localStorage. `chunkOut`: the replay's chunk does not arrive. */
async function start({ chunkOut = false } = {}) {
  vi.resetModules()
  vi.doMock('../closeReplay', async (original) => {
    if (chunkOut) throw new TypeError('Failed to fetch dynamically imported module')
    return original()
  })
  vi.doMock('../../adapters/storage', async (real) => {
    const mod = await real<typeof import('../../adapters/storage')>()
    return {
      ...mod,
      createDexieStorage: () => {
        const port = mod.createDexieStorage()
        return {
          ...port,
          load: () => {
            const step = hook.beforeLoad
            hook.beforeLoad = null
            step?.()
            return port.load()
          },
        }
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
    that check, so the tap is made again until its line comes, as the owner
    would make it */
async function putBack({ useMew, writesSettled }: Started) {
  const line = useMew
    .getState()
    .chat.findLast((m: ChatMessage) => m.choices?.some((c) => c.id.startsWith('put-back-')))!
  const chip = line.choices!.find((c) => c.id.startsWith('put-back-'))!
  await vi.waitFor(
    async () => {
      await useMew.getState().pickChoice(line.id, chip.id)
      expect(useMew.getState().chat.some((m) => /^Put back: /.test(m.body))).toBe(true)
    },
    { timeout: 4_000 }
  )
  await writesSettled()
}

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

beforeEach(async () => {
  hook.beforeLoad = null
  disk.snapshots.clear()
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
  it('a restore, with the journal of a start whose replay chunk was out: the restored week stands', async () => {
    ls.setItem(JOURNAL, journalText())
    const a = await start({ chunkOut: true })
    expect(ls.getItem(JOURNAL), 'the journal waits for a start that lays it').not.toBeNull()
    expect(week(a.useMew.getState().blocks)).toBe(OWN_WEEK)
    expect(await a.useMew.getState().importData(BACKUP)).toBe('restored')
    await a.writesSettled()
    await weekStands(a, RESTORED_WEEK)
  })

  it("a restore, with the journal of another tab's close: the restored week stands", async () => {
    const a = await start()
    journalFromAnotherTab()
    expect(await a.useMew.getState().importData(BACKUP)).toBe('restored')
    await a.writesSettled()
    await weekStands(a, RESTORED_WEEK)
  })

  it('a put-back, with the journal of a start whose replay chunk was out: the week from before the restore stands', async () => {
    const first = await start()
    expect(await first.useMew.getState().importData(BACKUP)).toBe('restored')
    await first.writesSettled()
    ls.setItem(JOURNAL, journalText())
    const a = await start({ chunkOut: true })
    expect(ls.getItem(JOURNAL)).not.toBeNull()
    expect(week(a.useMew.getState().blocks)).toBe(RESTORED_WEEK)
    await putBack(a)
    await weekStands(a, OWN_WEEK)
  })

  it("a put-back, with the journal of another tab's close: the week from before the restore stands", async () => {
    const a = await start()
    expect(await a.useMew.getState().importData(BACKUP)).toBe('restored')
    await a.writesSettled()
    journalFromAnotherTab()
    await putBack(a)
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
