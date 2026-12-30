/* MEMORY S6: two devices moving into one brain at once.

   Each device is the outbox as it ships over its own Map-backed ledger (so
   its own device id, what landed and what waits), and both talk to one
   brain fake that keeps pages the way the pinned gbrain does: a put is
   blind (no compare-and-swap), and the feed lists pages by when the brain
   stored them. A device's brain can stop taking pages, or stop answering
   when its move writes mew/meta or just before it reads it back, to leave
   that move one step short. */

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage, BrainRecordPage } from '../../adapters/brain/types'
import { META_SLUG, parseRecord } from '../../adapters/brain/records'
import { dayLogSlug, stateKey, stateSlug, weekLogSlug } from '../../adapters/brain/recordRender'
import { createMemoryOutboxLedger, type OutboxTables } from '../../adapters/brain/syncStore'
import { consolidate, isDayEvent, isoWeekKey } from '../../domain/memory'
import type { MemoryEvent, PrefPayload } from '../../domain/types'
import { createBrainOutbox } from '../brainOutbox'
import { setBrainRecords, type BrainAdoption, type BrainSyncDeps } from '../brainSync'

const BRAIN = 'endpoint:http://brain.example.test:3131'
const T0 = new Date(2026, 5, 10, 9, 40).getTime()
const pref = (id: string, value: string, ts: number, match = 'gym'): MemoryEvent => ({
  id,
  ts,
  kind: 'preference',
  dayKey: '2026-06-10',
  pref: { kind: 'time-default', match, value, stated: '' } as PrefPayload,
})
const slugOf = (match: string) => stateSlug('preference', stateKey(pref('x', '', 0, match))!)
const GYM = slugOf('gym')
const SWIM = slugOf('swim')
const PIANO = slugOf('piano')

/* the brain: slug → page, with the server's own times (ms); a delete is
   soft, a put into a deleted page leaves it deleted, a restore brings it back */
const pages = new Map<
  string,
  { body: string; tags: string[]; updatedAt: number; deletedAt: number | null }
>()
/* every write, by device */
const writes: string[] = []
let stamp = T0
const softDelete = (slug: string) => (pages.get(slug)!.deletedAt = ++stamp)
/* a page a newer MEW wrote: it does not read here, and is held as it is */
const fromNewerMew = (slug: string) => {
  const p = pages.get(slug)!
  Object.assign(p, { body: p.body.replace(/"v":\s*1\b/, '"v": 9'), updatedAt: ++stamp })
}
const iso = (ms: number) => new Date(ms).toISOString()

/* a block done on the shared day */
const DAY = '2026-06-10'
const done = (id: string, ts: number): MemoryEvent => ({
  id,
  ts,
  kind: 'completed',
  dayKey: DAY,
  title: id,
})

/* `copyOf`: a copied profile (a cloned disk): the same rows and the same
   ledger, so the same device id and what it landed */
function device(name: string, rows: MemoryEvent[], copyOf?: { tables: OutboxTables }) {
  const from = copyOf?.tables
  const copy = <K, V>(m?: Map<K, V>) =>
    new Map([...(m ?? [])].map(([k, v]) => [k, structuredClone(v)]))
  const tables = {
    memory: from ? copy(from.memory) : new Map(rows.map((e) => [e.id, e])),
    dirty: copy(from?.dirty),
    base: copy(from?.base),
    kv: from ? copy(from.kv) : new Map<string, unknown>([['deviceId', `d-${name.padEnd(8, '0')}`]]),
  }
  const d = {
    name,
    tables: tables as OutboxTables,
    memory: from ? [...tables.memory.values()].sort((a, b) => a.ts - b.ts) : [...rows],
    /* this device's brain stops answering when it writes mew/meta, or
       just after, before the move reads it back */
    noMeta: false,
    noReadBack: false,
    /* this device's brain reads, and takes no page */
    noPuts: false,
    /* this device's brain does not answer at all */
    offline: false,
    /* runs once, as this device's brain is first listed */
    beforeList: null as null | (() => Promise<void>),
    /* the next put waits at the brain until `release` */
    holdPut: null as null | (() => void),
    release: () => {},
    adopted: [] as BrainAdoption[],
    ledger: null as unknown as ReturnType<typeof createMemoryOutboxLedger>,
    outbox: null as unknown as ReturnType<typeof createBrainOutbox>,
    relaunch: () => {},
  }
  const ledger = createMemoryOutboxLedger(d.tables)
  d.ledger = ledger
  const brain: BrainSyncDeps['brain'] = {
    async putRecord(page: BrainRecordPage) {
      if (d.offline || d.noPuts || (page.slug === META_SLUG && d.noMeta))
        throw new Error('the brain is not answering')
      if (d.holdPut) {
        const reached = d.holdPut
        d.holdPut = null
        reached()
        await new Promise<void>((r) => (d.release = r))
      }
      const was = pages.get(page.slug)
      writes.push(`${name} put ${page.slug}${was?.deletedAt ? ' onto a deleted page' : ''}`)
      if (was?.body === page.body) return
      pages.set(page.slug, {
        body: page.body,
        tags: page.tags,
        updatedAt: ++stamp,
        deletedAt: was?.deletedAt ?? null,
      })
    },
    async getPage(slug: string): Promise<BrainPage | null> {
      if (d.offline || (slug === META_SLUG && d.noReadBack && pages.has(META_SLUG)))
        throw new Error('the brain is not answering')
      const p = pages.get(slug)
      return p && p.deletedAt === null ? { slug, body: p.body, updatedAt: iso(p.updatedAt) } : null
    },
    async listChanged(after?: string, opts?: { tag?: string; includeDeleted?: boolean }) {
      if (d.offline) throw new Error('the brain is not answering')
      if (d.beforeList) {
        const meanwhile = d.beforeList
        d.beforeList = null
        await meanwhile()
      }
      const since = after ? Date.parse(after) - 60_000 : Number.NEGATIVE_INFINITY
      const listed = [...pages.entries()]
        .filter(
          ([, p]) =>
            p.tags.includes(opts?.tag ?? 'mew-record') &&
            p.updatedAt > since &&
            (opts?.includeDeleted || p.deletedAt === null)
        )
        .sort(([, a], [, b]) => a.updatedAt - b.updatedAt)
        .map(([slug, p]) => ({
          slug,
          updatedAt: iso(p.updatedAt),
          deletedAt: p.deletedAt === null ? null : iso(p.deletedAt),
        }))
      const last = listed.at(-1)?.updatedAt
      return {
        pages: listed,
        cursor: !after ? (last ?? null) : !last || last < after ? after : last,
      }
    },
    async restorePage(slug: string) {
      writes.push(`${name} restore ${slug}`)
      const p = pages.get(slug)
      if (p && p.deletedAt !== null) Object.assign(p, { deletedAt: null, updatedAt: ++stamp })
    },
  }
  /* a launch: a new outbox over the same ledger */
  const launch = () =>
    createBrainOutbox({
      openLedger: () => ledger,
      brain,
      brainKey: () => BRAIN,
      brainOn: () => true,
      link: () => BRAIN,
      memory: () => d.memory,
      ready: () => true,
      now: () => stamp,
      /* the store's merged read of a day */
      mergeEvents: async (day, events) => {
        d.memory = [...d.memory.filter((e) => !isDayEvent(e) || e.dayKey !== day), ...events].sort(
          (a, b) => a.ts - b.ts
        )
        for (const [id, e] of d.tables.memory)
          if (isDayEvent(e) && e.dayKey === day) d.tables.memory.delete(id)
        for (const e of events) d.tables.memory.set(e.id, e)
        return true
      },
      /* the store's merged read of a week's summaries */
      mergeSummaries: async (week, events) => {
        const inWeek = (e: MemoryEvent) =>
          e.kind === 'weekly_summary' && isoWeekKey(e.dayKey) === week
        d.memory = [...d.memory.filter((e) => !inWeek(e)), ...events].sort((a, b) => a.ts - b.ts)
        for (const [id, e] of d.tables.memory) if (inWeek(e)) d.tables.memory.delete(id)
        for (const e of events) d.tables.memory.set(e.id, e)
        return true
      },
      /* what the store's adoptBrainRecords does with the rows */
      adopt: (batch) => {
        d.adopted.push(batch)
        const gone = new Set([...batch.del, ...batch.put.map((e) => e.id)])
        d.memory = [...d.memory.filter((e) => !gone.has(e.id)), ...batch.put].sort(
          (a, b) => a.ts - b.ts
        )
        const stamp = batch.stamp
        if (stamp)
          d.memory = d.memory.map((e) =>
            stamp.ids.includes(e.id) && !e.by ? { ...e, by: stamp.by } : e
          )
      },
    })
  d.outbox = launch()
  d.relaunch = () => {
    d.outbox = launch()
  }
  return d
}

/* a sync: the reconcile, then the send its timer would start */
const sync = async (d: { outbox: ReturnType<typeof createBrainOutbox> }) => {
  await d.outbox.reconcile()
  await d.outbox.drain(true)
}

/* the rule a device plans with: its newest gym row, while it is told */
const gymOn = (d: { memory: MemoryEvent[] }) => {
  const last = d.memory.filter((e) => e.pref?.match === 'gym').at(-1)
  return last?.kind === 'preference' ? [last.pref!.value] : []
}
const gymOnBrain = () => {
  const r = parseRecord(pages.get(GYM)?.body ?? '')
  return r?.rec === 'preference' && r.status === 'active' ? r.event?.pref?.value : null
}
/* a rule as a device plans with it, and as the brain shows it (null: let
   go, or the page is deleted) */
const ruleOn = (d: { memory: MemoryEvent[] }, match: string) => {
  const last = d.memory.filter((e) => e.pref?.match === match).at(-1)
  return last?.kind === 'preference' ? last.pref!.value : null
}
const onBrain = (slug: string) => {
  const p = pages.get(slug)
  if (!p || p.deletedAt !== null) return null
  const r = parseRecord(p.body)
  return r?.rec === 'preference' && r.status === 'active' ? r.event!.pref!.value : null
}
const said = (d: { adopted: BrainAdoption[] }) => d.adopted.flatMap((x) => x.receipt ?? [])
/* a block done here, stamped as the store stamps it */
const log = async (d: ReturnType<typeof device>, e: MemoryEvent) => {
  const row = { ...e, ...d.outbox.origin() }
  d.memory = [...d.memory, row]
  await d.outbox.save([row])
}
const dayOn = (d: { memory: MemoryEvent[] }) =>
  d.memory
    .filter(isDayEvent)
    .map((e) => e.id)
    .sort()
const onDayPage = (by: string) => {
  const r = parseRecord(pages.get(dayLogSlug(DAY, by))?.body ?? '')
  return r?.rec === 'events' ? r.events.map((e) => e.id).sort() : null
}
const noted = (d: { adopted: BrainAdoption[] }, slug: string) =>
  d.adopted.flatMap((x) => x.notes ?? []).filter((n) => n.includes(slug))

/* a week of blocks done, Monday 8 to Sunday 14 June 2026: eight weeks on
   (CONSOLIDATE_AFTER_DAYS), the nights from 10 August fold all of it */
const WEEK = [8, 9, 10, 11, 12, 13, 14].map((d) => `2026-06-${String(d).padStart(2, '0')}`)
const FOLD_NIGHTS = [new Date(2026, 7, 10, 3, 0), new Date(2026, 7, 11, 3, 0)]
const doneOn = (id: string, dayKey: string): MemoryEvent => ({
  id,
  ts: stamp + 1,
  kind: 'completed',
  dayKey,
  title: id,
})
/* a night's fold, as the store runs it */
const fold = async (d: ReturnType<typeof device>, at: Date) => {
  const result = consolidate(
    d.memory,
    at,
    () => {
      throw new Error('summary ids are deterministic')
    },
    d.outbox.origin().by,
    d.outbox.canFold
  )
  if (!result.removedIds.length) return
  d.memory = result.kept
  await d.outbox.fold(result.summaries, result.removedIds)
}
/* the week's blocks done as a device reads them: raw rows plus summaries */
const weekTotal = (d: { memory: MemoryEvent[] }) =>
  d.memory.reduce(
    (sum, e) =>
      isoWeekKey(e.dayKey) !== isoWeekKey(WEEK[0])
        ? sum
        : e.kind === 'completed'
          ? sum + 1
          : e.kind === 'weekly_summary'
            ? sum + (e.summary?.completed ?? 0)
            : sum,
    0
  )

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] })
  setBrainRecords(true)
})
afterAll(() => {
  setBrainRecords(false)
  vi.useRealTimers()
})
beforeEach(() => {
  pages.clear()
  writes.length = 0
  stamp = T0
})

describe('MEMORY S6 — two devices move into one brain at once', () => {
  it("the newer rule wins everywhere when the other device's older page lands last and its mew/meta first", async () => {
    /* A told "gym at 7" first; B told "gym at 8" later */
    const a = device('a', [pref('a-gym', 'starts 07:00', T0 - 2_000)])
    const b = device('b', [pref('b-gym', 'starts 08:00', T0 - 1_000)])

    /* 1. both list a brain with no mew/meta and mark every page; A's brain
          stops answering before its pages go */
    a.noPuts = true
    await a.outbox.reconcile()
    a.noPuts = false
    expect(pages.size).toBe(0)
    /* 2. B's newer page lands, and B stops short of its mew/meta */
    b.noMeta = true
    await b.outbox.reconcile()
    expect(gymOnBrain()).toBe('starts 08:00')
    expect(pages.has(META_SLUG)).toBe(false)
    /* 3. A's next launch: its older page lands over it (a blind put),
          reads back as sent, and A writes mew/meta */
    a.relaunch()
    await a.outbox.reconcile()
    expect(gymOnBrain()).toBe('starts 07:00')
    expect(pages.has(META_SLUG)).toBe(true)

    /* 4. B's next sync finds A's mew/meta while it is still moving: what its
          move landed is no agreed base, so the page is weighed by date */
    b.noMeta = false
    await sync(b)
    await sync(a)
    await sync(b)

    expect(gymOnBrain()).toBe('starts 08:00')
    expect(gymOn(b)).toEqual(['starts 08:00'])
    expect(gymOn(a)).toEqual(['starts 08:00'])
    /* B kept its own row: nothing from A was taken there */
    expect(b.adopted.flatMap((x) => x.put).filter((e) => e.pref?.value === 'starts 07:00')).toEqual(
      []
    )
  })

  it('a move whose own mew/meta went unread settles every page, and sends none again', async () => {
    const b = device('b', [pref('b-gym', 'starts 08:00', T0 - 1_000)])
    /* the move writes mew/meta, and the brain stops before the read-back */
    b.noReadBack = true
    await b.outbox.reconcile()
    expect(pages.has(META_SLUG)).toBe(true)
    const stored = new Map([...pages].map(([slug, p]) => [slug, p.updatedAt]))

    /* a later sync finds it moved in; the brain is as it was */
    b.noReadBack = false
    await sync(b)
    expect(new Map([...pages].map(([slug, p]) => [slug, p.updatedAt]))).toEqual(stored)
    expect(gymOn(b)).toEqual(['starts 08:00'])
    expect(b.adopted.flatMap((x) => x.put).filter((e) => e.id !== 'b-gym')).toEqual([])
  })

  it("a move that meets another device's mew/meta still restores the page it found deleted there, and names a held page once", async () => {
    /* pages for swim and piano land from a move that stopped short; swim is
       deleted in the brain, and a newer MEW rewrites piano */
    const s0 = device('s', [
      pref('s-swim', 'starts 05:30', T0 - 3_000, 'swim'),
      pref('s-piano', 'starts 18:00', T0 - 3_000, 'piano'),
    ])
    s0.noMeta = true
    await sync(s0)
    softDelete(SWIM)
    fromNewerMew(PIANO)
    /* B, holding swim, finds it deleted there before any mew/meta: the move
       restores it rather than read the delete; its brain stops answering
       before it sends */
    const b = device('b', [pref('b-swim', 'starts 06:00', T0 - 1_000, 'swim')])
    b.noPuts = true
    await b.outbox.reconcile()
    b.noPuts = false
    expect(noted(b, PIANO)).toHaveLength(1)
    /* A moves in meanwhile and writes mew/meta */
    const a = device('a', [pref('a-gym', 'starts 07:00', T0 - 2_000)])
    await sync(a)
    expect(pages.get(META_SLUG)).toBeDefined()

    /* B's next sync meets A's mew/meta: the restore still goes before the put */
    writes.length = 0
    await sync(b)
    expect(writes.filter((w) => w.endsWith(SWIM))).toEqual([`b restore ${SWIM}`, `b put ${SWIM}`])
    expect(onBrain(SWIM)).toBe('starts 06:00')
    expect(ruleOn(b, 'swim')).toBe('starts 06:00')
    /* and the next launch keeps it */
    b.relaunch()
    await sync(b)
    expect(ruleOn(b, 'swim')).toBe('starts 06:00')
    /* it took A's gym, and let nothing go */
    expect(said(b).filter((r) => /let go/.test(r))).toEqual([])
    /* piano stays as the newer MEW wrote it, named once */
    expect(noted(b, PIANO)).toHaveLength(1)
    expect(writes.filter((w) => w.endsWith(PIANO))).toEqual([])
  })

  it('JOIN: a rule whose page was deleted there after this device last changed it is let go here at once, and nothing is put', async () => {
    const a = device('a', [pref('a-gym', 'starts 07:00', T0 - 2_000)])
    await sync(a)
    softDelete(GYM)
    /* B told gym before that delete, and joins */
    const b = device('b', [pref('b-gym', 'starts 08:00', T0 - 1_000)])
    writes.length = 0
    await sync(b)

    expect(ruleOn(b, 'gym')).toBeNull()
    expect(said(b)).toEqual([
      expect.stringContaining('let go of gym, whose page was deleted there'),
    ])
    expect((await b.ledger.kept()).map((k) => k.slug)).toEqual([GYM])
    expect(writes.filter((w) => w.endsWith(GYM))).toEqual([])
    expect(pages.get(GYM)!.deletedAt).not.toBeNull()
    /* the next launch agrees: nothing more is said or sent */
    b.relaunch()
    await sync(b)
    expect(said(b)).toHaveLength(1)
    expect(writes.filter((w) => w.endsWith(GYM))).toEqual([])
  })

  it('JOIN: a rule this device changed after its page was deleted there brings the page back', async () => {
    const a = device('a', [pref('a-gym', 'starts 07:00', T0 - 2_000)])
    await sync(a)
    softDelete(GYM)
    /* B told gym after that delete, and joins */
    const b = device('b', [pref('b-gym', 'starts 08:00', stamp + 5_000)])
    writes.length = 0
    await sync(b)

    expect(writes.filter((w) => w.endsWith(GYM))).toEqual([`b restore ${GYM}`, `b put ${GYM}`])
    expect(onBrain(GYM)).toBe('starts 08:00')
    expect(ruleOn(b, 'gym')).toBe('starts 08:00')
    expect(said(b)).toEqual([])
    /* the next launch keeps it, and A takes it */
    b.relaunch()
    await sync(b)
    expect(ruleOn(b, 'gym')).toBe('starts 08:00')
    a.relaunch()
    await sync(a)
    expect(ruleOn(a, 'gym')).toBe('starts 08:00')
  })

  it('an edit made here since the last put, newer than the delete there, brings the page back for good', async () => {
    const a = device('a', [pref('a-gym', 'starts 07:00', T0 - 2_000)])
    await sync(a)
    softDelete(GYM)
    /* told again here after that delete, before the next sync */
    a.memory = [...a.memory, pref('a-gym-2', 'starts 08:00', stamp + 5_000)]
    writes.length = 0
    await sync(a)
    a.relaunch()
    await sync(a)

    expect(writes).toEqual([`a restore ${GYM}`, `a put ${GYM}`])
    expect(onBrain(GYM)).toBe('starts 08:00')
    expect(ruleOn(a, 'gym')).toBe('starts 08:00')
    expect(said(a)).toEqual([])
  })

  it('a move that finds mew/meta in its own listing joins instead, so a delete made meanwhile is weighed by date', async () => {
    const a = device('a', [pref('a-gym', 'starts 07:00', T0 - 2_000)])
    const b = device('b', [pref('b-gym', 'starts 08:00', T0 - 1_000)])
    /* B reads no mew/meta; before its listing, A moves in and gym's page is
       deleted there, after B last changed it */
    b.beforeList = async () => {
      await sync(a)
      softDelete(GYM)
    }
    writes.length = 0
    await sync(b)
    expect(pages.get(GYM)!.deletedAt).not.toBeNull()
    expect(writes.filter((w) => w.startsWith('b '))).toEqual([])

    /* B's next sync joins: the delete is newer, so gym is let go here and
       nothing is put */
    await sync(b)
    expect(ruleOn(b, 'gym')).toBeNull()
    expect(said(b)).toEqual([
      expect.stringContaining('let go of gym, whose page was deleted there'),
    ])
    expect(writes.filter((w) => w.startsWith('b ') && w.endsWith(GYM))).toEqual([])
    expect(pages.get(GYM)!.deletedAt).not.toBeNull()
  })

  it('MERGED DAY RULES f: a copied profile whose own page holds what it never put takes a new device id, and every block done reaches both', async () => {
    const x = device('x', [pref('x-gym', 'starts 07:00', T0 - 2_000), done('e0', T0 - 1_000)])
    await sync(x)
    const id = await x.ledger.deviceId()
    expect(onDayPage(id)).toEqual(['e0'])
    /* the profile is copied to a second machine: one id, one ledger */
    const y = device('y', [], x)
    expect(await y.ledger.deviceId()).toBe(id)
    await log(x, done('e1', stamp + 1_000))
    await log(y, done('e2', stamp + 2_000))

    /* Y reads the brain and its put waits there; X's page lands, then Y's
       lands over it */
    const yAtPut = new Promise<void>((r) => (y.holdPut = r))
    const yDrain = y.outbox.drain(true)
    await yAtPut
    await x.outbox.drain(true)
    expect(onDayPage(id)).toEqual(['e0', 'e1'])
    y.release()
    await yDrain
    expect(onDayPage(id)).toEqual(['e0', 'e2'])

    /* X finds its own page holding what it never put: it takes a new id,
       and the block it did since the copy goes under it */
    await sync(x)
    const fresh = await x.ledger.deviceId()
    expect(fresh).not.toBe(id)
    expect(x.outbox.origin()).toEqual({ by: fresh })
    expect(x.memory.find((e) => e.id === 'e1')?.by).toBe(fresh)
    expect(onDayPage(fresh)).toEqual(['e1'])
    await sync(y)
    await sync(x)

    /* each block done is on one page and on both machines; Y keeps the id */
    expect(await y.ledger.deviceId()).toBe(id)
    expect(onDayPage(id)).toEqual(['e0', 'e2'])
    expect(onDayPage(fresh)).toEqual(['e1'])
    expect(dayOn(x)).toEqual(['e0', 'e1', 'e2'])
    expect(dayOn(y)).toEqual(['e0', 'e1', 'e2'])
    /* and it settles: the next syncs and launches keep both ids */
    x.relaunch()
    y.relaunch()
    await sync(x)
    await sync(y)
    expect(await x.ledger.deviceId()).toBe(fresh)
    expect(await y.ledger.deviceId()).toBe(id)
  })

  it('JOIN: no page is put while it is deleted there, and no later launch lets a rule go', async () => {
    /* A moves in with three rules, and all three pages are deleted there */
    const a = device('a', [
      pref('a-gym', 'starts 07:00', T0 - 4_000),
      pref('a-swim', 'starts 05:30', T0 - 4_000, 'swim'),
      pref('a-piano', 'starts 18:00', T0 - 4_000, 'piano'),
    ])
    await sync(a)
    for (const slug of [GYM, SWIM, PIANO]) softDelete(slug)
    /* B joins: gym told before those deletes; swim told after; piano told
       before and let go here after */
    const after = stamp + 5_000
    const b = device('b', [
      pref('b-gym', 'starts 08:00', T0 - 1_000),
      pref('b-piano', 'starts 19:00', T0 - 1_000, 'piano'),
      pref('b-swim', 'starts 06:00', after, 'swim'),
      { ...pref('b-piano-x', '', after, 'piano'), kind: 'forgotten_pref' },
    ])
    writes.length = 0
    await sync(b)
    b.relaunch()
    await sync(b)
    b.relaunch()
    await sync(b)

    /* the one page B sends is brought back first */
    expect(writes.filter((w) => w.includes('onto a deleted page'))).toEqual([])
    expect(writes).toEqual([`b restore ${SWIM}`, `b put ${SWIM}`])
    /* gym went at the join, with its one receipt; the launches after it say nothing */
    expect(said(b)).toEqual([expect.stringContaining('let go of gym')])
    expect(ruleOn(b, 'gym')).toBeNull()
    expect(ruleOn(b, 'swim')).toBe('starts 06:00')
    expect(onBrain(SWIM)).toBe('starts 06:00')
    expect(ruleOn(b, 'piano')).toBeNull()
    expect(pages.get(PIANO)!.deletedAt).not.toBeNull()
  })
  it.each([
    ['X folds first, and Y the next night while its brain is not answering', ['x', 'y offline']],
    ['Y folds first while its brain is not answering, and X the next night', ['y offline', 'x']],
  ])(
    'MERGED DAY RULES f before a fold: a copied profile used on separate days takes a new id before either folds, so the week keeps every block done (%s)',
    async (_order, folds) => {
      const x = device('x', [])
      await sync(x)
      const id = await x.ledger.deviceId()
      const y = device('y', [], x)
      /* separate days: X on Monday, Wednesday, Friday and Sunday, Y on the
         days between; each reads the brain before and after its day. Y's
         last day is Saturday, so X's Sunday is news to it eight weeks on */
      for (const [i, day] of WEEK.entries()) {
        const d = i % 2 ? y : x
        await sync(d)
        await log(d, doneOn(`${d.name}${i}`, day))
        /* on Thursday Y takes back the block it just logged */
        if (day === WEEK[3]) {
          y.memory = y.memory.filter((e) => e.id !== 'y3')
          await y.outbox.remove(['y3'])
        }
        await sync(d)
      }

      /* eight weeks on, each folds the week on its own night */
      for (const [n, who] of folds.entries()) {
        const d = who.startsWith('x') ? x : y
        d.offline = who.endsWith('offline')
        /* the store reads the brain before it folds */
        await d.outbox.drain(true)
        await fold(d, FOLD_NIGHTS[n])
        d.offline = false
        await sync(d)
      }
      for (let i = 0; i < 2; i++) {
        await sync(x)
        await sync(y)
      }

      /* seven blocks done, one taken back: six, on both */
      expect(weekTotal(x)).toBe(6)
      expect(weekTotal(y)).toBe(6)
      /* Y read X's Monday page, which it never put: it took a new id before
         its own first block, and X keeps the shared one */
      const fresh = await y.ledger.deviceId()
      expect(fresh).not.toBe(id)
      expect(await x.ledger.deviceId()).toBe(id)
      for (const day of [WEEK[1], WEEK[3], WEEK[5]]) {
        expect(pages.has(dayLogSlug(day, fresh))).toBe(true)
        expect(pages.has(dayLogSlug(day, id))).toBe(false)
      }
      /* each id's summary carries what its own install folded, once */
      const summary = (by: string) => {
        const r = parseRecord(pages.get(weekLogSlug('2026-w24', by))?.body ?? '')
        return r?.rec === 'weekly_summary' ? r.events.map((e) => [e.id, e.summary?.completed]) : []
      }
      expect(summary(id)).toEqual([[`ws:2026-w24:${id}`, 4]])
      expect(summary(fresh)).toEqual([[`ws:2026-w24:${fresh}`, 2]])
      for (const d of [x, y])
        expect(
          d.memory
            .filter((e) => isoWeekKey(e.dayKey) === '2026-w24')
            .map((e) => e.id)
            .sort()
        ).toEqual([`ws:2026-w24:${id}`, `ws:2026-w24:${fresh}`].sort())
    }
  )
})
