/* DATA-SAFETY M5, M6 and m4 at the Dexie adapter, on fake-indexeddb:
   - the schema-version note is the trail's, never the load's: a store that
     refuses it is still read;
   - an export reads every table in one read transaction;
   - a copy deleted under a running app is told to the app, and the store is
     open again (Dexie 4 reopens a deleted database new and empty); a newer
     MEW upgrading it in another window is not a loss. */

import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Block, type Settings } from '../../domain/types'
import { createDexieStorage } from '../storage'
import type { BrainSyncStore } from '../brain/syncStore'
import type { StoragePort } from '../storage-port'

const block = (id: string): Block => ({
  id,
  title: 'Spec review',
  tag: 'work',
  dayKey: '2026-06-09',
  startMin: 540,
  endMin: 600,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
const settings: Settings = { ...DEFAULT_SETTINGS, mewName: 'Pixie' }

let store: StoragePort & BrainSyncStore

beforeEach(async () => {
  await Dexie.delete('mew')
  store = createDexieStorage()
  await store.wipe()
})
afterEach(() => vi.restoreAllMocks())

describe('a store that refuses the schema note is still read (M5)', () => {
  it('a failing schemaVersion put ends in a line, never an endless loading screen', async () => {
    await store.putBlocks([block('b1')])
    await store.putSettings(settings)
    /* the store refuses that one row, as a full disk refuses a write */
    const put = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      if ((args[0] as { key?: string } | undefined)?.key === 'schemaVersion')
        throw new DOMException('the disk is full', 'QuotaExceededError')
      return put.apply(this, args)
    })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    /* a fresh adapter, as at a start: its load notes the version first */
    const next = createDexieStorage()
    const loaded = await next.load()
    expect(loaded.blocks.map((b) => b.id)).toEqual(['b1'])
    expect(loaded.settings?.mewName).toBe('Pixie')
  })
})

describe('an export is one snapshot (m4)', () => {
  it('export reads in one read transaction', async () => {
    await store.putBlocks([block('b1')])
    await store.putSettings(settings)
    const spy = vi.spyOn(Dexie.prototype, 'transaction')
    const json = JSON.parse(await store.exportJson())
    expect(json.blocks.map((b: Block) => b.id)).toEqual(['b1'])
    expect(spy).toHaveBeenCalledTimes(1)
    const [mode, tables] = spy.mock.calls[0] as unknown as [string, { name: string }[]]
    expect(mode).toBe('r')
    expect(tables.map((t) => t.name).sort()).toEqual(
      ['blocks', 'captures', 'chat', 'chatDigests', 'kv', 'memory'].sort()
    )
  })
})

describe('a copy cleared under a running app (M6)', () => {
  it('IndexedDB deleted while running: the app is told, and the store takes writes again', async () => {
    await store.load()
    await store.putSettings(settings)
    await store.putBlocks([block('b1')])
    const lost = vi.fn()
    store.onLost!(lost)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await Dexie.delete('mew') // devtools, a site-data clear: the copy is gone
    await vi.waitFor(() => expect(lost).toHaveBeenCalledTimes(1))
    /* what the app puts back lands in the new copy */
    await store.putSettings(settings)
    await store.putBlocks([block('b1')])
    const loaded = await store.load()
    expect(loaded.blocks.map((b) => b.id)).toEqual(['b1'])
    expect(loaded.settings?.mewName).toBe('Pixie')
  })

  it("a wipe of MEW's own is not a loss", async () => {
    await store.load()
    await store.putSettings(settings)
    const lost = vi.fn()
    store.onLost!(lost)
    /* the check after a close waits on a timer; it runs here once the wipe
       has opened the new copy, the moment a slower disk would give it */
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      await store.wipe()
      vi.runAllTimers()
    } finally {
      vi.useRealTimers()
    }
    await new Promise((r) => setTimeout(r, 20))
    expect(lost).not.toHaveBeenCalled()
  })

  it('a newer MEW upgrading the copy in another window is not a loss', async () => {
    await store.load()
    await store.putSettings(settings)
    const lost = vi.fn()
    store.onLost!(lost)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    /* a newer build: every store this one has, and one more */
    const newer = new Dexie('mew')
    newer.version(5).stores({
      blocks: 'id, dayKey, status',
      captures: 'id, status',
      chat: 'id, ts',
      memory: 'id, ts, kind, dayKey',
      kv: 'key',
      sync: 'id, calId, blockId',
      auditLog: 'id, version, timestamp, action',
      chatDigests: 'dayKey',
      brainDirty: '[brainKey+slug], brainKey',
      brainBase: '[brainKey+slug], brainKey',
      later: 'id',
    })
    await newer.open()
    await new Promise((r) => setTimeout(r, 20))
    expect(lost).not.toHaveBeenCalled()
    newer.close()
  })
})
