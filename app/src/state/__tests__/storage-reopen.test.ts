/* DATA-SAFETY M5 and M6, the reopen (task 79, round 2): this device's copy is
   asked to open again after an open fails.

   Dexie 4.4 keeps an open that failed: the open is complete, with no
   connection, and every later call rejects (DatabaseClosed) until open() is
   asked again. These run the real store over the real Dexie on
   fake-indexeddb, with the browser's open made to fail the way Chromium
   fails it, and a start is a fresh copy of the app's modules over the same
   database. */

import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Block, type Capture, type Settings } from '../../domain/types'
import { dayKey } from '../../domain/time'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fencePerTest,
  fenceStorage,
  notifyMock,
  suiteClockPerTest,
} from './storeHarness'
import { TEST_NOW } from './testClock'

vi.mock('../../adapters/desktop', () => desktopMock())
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
const capture = (id: string, title: string): Capture => ({
  id,
  title,
  createdAt: Date.now(),
  status: 'open',
})
const WEEK = [block('own-1', 'Spec review', 9 * 60), block('own-2', 'Team sync', 14 * 60)]
const settings: Settings = { ...DEFAULT_SETTINGS, mewName: 'Pixie' }
const CLEARED =
  "This device's copy of your week was cleared while MEW was open, so I saved everything on screen into it again: the week, captures, memory, settings and the chat on screen."

/** Every connection Dexie holds (a getter Dexie 4 keeps off its types). */
const connections = () => (Dexie as unknown as { connections: Dexie[] }).connections

/** The owner's week on this device, in the tables the app reads. */
async function ownersWeek() {
  const { MewDb } = await import('../../adapters/storage')
  const db = new MewDb()
  await db.kv.put({ key: 'settings', value: settings })
  await db.blocks.bulkPut(WEEK)
  await db.captures.put(capture('cap-1', 'call the plumber'))
  db.close()
}

/** A start: the app's modules, fresh, over the same database. */
async function launch() {
  vi.resetModules()
  fenceStorage()
  const { useMew } = await import('../store')
  const { writesSettled } = await import('../pendingWrites')
  const at = Date.now()
  useMew.setState({ lastTickDay: dayKey(new Date(at)), nowMs: at, lastActivityMs: at })
  await useMew.getState().hydrate()
  return { useMew, writesSettled }
}

/** While `fails()` holds, the browser's opens of the database fail with
    `name`, the way Chromium answers an open it cannot serve (UnknownError:
    the backing store; AbortError: a deletion still running). Counts the
    opens asked. */
function failOpens(name: string, fails: () => boolean) {
  const real = indexedDB.open.bind(indexedDB)
  const asked = { opens: 0, failed: 0 }
  vi.spyOn(indexedDB, 'open').mockImplementation((...args: Parameters<IDBFactory['open']>) => {
    asked.opens++
    if (!fails()) return real(...args)
    asked.failed++
    const req = { error: new DOMException('the open did not go through', name) } as unknown as {
      error: DOMException
      onerror?: (ev: unknown) => void
    }
    setTimeout(() => req.onerror?.({ target: req, preventDefault() {}, stopPropagation() {} }), 1)
    return req as unknown as IDBOpenDBRequest
  })
  return asked
}

/** DevTools' "Clear site data" (and eviction): the browser closes every
    connection to the database from its side and deletes it; an open asked
    while the deletion runs aborts. Resolves once the deletion is done and
    the first reopen has aborted. */
async function clearSiteData() {
  let deleting = true
  const asked = failOpens('AbortError', () => deleting)
  const idbs = connections()
    .filter((c) => c.name === 'mew' && c.isOpen())
    .map((c) => c.backendDB())
  for (const idb of idbs) idb.close()
  for (const idb of idbs) idb.onclose?.call(idb, new Event('close'))
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('mew')
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
  })
  await vi.waitFor(() => expect(asked.failed).toBeGreaterThan(0))
  deleting = false
  return asked
}

fencePerTest()
/* task 134: real timers and the real database, Date from the suite clock */
suiteClockPerTest()
beforeEach(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  for (const c of connections()) c.close()
  await Dexie.delete('mew')
  await ownersWeek()
})
afterEach(() => vi.restoreAllMocks())

describe('a failed open is asked again (task 79 round 2, R1)', () => {
  it('an open that fails four times, then works: the week opens on the tap, no reload', async () => {
    let left = 4
    const asked = failOpens('UnknownError', () => left-- > 0)
    const { useMew } = await launch()
    expect(asked.failed).toBe(4)
    expect(useMew.getState().openFailed).toBe(true)
    expect(useMew.getState().hydrated).toBe(false)
    /* "try again now": the browser is asked to open again, and it opens */
    await useMew.getState().hydrate()
    expect(asked.opens).toBeGreaterThan(4)
    expect(useMew.getState().openFailed).toBe(false)
    expect(useMew.getState().hydrated).toBe(true)
    expect(useMew.getState().blocks.map((b) => b.title)).toEqual(
      expect.arrayContaining(['Spec review', 'Team sync'])
    )
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(['call the plumber'])
    expect(useMew.getState().settings.mewName).toBe('Pixie')
  })

  it("a forced close whose first reopen aborts: the copy is put back and a new start shows the owner's week, not the sample", async () => {
    const first = await launch()
    expect(first.useMew.getState().captures.map((c) => c.title)).toEqual(['call the plumber'])
    const week = first.useMew
      .getState()
      .blocks.map((b) => b.id)
      .sort()
    /* the copy is cleared; the reopen asked at once aborts */
    const asked = await clearSiteData()
    /* a change while the copy is gone */
    first.useMew.getState().capture('book the cleaner')
    /* the reopen is asked again on the keeper's schedule; the copy is a new,
       empty one, so everything on screen goes back into it, with the line */
    await vi.waitFor(
      () => expect(first.useMew.getState().chat.map((m) => m.body)).toContain(CLEARED),
      { timeout: 4_000 }
    )
    expect(asked.opens).toBeGreaterThan(asked.failed)
    await first.writesSettled()
    /* a new start reads the owner's week from this device */
    const next = await launch()
    expect(next.useMew.getState().openFailed).toBe(false)
    expect(
      next.useMew
        .getState()
        .blocks.map((b) => b.id)
        .sort()
    ).toEqual(week)
    expect(
      next.useMew
        .getState()
        .captures.map((c) => c.title)
        .sort()
    ).toEqual(['book the cleaner', 'call the plumber'])
    expect(next.useMew.getState().settings.mewName).toBe('Pixie')
  })
})

describe('a cleared copy with nothing written meanwhile (task 79 round 2, R1)', () => {
  it('the reopen is asked again on its own, and the copy is put back', async () => {
    const first = await launch()
    const asked = await clearSiteData()
    /* no change while the copy is gone: nothing is held for the keeper, so
       the check after the close asks again by itself */
    await vi.waitFor(
      () => expect(first.useMew.getState().chat.map((m) => m.body)).toContain(CLEARED),
      { timeout: 4_000 }
    )
    expect(asked.opens).toBeGreaterThan(asked.failed)
    await first.writesSettled()
    const next = await launch()
    expect(next.useMew.getState().captures.map((c) => c.title)).toEqual(['call the plumber'])
    expect(next.useMew.getState().settings.mewName).toBe('Pixie')
  })
})
