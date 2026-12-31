/* Task 275: a store left running by an earlier test puts nothing back into
   the next test's database. A file that starts the app's modules fresh over
   the real Dexie and deletes 'mew' before each test leaves each start's store
   running; the next delete closes its copy, and its port reads that as a copy
   cleared under a running app (DATA-SAFETY M6), so the store put its whole
   screen back into the next test's database. storeHarness's fence lets a
   store put back only in the test that started it. These rows run the real
   store over the real Dexie on fake-indexeddb, in order: the first test's
   store is the one left running. Fixtures are neutral. */

import 'fake-indexeddb/auto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Block } from '../../domain/types'
import { dayKey } from '../../domain/time'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fencePerTest,
  fenceStorage,
  notifyMock,
} from './storeHarness'

vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

const block = (id: string, title: string): Block => ({
  id,
  title,
  tag: 'work',
  dayKey: dayKey(new Date()),
  startMin: 10 * 60,
  endMin: 11 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})

/** The owner's week on this device, as the app reads it. */
async function device(title: string) {
  const { MewDb } = await import('../../adapters/storage')
  const db = new MewDb()
  await db.kv.put({ key: 'settings', value: { ...DEFAULT_SETTINGS, sustenance: 'off' } })
  await db.blocks.put(block('own-1', title))
  db.close()
}

/** What this test's database holds: its settings row and its blocks. */
async function onDisk() {
  const { MewDb } = await import('../../adapters/storage')
  const db = new MewDb()
  const out = {
    settings: (await db.kv.get('settings')) ?? null,
    blocks: (await db.blocks.toArray()).map((b) => b.title).sort(),
  }
  db.close()
  return out
}

/** A start: the app's modules, fresh, over the same database. */
async function start() {
  vi.resetModules()
  fenceStorage()
  const { useMew } = await import('../store')
  const { writesLanded } = await import('../pendingWrites')
  const at = Date.now()
  useMew.setState({ lastTickDay: dayKey(new Date(at)), nowMs: at, lastActivityMs: at })
  await useMew.getState().hydrate()
  return { useMew, writesLanded }
}
type Started = Awaited<ReturnType<typeof start>>

/** devtools' delete of the database: Dexie closes each open copy of it */
const deleteMew = () =>
  new Promise<void>((done) => {
    const req = indexedDB.deleteDatabase('mew')
    req.onsuccess = req.onerror = req.onblocked = () => done()
  })

/** the ports' word that a copy came back empty after a close */
const cleared = () =>
  vi
    .mocked(console.warn)
    .mock.calls.filter((c) => String(c[0]).includes('this copy was cleared while MEW ran')).length

/** the first test's store, left running */
let left: Started | null = null

fencePerTest()
beforeEach(async () => {
  vi.spyOn(console, 'warn')
  await deleteMew()
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('task 275: a store from an earlier test puts nothing back', { timeout: 20_000 }, () => {
  it('a start over a profile, left running when its test ends', async () => {
    await device('Spec review')
    left = await start()
    expect(left.useMew.getState().blocks.map((b) => b.title)).toContain('Spec review')
  })

  it("the next test: the delete closes that store's copy, and this test's database stays empty", async () => {
    expect(left, 'the premise: the first test ran and left its store').not.toBeNull()
    /* the premise: the port saw its copy closed and come back empty */
    await vi.waitFor(() => expect(cleared()).toBeGreaterThan(0), { timeout: 5_000 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    await left!.writesLanded()
    expect(await onDisk(), "this test's database").toEqual({ settings: null, blocks: [] })
  })

  it('a clear inside a test still puts that test’s screen back (M6): the fence is per test', async () => {
    await device('Quarterly notes')
    const app = await start()
    expect(app.useMew.getState().blocks.map((b) => b.title)).toContain('Quarterly notes')
    await deleteMew()
    await vi.waitFor(async () => expect((await onDisk()).blocks).toContain('Quarterly notes'), {
      timeout: 5_000,
    })
    expect((await onDisk()).settings, 'the settings row is back').not.toBeNull()
  })
})

/* ── every file that deletes 'mew' between tests and starts the store ── */

const APP = path.resolve(__dirname, '../../..')

function testFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return name === 'node_modules' ? [] : testFiles(full)
    return /\.test\.tsx?$/.test(name) && full !== __filename ? [full] : []
  })
}

/** The source with its comments blanked. */
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/\/\/.*$/gm, '')

const DELETES = /deleteDatabase\(\s*'mew'\s*\)|Dexie\.delete\(\s*'mew'\s*\)/
/** the store's start, in the file or through the rehearsal's engine */
const STARTS = /import\(\s*'\.\.\/store'\s*\)|from\s+'[^']*\/brainRehearsal'/
const REHEARSAL = path.join(APP, 'src/state/__tests__/brainRehearsal.ts')

/** The files that delete 'mew' before a test and start the app's store. */
function startersThatDelete(): string[] {
  return [path.join(APP, 'src'), path.join(APP, 'scripts/__tests__')]
    .flatMap(testFiles)
    .filter((file) => {
      const text = code(readFileSync(file, 'utf8'))
      return DELETES.test(text) && STARTS.test(text)
    })
    .map((file) => path.relative(APP, file))
    .sort()
}

describe('task 275: each file that deletes the database between starts carries the fence', () => {
  it('the scan finds the files known to delete it (the guard below is not empty)', () => {
    expect(startersThatDelete()).toEqual(
      expect.arrayContaining([
        'scripts/__tests__/rehearse-brain-move-engine.test.ts',
        'src/state/__tests__/close-journal-import.test.ts',
        'src/state/__tests__/keys-held-194-export.test.ts',
        'src/state/__tests__/landing-settings.test.ts',
        'src/state/__tests__/perf-start-123.test.ts',
        'src/state/__tests__/restore-device-switches.test.ts',
        'src/state/__tests__/sample-week-restore.test.ts',
        'src/state/__tests__/storage-reopen.test.ts',
        'src/state/__tests__/two-tabs.test.ts',
      ])
    )
  })

  it('each numbers its tests before its first beforeEach, and fences the storage its store gets', () => {
    const rehearsal = code(readFileSync(REHEARSAL, 'utf8'))
    const unfenced = startersThatDelete().flatMap((file) => {
      const text = code(readFileSync(path.join(APP, file), 'utf8'))
      const numbered = text.indexOf('fencePerTest()')
      const first = text.indexOf('beforeEach(')
      const misses: string[] = []
      if (numbered < 0 || (first >= 0 && numbered > first)) misses.push('fencePerTest()')
      const port = /from\s+'[^']*\/brainRehearsal'/.test(text) ? rehearsal : text
      if (!/\bfenceStorage\(\)|\bfenceLost\(/.test(port)) misses.push('fenceStorage or fenceLost')
      return misses.length ? [`${file}: ${misses.join(', ')}`] : []
    })
    expect(unfenced).toEqual([])
  })
})
