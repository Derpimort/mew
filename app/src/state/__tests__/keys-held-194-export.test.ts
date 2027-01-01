/* Task 194 (SEC, the keys law): the export. A line that carries a key is held
   before any write, so a backup made after it holds none of it. The real
   store over the real Dexie on fake-indexeddb, and the export is the real
   exportJson (which this task leaves as it is). The key is built at run time
   from parts, so no literal key shape sits in the repo for a secret scanner
   to stop a push. The other rows are keys-held-194.test.ts. */

import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../domain/types'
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

vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

const KEY = ['sk', 'ant', 'api03', 'Q7xr2Lm9'.repeat(6)].join('-')

async function start() {
  const { MewDb } = await import('../../adapters/storage')
  const db = new MewDb()
  await db.kv.put({ key: 'settings', value: { ...DEFAULT_SETTINGS, sustenance: 'off' } })
  db.close()
  vi.resetModules()
  fenceStorage()
  const { useMew } = await import('../store')
  const { writesSettled } = await import('../pendingWrites')
  const at = Date.now()
  useMew.setState({ lastTickDay: dayKey(new Date(at)), nowMs: at, lastActivityMs: at })
  await useMew.getState().hydrate()
  return { useMew, writesSettled }
}

fencePerTest()
/* task 134: real timers and the real database, Date from the suite clock */
suiteClockPerTest()
beforeEach(async () => {
  await new Promise<void>((done) => {
    const req = indexedDB.deleteDatabase('mew')
    req.onsuccess = req.onerror = req.onblocked = () => done()
  })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 194: a held key reaches no backup', { timeout: 20_000 }, () => {
  it('the export made after a key line holds none of it, and holds the lines around it', async () => {
    const { useMew, writesSettled } = await start()
    await useMew.getState().speak('paperwork at 3pm')
    await useMew.getState().speak(`my key is ${KEY} for later`)
    await writesSettled()
    const { createDexieStorage } = await import('../../adapters/storage')
    const json = await createDexieStorage().exportJson()
    expect(json).not.toContain(KEY)
    /* the export is a real one: the line before it is there */
    expect(json).toContain('paperwork at 3pm')
  })
})
