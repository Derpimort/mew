import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../../domain/types'
import { createDexieStorage, SCHEMA_VERSION } from '../storage'
import { LEGACY_DIGESTS_MARKER, type BrainSyncStore, type ChatDigest } from '../brain/syncStore'
import type { StoragePort } from '../storage-port'

let store: StoragePort & BrainSyncStore

const DIGESTS: ChatDigest[] = [
  { dayKey: '2026-05-01', lines: ['you: plan the review', 'mew: Done — review held.'], ts: 10 },
  { dayKey: '2026-05-02', lines: ['you: capture a follow-up'], ts: 20 },
]

beforeEach(async () => {
  store = createDexieStorage()
  await store.wipe()
})

describe('chat digest backup and restore', () => {
  it('exportJson carries every digest', async () => {
    for (const digest of [...DIGESTS].reverse()) await store.putChatDigest(digest)
    const backup = JSON.parse(await store.exportJson()) as { chatDigests?: ChatDigest[] }
    expect(backup.chatDigests).toEqual(DIGESTS)
  })

  it('importJson restores digests', async () => {
    for (const digest of DIGESTS) await store.putChatDigest(digest)
    const backup = await store.exportJson()
    await store.wipe()

    await store.importJson(backup)

    expect(await store.loadChatDigests()).toEqual(DIGESTS)
    expect(await store.loadChatDigest('2026-05-01')).toEqual(DIGESTS[0])
    expect(await store.loadChatDigest('2026-05-03')).toBeNull()
  })

  it('a backup from before v4 keeps every digest on this device, brain or none', async () => {
    for (const digest of DIGESTS) await store.putChatDigest(digest)
    const backup = JSON.parse(await store.exportJson()) as Record<string, unknown>
    delete backup.chatDigests

    await store.importJson(JSON.stringify(backup))

    expect(await store.loadChatDigests()).toEqual(DIGESTS)
  })

  it('a v4 backup restores exactly, an empty digest list included', async () => {
    for (const digest of DIGESTS) await store.putChatDigest(digest)
    const backup = JSON.parse(await store.exportJson()) as Record<string, unknown>

    await store.importJson(JSON.stringify({ ...backup, chatDigests: [] }))

    expect(await store.loadChatDigests()).toEqual([])
  })

  it('a restore clears the legacy import mark for every brain and keeps the rest of kv', async () => {
    await store.putSyncValue(`${LEGACY_DIGESTS_MARKER}sidecar`, true)
    await store.putSyncValue(`${LEGACY_DIGESTS_MARKER}endpoint:http://b.test`, true)
    await store.putSyncValue('fixture-kept', 1)

    await store.importJson(await store.exportJson())

    expect(await store.getSyncValue(`${LEGACY_DIGESTS_MARKER}sidecar`)).toBeUndefined()
    expect(
      await store.getSyncValue(`${LEGACY_DIGESTS_MARKER}endpoint:http://b.test`)
    ).toBeUndefined()
    expect(await store.getSyncValue('fixture-kept')).toBe(1)
  })

  it('secrets stay stripped', async () => {
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      anthropicKey: 'anthropic-fixture-secret',
      openaiKey: 'openai-fixture-secret',
      brainToken: 'brain-fixture-secret',
    }
    await store.putSettings(settings)
    await store.putChatDigest(DIGESTS[0])

    const json = await store.exportJson()
    const backup = JSON.parse(json) as { settings: Settings; chatDigests: ChatDigest[] }

    expect(backup.settings.anthropicKey).toBe('')
    expect(backup.settings.openaiKey).toBe('')
    expect(backup.settings.brainToken).toBe('')
    expect(json).not.toContain('fixture-secret')
    expect(backup.chatDigests).toEqual([DIGESTS[0]])
  })

  it('an existing v3 database opens and keeps every row', async () => {
    await Dexie.delete('mew')
    const legacy = new Dexie('mew')
    legacy.version(3).stores({
      blocks: 'id, dayKey, status',
      captures: 'id, status',
      chat: 'id, ts',
      memory: 'id, ts, kind, dayKey',
      kv: 'key',
      sync: 'id, calId, blockId',
      auditLog: 'id, version, timestamp, action',
    })
    await legacy.table('blocks').put({
      id: 'b1',
      title: 'Review',
      tag: 'work',
      dayKey: '2026-06-09',
      startMin: 540,
      endMin: 600,
      protected: true,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
    })
    await legacy
      .table('captures')
      .put({ id: 'c1', title: 'Follow-up', createdAt: 1, status: 'open' })
    await legacy.table('chat').put({ id: 'm1', role: 'user', body: 'hello', ts: 1 })
    await legacy.table('memory').put({ id: 'e1', ts: 1, kind: 'completed', dayKey: '2026-06-09' })
    await legacy.table('kv').put({ key: 'settings', value: DEFAULT_SETTINGS })
    await legacy.table('kv').put({ key: 'schemaVersion', value: 3 })
    await legacy
      .table('sync')
      .put({ id: 's1', blockId: 'b1', calId: 'cal1', eventId: 'ev1', hash: 'h1' })
    await legacy
      .table('auditLog')
      .put({ id: 'a1', version: 3, timestamp: 1, action: 'migrate', details: 'v3 fixture' })
    legacy.close()

    store = createDexieStorage()
    const loaded = await store.load()

    expect(SCHEMA_VERSION).toBe(4)
    expect(loaded.blocks.map((row) => row.id)).toEqual(['b1'])
    expect(loaded.captures.map((row) => row.id)).toEqual(['c1'])
    expect(loaded.chat.map((row) => row.id)).toEqual(['m1'])
    expect(loaded.memory.map((row) => row.id)).toEqual(['e1'])
    expect(loaded.settings).toEqual(DEFAULT_SETTINGS)
    expect((await store.loadSyncMap()).map((row) => row.id)).toEqual(['s1'])
    expect((await store.getAuditLog()).some((row) => row.id === 'a1')).toBe(true)

    const backup = JSON.parse(await store.exportJson()) as {
      blocks: unknown[]
      captures: unknown[]
      chat: unknown[]
      memory: unknown[]
      chatDigests: unknown[]
    }
    expect(backup.blocks).toHaveLength(1)
    expect(backup.captures).toHaveLength(1)
    expect(backup.chat).toHaveLength(1)
    expect(backup.memory).toHaveLength(1)
    expect(backup.chatDigests).toEqual([])
  })
})
