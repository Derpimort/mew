/* Task 171 (C): a whole-settings write while a restore's import lands.
   The import replaces the settings row inside its own transaction
   (storage.ts importJson); putSettings is a whole-row put; the landing's
   hydrate reads the row after it. A put made from the store's settings of
   before the restore, between the import's commit and that read (or while
   the import's transaction runs), would put the old settings back over
   the restored ones. These run the real store over the real Dexie on
   fake-indexeddb; a start is a fresh copy of the app's modules over the
   same database. Fixtures are neutral. */

import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Block, type Settings } from '../../domain/types'
import { dayKey } from '../../domain/time'
import { aiAdapterMock, brainMock, desktopMock, notifyMock } from './storeHarness'

vi.mock('../../adapters/desktop', () => desktopMock())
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
const HERE: Settings = { ...DEFAULT_SETTINGS, mewName: 'Pixie', briefMin: 10 }
const BACKUP = JSON.stringify({
  blocks: [block('kept-1', 'Plan the quarter', 9 * 60)],
  captures: [],
  chat: [],
  memory: [],
  settings: {
    ...DEFAULT_SETTINGS,
    mewName: 'Mochi',
    briefMin: 25,
    quietHours: { startMin: 20 * 60, endMin: 7 * 60 },
  },
})

/** when, in an import, the hook runs: while its transaction is under way,
    or after it has committed and before the store has read it */
const hook = vi.hoisted(() => ({
  at: null as 'during' | 'after' | null,
  run: null as (() => void) | null,
}))

/** The owner's week on this device, as the app reads it. */
async function ownersWeek() {
  const { MewDb } = await import('../../adapters/storage')
  const db = new MewDb()
  await db.kv.put({ key: 'settings', value: HERE })
  await db.blocks.bulkPut([block('own-1', 'Spec review', 10 * 60)])
  db.close()
}

/** A start: the app's modules, fresh, over the same database, with the
    import's hook in its storage. */
async function launch() {
  vi.resetModules()
  vi.doMock('../../adapters/storage', async (real) => {
    const mod = await real<typeof import('../../adapters/storage')>()
    return {
      ...mod,
      createDexieStorage: () => {
        const port = mod.createDexieStorage()
        return {
          ...port,
          importJson: async (...a: Parameters<typeof port.importJson>) => {
            const landing = port.importJson(...a)
            /* the import's transaction is asked for: a write made now
               queues behind it (one store, kv, in both) */
            if (hook.at === 'during') await Promise.resolve().then(() => hook.run?.())
            const out = await landing
            if (hook.at === 'after') hook.run?.()
            return out
          },
        }
      },
    }
  })
  const { useMew } = await import('../store')
  const { writesSettled } = await import('../pendingWrites')
  const at = Date.now()
  useMew.setState({ lastTickDay: dayKey(new Date(at)), nowMs: at, lastActivityMs: at })
  await useMew.getState().hydrate()
  return { useMew, writesSettled }
}

/** the settings row as storage holds it */
async function storedSettings(): Promise<Settings> {
  const { MewDb } = await import('../../adapters/storage')
  const db = new MewDb()
  const row = (await db.kv.get('settings'))?.value as Settings
  db.close()
  return row
}

beforeEach(async () => {
  hook.at = null
  hook.run = null
  await new Promise<void>((done) => {
    const req = indexedDB.deleteDatabase('mew')
    req.onsuccess = req.onerror = req.onblocked = () => done()
  })
  await ownersWeek()
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('task 171 (C): a settings write while a restore lands', () => {
  it('with nothing written meanwhile, the restored settings stand (the control)', async () => {
    const { useMew, writesSettled } = await launch()
    expect(await useMew.getState().importData(BACKUP)).toBe('restored')
    await writesSettled()
    expect(useMew.getState().settings.mewName).toBe('Mochi')
    expect((await storedSettings()).mewName).toBe('Mochi')
  })

  it.each(['after', 'during'] as const)(
    'a Settings change made %s the import: the restored settings stand, with the change on them',
    async (at) => {
      const { useMew, writesSettled } = await launch()
      hook.at = at
      hook.run = () => useMew.getState().updateSettings({ browserMirror: true })
      expect(await useMew.getState().importData(BACKUP)).toBe('restored')
      await writesSettled()

      const shown = useMew.getState().settings
      const kept = await storedSettings()
      for (const s of [shown, kept]) {
        expect(s.mewName, 'the backup’s name').toBe('Mochi')
        expect(s.briefMin).toBe(25)
        expect(s.quietHours).toEqual({ startMin: 20 * 60, endMin: 7 * 60 })
        expect(s.browserMirror, 'the change made during the landing').toBe(true)
      }
      /* and the next start reads the same */
      const next = await launch()
      expect(next.useMew.getState().settings.mewName).toBe('Mochi')
    }
  )
})
