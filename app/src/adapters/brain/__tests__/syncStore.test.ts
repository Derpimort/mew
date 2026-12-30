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

  it('each rule keeps when it last changed here, whichever brain is on, and a restore dates its rules by itself', async () => {
    const outbox = createDexieOutboxLedger()
    await outbox.putMemory([ev('e1', 'gym'), ev('e2', 'swim')], marksFor({ markedAt: 1_000 }))
    await outbox.deleteMemory(['e2'], marksFor({ markedAt: 5_000 }))
    /* an undo while another brain is on: the rule's rows come back, older */
    await outbox.putMemory(
      [ev('e2', 'swim')],
      marksFor({ markedAt: 7_000, brainKey: 'endpoint:http://b.test' })
    )
    expect(await outbox.changedAt()).toEqual({
      'learned_rule:gym': 1_000,
      'learned_rule:swim': 7_000,
    })
    /* a page sent again changes nothing here */
    await outbox.mark([mark('rule/gym', { markedAt: 9_000 })])
    expect(await createDexieOutboxLedger().changedAt()).toMatchObject({ 'learned_rule:gym': 1_000 })

    await outbox.restored([mark('rule/gym', { markedAt: 12_000, seq: 'again' })])
    expect(await outbox.changedAt()).toEqual({ 'learned_rule:gym': 12_000 })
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

describe('the reconcile on IndexedDB (MEMORY S4)', () => {
  const pref = (id: string, ts: number): MemoryEvent => ({
    id,
    ts,
    kind: 'preference',
    dayKey: '2026-06-10',
    pref: { kind: 'time-default', match: 'gym', value: 'starts 08:00', stated: '' },
  })
  const kept = (at: number) => ({
    ref: 'learned_rule:swim',
    slug: 'rule/swim',
    at,
    rows: [ev('e2', 'swim')],
  })

  it('an adoption lands its rows, retire times, what landed and its marks in one transaction', async () => {
    const outbox = createDexieOutboxLedger()
    await outbox.putMemory([ev('e1', 'gym'), ev('e2', 'swim')], marksFor())
    await outbox.deleteMemory(['e2'], marksFor({ markedAt: 5_000 }))
    for (const r of await outbox.dirty('sidecar')) await outbox.settle(r, `h-${r.slug}`)

    const adoption = {
      put: [pref('p1', 9_000)],
      del: ['e1'],
      retired: { 'learned_rule:swim': null, 'learned_rule:gym': 9_000 },
      base: [{ brainKey: 'sidecar', slug: 'pref/time-default-gym', hash: 'h-p1', ts: 9_000 }],
      marks: [mark('pref/time-default-gym', { seq: 'back' })],
      kept: [kept(8_000)],
    }
    /* a mark that cannot be written takes the whole adoption down with it */
    await expect(
      outbox.adopt({ ...adoption, marks: [mark('x', { slug: undefined as never })] })
    ).rejects.toThrow()
    expect((await storage.load()).memory.map((e) => e.id)).toEqual(['e1'])
    expect(await outbox.retiredAt()).toEqual({ 'learned_rule:swim': 5_000 })
    expect(await outbox.kept()).toEqual([])

    await outbox.adopt(adoption)
    expect((await storage.load()).memory.map((e) => e.id)).toEqual(['p1'])
    expect(await outbox.retiredAt()).toEqual({ 'learned_rule:gym': 9_000 })
    expect(await outbox.base('sidecar')).toContainEqual(adoption.base[0])
    expect(await outbox.dirty('sidecar')).toMatchObject([{ slug: 'pref/time-default-gym' }])
    expect(await outbox.kept()).toEqual([kept(8_000)])
  })

  it('a rule a delete retired is kept once, its newest copy', async () => {
    const outbox = createDexieOutboxLedger()
    const empty = { put: [], del: [], retired: {}, base: [], marks: [] }
    await outbox.adopt({ ...empty, kept: [kept(8_000)] })
    await outbox.adopt({ ...empty, kept: [kept(9_000)] })
    expect(await outbox.kept()).toEqual([kept(9_000)])
    expect(await createDexieOutboxLedger().kept()).toEqual([kept(9_000)])
  })

  it('a landing records its time and a delete in the brain', async () => {
    const outbox = createDexieOutboxLedger()
    await outbox.settle(mark('rule/gym'), 'h1', { ts: 7_000, deleted: '2026-06-10T09:40:00.000Z' })
    expect(await outbox.base('sidecar')).toEqual([
      {
        brainKey: 'sidecar',
        slug: 'rule/gym',
        hash: 'h1',
        ts: 7_000,
        deleted: '2026-06-10T09:40:00.000Z',
      },
    ])
  })

  it('a reset brain forgets what landed on it alone, and marks every page again', async () => {
    const outbox = createDexieOutboxLedger()
    const other = mark('rule/gym', { brainKey: 'endpoint:http://b.test' })
    await outbox.settle(mark('rule/gym'), 'h-gym')
    await outbox.settle(other, 'h-other')

    await outbox.reseed('sidecar', [mark('rule/gym', { seq: 'again' })])
    expect(await outbox.base('sidecar')).toEqual([])
    expect(await outbox.base('endpoint:http://b.test')).toMatchObject([{ hash: 'h-other' }])
    expect(await outbox.dirty('sidecar')).toMatchObject([{ slug: 'rule/gym', seq: 'again' }])
  })

  it('each brain keeps its own sync state, and a restore starts every feed over', async () => {
    const outbox = createDexieOutboxLedger()
    expect(await outbox.syncState('sidecar')).toEqual({
      cursor: null,
      brainId: null,
      readOnly: false,
    })
    const a = { cursor: '2026-06-10T09:40:00.000Z', brainId: 'brain-a', readOnly: false }
    const b = { cursor: '2026-06-10T09:41:00.000Z', brainId: 'brain-b', readOnly: true }
    await outbox.setSyncState('sidecar', a)
    await outbox.setSyncState('endpoint:http://b.test', b)
    expect(await createDexieOutboxLedger().syncState('sidecar')).toEqual(a)

    await outbox.restored([])
    /* which brain it is, and whether it is newer, stay; the feed starts over */
    expect(await outbox.syncState('sidecar')).toEqual({ ...a, cursor: null })
    expect(await outbox.syncState('endpoint:http://b.test')).toEqual({ ...b, cursor: null })
  })
})

describe('the put-back on IndexedDB (MEMORY S6b)', () => {
  it("a restore records which brain it marked, the pages it brought and the backup's day events; the backup carries none of it", async () => {
    const outbox = createDexieOutboxLedger()
    expect(await outbox.brought()).toEqual({ brainKey: null, refs: [] })
    const backup = await storage.exportJson()
    await storage.importJson(backup)
    await outbox.restored(
      [
        mark('rule/gym', { brainKey: 'endpoint:http://b.test' }),
        mark('rule/piano', { brainKey: 'endpoint:http://b.test' }),
      ],
      [],
      ['e-old']
    )
    expect(await createDexieOutboxLedger().brought()).toEqual({
      brainKey: 'endpoint:http://b.test',
      refs: ['learned_rule:gym', 'learned_rule:piano'],
      events: ['e-old'],
    })
    expect(await storage.exportJson()).not.toContain('brainRestoreBrought')
  })

  it("a later restore keeps what the earlier one brought for that one's way back, and adds its own (task 197); the backup carries none of it", async () => {
    const outbox = createDexieOutboxLedger()
    const B = { brainKey: 'endpoint:http://b.test' }
    await outbox.restored([mark('rule/piano', B)], [], ['e-old'])
    /* a second restore while the first one's way back ('first') is offered */
    await outbox.keepBrought('first')
    await outbox.restored([mark('rule/chess', B)], [], [])
    expect(await outbox.brought()).toEqual({
      brainKey: B.brainKey,
      refs: ['learned_rule:chess'],
      events: [],
    })
    expect(await createDexieOutboxLedger().brought('first')).toEqual({
      brainKey: B.brainKey,
      refs: ['learned_rule:piano', 'learned_rule:chess'],
      events: ['e-old'],
    })
    /* the newer way back lets go of the last restore's pages alone */
    expect(await outbox.brought('second')).toEqual(await outbox.brought())

    /* a third: the first way back is still the one kept; the second's add */
    await outbox.keepBrought('first')
    await outbox.restored([mark('rule/tennis', B)], [], [])
    expect((await outbox.brought('first')).refs.sort()).toEqual([
      'learned_rule:chess',
      'learned_rule:piano',
      'learned_rule:tennis',
    ])
    /* the last restore marked another brain: what was kept names pages on
       the brain before it, so the last restore's pages alone */
    await outbox.restored([mark('rule/golf', { brainKey: 'sidecar' })], [], [])
    expect(await outbox.brought('first')).toEqual(await outbox.brought())
    expect(await storage.exportJson()).not.toContain('brainRestoreBrought')
  })

  it('a put-back under way outlives the snapshot’s import and finishes in one transaction', async () => {
    const outbox = createDexieOutboxLedger()
    await outbox.putMemory([ev('e1', 'gym'), ev('e2', 'swim')], marksFor({ markedAt: 1_000 }))
    await outbox.deleteMemory(['e2'], marksFor({ markedAt: 5_000 }))
    for (const r of await outbox.dirty('sidecar')) await outbox.settle(r, `h-${r.slug}`)
    await outbox.mark([mark('rule/piano', { seq: 'never-sent' })])

    const plan = {
      id: 'r1',
      stage: 'planned' as const,
      marks: [mark('rule/gym', { seq: 'back-gym' }), mark('rule/swim', { seq: 'back-swim' })],
      unmark: [{ brainKey: 'sidecar', slug: 'rule/piano' }],
      unbase: [{ brainKey: 'sidecar', slug: 'rule/swim' }],
      retired: { 'learned_rule:cafe': 2_000 },
      changed: { 'learned_rule:gym': 1_000, 'learned_rule:cafe': 2_000 },
      removed: [
        { id: 'e-old', day: '2026-06-03', by: 'd-here', revision: 1, state: 'removed' as const },
      ],
      dropped: { brainKey: 'sidecar', by: 'd-here', ids: ['e-theirs'] },
    }
    await outbox.setPutBack(plan)
    /* the snapshot's import replaces the data; the put-back stays */
    await storage.importJson(await storage.exportJson())
    expect(await createDexieOutboxLedger().putBack()).toEqual(plan)
    await outbox.setPutBack({ ...plan, stage: 'imported' })

    /* a mark that cannot be written leaves everything as it was */
    await expect(
      outbox.applyPutBack({ ...plan, marks: [mark('x', { slug: undefined as never })] })
    ).rejects.toThrow()
    expect(await outbox.putBack()).toMatchObject({ id: 'r1', stage: 'imported' })
    expect((await outbox.dirty('sidecar')).map((r) => r.slug)).toEqual(['rule/piano'])
    expect((await outbox.base('sidecar')).map((r) => r.slug).sort()).toEqual([
      'rule/gym',
      'rule/swim',
    ])
    expect(await outbox.retiredAt()).toEqual({ 'learned_rule:swim': 5_000 })
    expect(await outbox.eventMarks()).toEqual([])
    expect(await outbox.dropped()).toBeNull()

    await outbox.applyPutBack(plan)
    expect(await outbox.putBack()).toBeNull()
    expect((await outbox.dirty('sidecar')).map((r) => `${r.slug} ${r.seq}`).sort()).toEqual([
      'rule/gym back-gym',
      'rule/swim back-swim',
    ])
    expect((await outbox.base('sidecar')).map((r) => r.slug)).toEqual(['rule/gym'])
    expect(await createDexieOutboxLedger().retiredAt()).toEqual(plan.retired)
    expect(await outbox.changedAt()).toEqual(plan.changed)
    expect(await createDexieOutboxLedger().eventMarks()).toEqual(plan.removed)
    /* what it dropped without a mark is kept, until the next put-back says */
    expect(await createDexieOutboxLedger().dropped()).toEqual(plan.dropped)
    await outbox.setPutBack({ ...plan, id: 'r2', dropped: undefined })
    await outbox.applyPutBack({ ...plan, id: 'r2', dropped: undefined })
    expect(await outbox.dropped()).toBeNull()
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
