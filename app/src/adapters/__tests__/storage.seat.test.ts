/* The writer seat in storage (task 77): each write checks, inside its own
   transaction, that this tab still holds the seat, on every connection to
   the database (the store's and the brain outbox's ledger). Two tabs are two
   module instances over one fake IndexedDB; a plain Dexie connection is the
   database itself, with no seat. */

import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block } from '../../domain/types'
import type { DirtyRow } from '../brain/syncStore'

type Storage = typeof import('../storage')
type Ledger = typeof import('../brain/syncStore')

/** a tab: its own module instance of storage and of the ledger */
async function tab(): Promise<{ s: Storage; ledger: Ledger }> {
  vi.resetModules()
  const s = await import('../storage')
  const ledger = await import('../brain/syncStore')
  return { s, ledger }
}
const block = (id: string, over: Partial<Block> = {}): Block => ({
  id,
  title: id,
  tag: 'work',
  dayKey: '2026-06-10',
  startMin: 600,
  endMin: 660,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})
/** the database as it is, read past any seat */
async function raw() {
  const db = new Dexie('mew')
  await db.open()
  return db
}
const storedIds = async () => {
  const db = await raw()
  const ids = (await db.table('blocks').toArray()).map((b: Block) => b.id).sort()
  db.close()
  return ids
}

beforeEach(async () => {
  await Dexie.delete('mew')
})

describe('the writer seat in storage', () => {
  it('before a claim, writes pass as before', async () => {
    const a = await tab()
    await a.s.createDexieStorage().putBlocks([block('gym')])
    expect(await storedIds()).toEqual(['gym'])
  })

  it('a tab whose seat moved writes nothing, and is told why', async () => {
    const a = await tab()
    const b = await tab()
    const aStore = a.s.createDexieStorage()
    const bStore = b.s.createDexieStorage()
    expect(await a.s.createSeatStore().claim('any', 'A')).toEqual({ n: 1, tab: 'A' })
    await aStore.putBlocks([block('gym')])
    /* B takes the seat ("use MEW here"); A has not heard yet */
    expect(await b.s.createSeatStore().claim('any', 'B')).toEqual({ n: 2, tab: 'B' })
    const refused = await aStore.putBlocks([block('report')]).catch((err: unknown) => err)
    expect(a.s.isSeatMoved(refused)).toBe(true)
    await expect(aStore.deleteBlocks(['gym'])).rejects.toThrow(/held by another tab/)
    await expect(aStore.putSettings({} as never)).rejects.toThrow(/held by another tab/)
    await bStore.putBlocks([block('review')])
    expect(await storedIds()).toEqual(['gym', 'review'])
  })

  it('of two claims against the same seat, exactly one wins', async () => {
    const a = await tab()
    const b = await tab()
    const c = await tab()
    const was = await a.s.createSeatStore().claim('any', 'A')
    /* A says goodbye; B and C both heard it, and both claim from A's seat */
    const [fromB, fromC] = await Promise.all([
      b.s.createSeatStore().claim(was, 'B'),
      c.s.createSeatStore().claim(was, 'C'),
    ])
    expect([fromB, fromC].filter(Boolean)).toHaveLength(1)
    const winner = fromB ? b : c
    const loser = fromB ? c : b
    await winner.s.createDexieStorage().putBlocks([block('gym')])
    /* the loser holds no seat: its claim failed, so it writes nothing */
    loser.s.createSeatStore().drop()
    await expect(loser.s.createDexieStorage().putBlocks([block('x')])).rejects.toThrow()
    expect(await storedIds()).toEqual(['gym'])
  })

  it("a tab that follows writes nothing, and its read heals nothing: a corrupt row stays for the writer's", async () => {
    const a = await tab()
    const b = await tab()
    await a.s.createSeatStore().claim('any', 'A')
    const db = await raw()
    await db.table('blocks').bulkPut([block('gym'), { id: 'broken', title: 'no day' }])
    db.close()
    b.s.createSeatStore().drop()
    const bStore = b.s.createDexieStorage()
    const read = await bStore.load()
    /* B shows the rows it can read, and keeps nothing aside */
    expect(read.blocks.map((x) => x.id)).toEqual(['gym'])
    expect(read.setAside).toBeUndefined()
    expect(await storedIds()).toEqual(['broken', 'gym'])
    await expect(bStore.putChat([{ id: 'm', role: 'user', body: 'hi', ts: 1 }])).rejects.toThrow()
    /* the writer's load keeps the bad row aside */
    const healed = await a.s.createDexieStorage().load()
    expect(healed.blocks.map((x) => x.id)).toEqual(['gym'])
    expect(healed.setAside).toBe(1)
    expect(await storedIds()).toEqual(['gym'])
  })

  it('a seat held from before the row was cleared never matches the next claim', async () => {
    const a = await tab()
    const b = await tab()
    expect(await a.s.createSeatStore().claim('any', 'A')).toEqual({ n: 1, tab: 'A' })
    /* the copy loses its seat row (a cleared copy) and B claims anew: n=1 again */
    const db = await raw()
    await db.table('kv').delete('writerSeat')
    db.close()
    expect(await b.s.createSeatStore().claim(null, 'B')).toEqual({ n: 1, tab: 'B' })
    await expect(a.s.createDexieStorage().putBlocks([block('stale')])).rejects.toThrow()
    expect(await storedIds()).toEqual([])
  })

  it('a copy cleared under the writer (#291 M6) is still its own: holds() says so, and its next write puts the seat back and lands', async () => {
    const a = await tab()
    const b = await tab()
    const aSeat = a.s.createSeatStore()
    const won = await aSeat.claim('any', 'A')
    /* the copy comes back with no rows at all, the seat's included */
    const db = await raw()
    await db.table('kv').clear()
    db.close()
    expect(await aSeat.holds()).toBe(true)
    await a.s.createDexieStorage().putBlocks([block('gym')])
    expect(await storedIds()).toEqual(['gym'])
    expect(await aSeat.read()).toEqual(won)
    /* a tab that claims against an empty seat now finds A's */
    expect(await b.s.createSeatStore().claim(null, 'B')).toBeNull()
    /* another tab's seat is never this tab's, cleared or not */
    expect(await b.s.createSeatStore().claim('any', 'B')).toEqual({ n: 2, tab: 'B' })
    expect(await aSeat.holds()).toBe(false)
    await expect(a.s.createDexieStorage().putBlocks([block('stale')])).rejects.toThrow()
  })

  it("the brain outbox's ledger, on its own connection, is held to the seat", async () => {
    const a = await tab()
    const b = await tab()
    await a.s.createSeatStore().claim('any', 'A')
    const ledger = a.ledger.createDexieOutboxLedger()
    const row: DirtyRow = {
      brainKey: 'sidecar',
      slug: 'pref/time-default-gym',
      ref: { rec: 'preference', key: 'time-default:gym' },
      seq: 'm1',
      markedAt: 1,
      dueAt: 1,
      attempts: 0,
    }
    await ledger.mark([row])
    await b.s.createSeatStore().claim('any', 'B')
    /* a mark, a settle and a retry from the tab that lost the seat */
    await expect(ledger.mark([{ ...row, slug: 'pref/time-default-swim' }])).rejects.toThrow()
    await expect(ledger.settle(row, 'h1')).rejects.toThrow()
    await expect(ledger.retry(row, 99)).rejects.toThrow()
    const db = await raw()
    expect((await db.table('brainDirty').toArray()).map((r) => r.slug)).toEqual([row.slug])
    expect(await db.table('brainBase').toArray()).toEqual([])
    db.close()
  })

  /* H7, a fact the PR body relies on: the version change does not keep an
     older build out. Dexie 4 (2026.9.0 ships it too) lets go of its
     connection when this build upgrades the database, then opens again at
     the installed version on its next write (a VersionError retried with no
     version), and would add back any part of its schema it found missing.
     So no schema step locks out a tab of the released build: it writes,
     unchecked, until it reloads. The desktop app runs one build at a time
     (an update exits the app); mixed builds are a web case. */
  it('a tab of the released build (database v3) writes on after this build upgrades the database', async () => {
    const old = new Dexie('mew')
    old.version(1).stores({
      blocks: 'id, dayKey, status',
      captures: 'id, status',
      chat: 'id, ts',
      memory: 'id, ts, kind, dayKey',
      kv: 'key',
    })
    old.version(2).stores({ sync: 'id, calId, blockId' })
    old.version(3).stores({ auditLog: 'id, version, timestamp, action' })
    await old.table('blocks').put(block('gym'))
    const a = await tab()
    await a.s.createSeatStore().claim('any', 'A')
    /* this build's upgrade to v4 closed the old page's connection */
    expect(old.isOpen()).toBe(false)
    /* and its next write opens it again, at v4, with no seat check */
    await old.table('blocks').put(block('stale'))
    expect(old.isOpen()).toBe(true)
    expect(await storedIds()).toEqual(['gym', 'stale'])
    old.close()
  })

  it('a write refused in a transaction of several leaves all of them out', async () => {
    const a = await tab()
    const b = await tab()
    await a.s.createSeatStore().claim('any', 'A')
    const aStore = a.s.createDexieStorage()
    await aStore.putBlocks([block('gym')])
    await b.s.createSeatStore().claim('any', 'B')
    await expect(aStore.importJson(JSON.stringify({ blocks: [block('x')] }))).rejects.toThrow()
    expect(await storedIds()).toEqual(['gym'])
  })
})
