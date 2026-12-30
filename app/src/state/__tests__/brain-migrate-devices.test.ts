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
const pref = (id: string, value: string, ts: number): MemoryEvent => ({
  id,
  ts,
  kind: 'preference',
  dayKey: '2026-06-10',
  pref: { kind: 'time-default', match: 'gym', value, stated: '' } as PrefPayload,
})
const GYM = stateSlug('preference', stateKey(pref('x', '', 0))!)

/* the brain: slug → page, with the server's own times (ms) */
const pages = new Map<string, { body: string; tags: string[]; updatedAt: number }>()
let stamp = T0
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
    outbox: null as unknown as ReturnType<typeof createBrainOutbox>,
    relaunch: () => {},
  }
  const ledger = createMemoryOutboxLedger({
    memory: new Map(rows.map((e) => [e.id, e])),
    kv: new Map([['deviceId', `d-${name.padEnd(8, '0')}`]]),
  })
  const brain: BrainSyncDeps['brain'] = {
    async putRecord(page: BrainRecordPage) {
      if (d.noPuts || (page.slug === META_SLUG && d.noMeta))
        throw new Error('the brain is not answering')
      if (pages.get(page.slug)?.body === page.body) return
      pages.set(page.slug, { body: page.body, tags: page.tags, updatedAt: ++stamp })
    },
    async getPage(slug: string): Promise<BrainPage | null> {
      if (slug === META_SLUG && d.noReadBack && pages.has(META_SLUG))
        throw new Error('the brain is not answering')
      const p = pages.get(slug)
      return p ? { slug, body: p.body, updatedAt: iso(p.updatedAt) } : null
    },
    async listChanged(after?: string, opts?: { tag?: string }) {
      const since = after ? Date.parse(after) - 60_000 : Number.NEGATIVE_INFINITY
      const listed = [...pages.entries()]
        .filter(([, p]) => p.tags.includes(opts?.tag ?? 'mew-record') && p.updatedAt > since)
        .sort(([, a], [, b]) => a.updatedAt - b.updatedAt)
        .map(([slug, p]) => ({ slug, updatedAt: iso(p.updatedAt), deletedAt: null }))
      const last = listed.at(-1)?.updatedAt
      return {
        pages: listed,
        cursor: !after ? (last ?? null) : !last || last < after ? after : last,
      }
    },
    async restorePage() {},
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
})
