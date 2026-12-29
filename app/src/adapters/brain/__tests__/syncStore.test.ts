/* The outbox's ledger on a REAL IndexedDB (fake-indexeddb), MEMORY S3.

   What the drain relies on, proven against Dexie rather than restated: a
   memory row and its dirty mark commit together or not at all; the
   connection asks for strict durability, so a commit is on disk before it
   resolves; a landing clears only the mark it rendered; the device id
   outlives the connection; and v4 opens a v3 profile with its data intact. */
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createDexieStorage, type StoragePort } from '../../storage'
import {
  OUTBOX_DB_OPTIONS,
  createDexieOutboxLedger,
  type DirtyRow,
  type MarksFor,
} from '../syncStore'
import type { MemoryEvent } from '../../../domain/types'

const ev = (id: string, match: string, ts = 1_000): MemoryEvent => ({
  id,
  ts,
  kind: 'learned_rule',
  dayKey: '2026-06-10',
  rule: { match, durationMin: 30 },
})
const mark = (slug: string, over: Partial<DirtyRow> = {}): DirtyRow => ({
  brainKey: 'sidecar',
  slug,
  ref: { rec: 'learned_rule', key: slug.slice(5) },
  markedAt: 1_000,
  dueAt: 3_000,
  attempts: 0,
  seq: `seq-${slug}`,
  ...over,
})
/* one mark per touched row, the way the outbox computes them */
const marksFor =
  (over: Partial<DirtyRow> = {}): MarksFor =>
  (touched) =>
    touched.map((e) => mark(`rule/${e.rule!.match}`, over))

let storage: StoragePort

beforeEach(async () => {
  storage = createDexieStorage()
  await storage.wipe()
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('the outbox ledger on IndexedDB', () => {
  it('a memory row and its dirty mark commit in one transaction', async () => {
    const outbox = createDexieOutboxLedger()
    await outbox.putMemory([ev('e1', 'gym')], marksFor())
    expect((await storage.load()).memory.map((e) => e.id)).toEqual(['e1'])
    expect(await outbox.dirty('sidecar')).toMatchObject([{ slug: 'rule/gym' }])

    /* a mark that cannot be written takes its memory row down with it */
    await expect(
      outbox.putMemory([ev('e2', 'swim')], marksFor({ slug: undefined as never }))
    ).rejects.toThrow()
    expect((await storage.load()).memory.map((e) => e.id)).toEqual(['e1'])
    expect((await outbox.dirty('sidecar')).map((r) => r.slug)).toEqual(['rule/gym'])

    /* and the same for a delete: the row stays when its mark fails */
    await expect(
      outbox.deleteMemory(['e1'], marksFor({ slug: undefined as never }))
    ).rejects.toThrow()
    expect((await storage.load()).memory.map((e) => e.id)).toEqual(['e1'])

    await outbox.deleteMemory(['e1'], marksFor({ seq: 'seq-delete' }))
    expect((await storage.load()).memory).toEqual([])
    expect(await outbox.dirty('sidecar')).toMatchObject([{ slug: 'rule/gym', seq: 'seq-delete' }])
  })

  it('the outbox asks IndexedDB for strict durability; the week’s other writes keep today’s', async () => {
    expect(OUTBOX_DB_OPTIONS).toEqual({ chromeTransactionDurability: 'strict' })
    const tx = vi.spyOn(IDBDatabase.prototype, 'transaction')
    const outbox = createDexieOutboxLedger()
    await outbox.putMemory([ev('e1', 'gym')], marksFor())
    /* every write the outbox makes (opening reads the schema, which writes nothing) */
    const writes = () => tx.mock.calls.filter((c) => c[1] === 'readwrite')
    expect(writes().map((c) => [[c[0]].flat().sort(), c[2]])).toEqual([
      [['brainDirty', 'kv', 'memory'], { durability: 'strict' }],
    ])

    /* a connection opened the same way the store opens its own */
    const week = createDexieStorage()
    tx.mockClear()
    await week.putMemory([ev('e2', 'swim')])
    expect(writes()).toHaveLength(1)
    for (const c of writes()) expect(c[2]?.durability).not.toBe('strict')
  })

  it('a landing clears only the mark it rendered, and a failed send waits', async () => {
    const outbox = createDexieOutboxLedger()
    await outbox.mark([mark('rule/gym', { seq: 'first' })])
    const [sent] = await outbox.dirty('sidecar')

    /* a newer change lands while the first is in flight */
    await outbox.putMemory([ev('e1', 'gym')], marksFor({ seq: 'second', markedAt: 2_000 }))
    await outbox.settle(sent, 'hash-first')
    expect(await outbox.base('sidecar')).toEqual([
      { brainKey: 'sidecar', slug: 'rule/gym', hash: 'hash-first' },
    ])
    const [left] = await outbox.dirty('sidecar')
    expect(left.seq).toBe('second')
    /* inside the first mark's window, so it rides along on the earlier due time */
    expect(left.dueAt).toBe(3_000)

    /* a stale retry changes nothing; the current one backs off */
    await outbox.retry(sent, 99_000)
    expect((await outbox.dirty('sidecar'))[0]).toMatchObject({ dueAt: 3_000, attempts: 0 })
    await outbox.retry(left, 9_000)
    expect((await outbox.dirty('sidecar'))[0]).toMatchObject({ dueAt: 9_000, attempts: 1 })

    await outbox.settle(left, 'hash-second')
    expect(await outbox.dirty('sidecar')).toEqual([])
    expect((await outbox.base('sidecar'))[0].hash).toBe('hash-second')
  })

  it('each brain keeps its own queue and its own record of what landed', async () => {
    const outbox = createDexieOutboxLedger()
    await outbox.mark([mark('rule/gym'), mark('rule/gym', { brainKey: 'endpoint:http://b.test' })])
    await outbox.settle(mark('rule/gym'), 'h1')
    expect(await outbox.dirty('sidecar')).toEqual([])
    expect(await outbox.dirty('endpoint:http://b.test')).toMatchObject([{ slug: 'rule/gym' }])
    expect(await outbox.base('endpoint:http://b.test')).toEqual([])
  })

  it('a delete keeps when each rule was let go, and a new row clears it', async () => {
    const outbox = createDexieOutboxLedger()
    await outbox.putMemory([ev('e1', 'gym'), ev('e2', 'swim')], marksFor({ markedAt: 1_000 }))
    expect(await outbox.retiredAt()).toEqual({})
    await outbox.deleteMemory(['e1'], marksFor({ markedAt: 5_000 }))
    expect(await outbox.retiredAt()).toEqual({ 'learned_rule:gym': 5_000 })
    /* it outlives the connection */
    expect(await createDexieOutboxLedger().retiredAt()).toEqual({ 'learned_rule:gym': 5_000 })
    await outbox.putMemory([ev('e3', 'gym')], marksFor({ markedAt: 9_000 }))
    expect(await outbox.retiredAt()).toEqual({})
  })

  it('the device id is minted once and outlives the connection', async () => {
    const id = await createDexieOutboxLedger().deviceId()
    expect(id).toMatch(/^d-[0-9a-f]{8}$/)
    expect(await createDexieOutboxLedger().deviceId()).toBe(id)
  })

  it('a restore forgets what landed on every brain, and the device id stays with the install', async () => {
    const outbox = createDexieOutboxLedger()
    const id = await outbox.deviceId()
    await outbox.putMemory([ev('e1', 'gym'), ev('e2', 'swim')], marksFor())
    await outbox.deleteMemory(['e2'], marksFor({ markedAt: 5_000 }))
    await outbox.settle(mark('rule/gym'), 'h-gym')
    const other = mark('rule/gym', { brainKey: 'endpoint:http://b.test' })
    await outbox.mark([other])
    await outbox.settle(other, 'h-other')

    /* the real backup and restore: the device id is not in the backup */
    const backup = await storage.exportJson()
    expect(backup).not.toContain(id)
    await storage.importJson(backup)
    await outbox.restored([mark('rule/gym', { seq: 'again' })])

    expect(await outbox.base('sidecar')).toEqual([])
    expect(await outbox.base('endpoint:http://b.test')).toEqual([])
    /* swim's stale retire mark is gone; only the restored copy's pages wait */
    expect(await outbox.dirty('sidecar')).toMatchObject([{ slug: 'rule/gym', seq: 'again' }])
    expect(await outbox.dirty('endpoint:http://b.test')).toEqual([])
    expect(await outbox.retiredAt()).toEqual({})
    expect(await createDexieOutboxLedger().deviceId()).toBe(id)
  })

  it('the outbox keeps working after the profile is wiped', async () => {
    const outbox = createDexieOutboxLedger()
    await outbox.mark([mark('rule/gym')])
    await storage.wipe()
    expect(await outbox.dirty('sidecar')).toEqual([])
    await outbox.putMemory([ev('e1', 'gym')], marksFor())
    expect((await storage.load()).memory.map((e) => e.id)).toEqual(['e1'])
  })
})

describe('schema v4', () => {
  it('opens a v3 profile with every row intact and the outbox tables empty', async () => {
    await storage.wipe()
    await new Dexie('mew').delete()
    const v3 = new Dexie('mew')
    v3.version(3).stores({
      blocks: 'id, dayKey, status',
      captures: 'id, status',
      chat: 'id, ts',
      memory: 'id, ts, kind, dayKey',
      kv: 'key',
      sync: 'id, calId, blockId',
      auditLog: 'id, version, timestamp, action',
    })
    await v3.table('memory').put(ev('old', 'gym'))
    v3.close()

    const now = createDexieStorage()
    expect((await now.load()).memory.map((e) => e.id)).toEqual(['old'])
    const outbox = createDexieOutboxLedger()
    expect(await outbox.dirty('sidecar')).toEqual([])
    expect(await outbox.base('sidecar')).toEqual([])
  })
})
