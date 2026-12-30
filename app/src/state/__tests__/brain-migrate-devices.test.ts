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
import { stateKey, stateSlug } from '../../adapters/brain/recordRender'
import { createMemoryOutboxLedger } from '../../adapters/brain/syncStore'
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

function device(name: string, rows: MemoryEvent[]) {
  const d = {
    name,
    memory: [...rows],
    /* this device's brain stops answering when it writes mew/meta, or
       just after, before the move reads it back */
    noMeta: false,
    noReadBack: false,
    /* this device's brain reads, and takes no page */
    noPuts: false,
    adopted: [] as BrainAdoption[],
    ledger: null as unknown as ReturnType<typeof createMemoryOutboxLedger>,
    outbox: null as unknown as ReturnType<typeof createBrainOutbox>,
    relaunch: () => {},
  }
  const ledger = createMemoryOutboxLedger({
    memory: new Map(rows.map((e) => [e.id, e])),
    kv: new Map([['deviceId', `d-${name.padEnd(8, '0')}`]]),
  })
  d.ledger = ledger
  const brain: BrainSyncDeps['brain'] = {
    async putRecord(page: BrainRecordPage) {
      if (d.noPuts || (page.slug === META_SLUG && d.noMeta))
        throw new Error('the brain is not answering')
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
      if (slug === META_SLUG && d.noReadBack && pages.has(META_SLUG))
        throw new Error('the brain is not answering')
      const p = pages.get(slug)
      return p && p.deletedAt === null ? { slug, body: p.body, updatedAt: iso(p.updatedAt) } : null
    },
    async listChanged(after?: string, opts?: { tag?: string; includeDeleted?: boolean }) {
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
const noted = (d: { adopted: BrainAdoption[] }, slug: string) =>
  d.adopted.flatMap((x) => x.notes ?? []).filter((n) => n.includes(slug))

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
})
