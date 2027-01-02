/* Live proof for the brain outbox (MEMORY S3) — requires a running
   `gbrain serve --http` at the pin (desktop/gbrain.version) and is env-gated
   so CI never depends on it:
   MEW_BRAIN_LIVE=1 MEW_BRAIN_URL=http://127.0.0.1:3131 MEW_BRAIN_TOKEN=gbrain_… \
     npx vitest run brain-outbox-live

   The drain as it ships, over the shipping port (createGbrainHttp), with the
   Map-backed ledger standing in for IndexedDB. What it relies on from gbrain,
   proven here: put_page acknowledges, get_page reads the same fence back (so
   the hash the outbox keeps is the hash that landed), and the same bytes sent
   twice read back unchanged. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createGbrainHttp } from '../../adapters/brain/gbrainHttp'
import { parseRecord } from '../../adapters/brain/records'
import { recordHash, slugOfRef } from '../../adapters/brain/recordRender'
import {
  NO_SYNC_STATE,
  createMemoryOutboxLedger,
  type OutboxTables,
} from '../../adapters/brain/syncStore'
import type { BrainRecordPage } from '../../adapters/brain/types'
import { consolidate, isDayEvent, isoWeekKey } from '../../domain/memory'
import { refsOf } from '../../domain/memorySync'
import type { MemoryEvent } from '../../domain/types'
import { createBrainOutbox } from '../brainOutbox'
import { setBrainRecords } from '../brainSync'

const LIVE = process.env.MEW_BRAIN_LIVE === '1'
const URL_ = (process.env.MEW_BRAIN_URL ?? 'http://localhost:3131').replace(/\/$/, '')
const TOKEN = process.env.MEW_BRAIN_TOKEN ?? ''

describe.skipIf(!LIVE)('the brain outbox, live on the pinned gbrain', () => {
  /* run-unique names, so every run writes fresh pages */
  const run = Date.now().toString(36)
  const port = createGbrainHttp({ url: () => URL_, token: () => TOKEN, enabled: () => true })
  const sent: string[] = []
  const brain = {
    putRecord: async (page: BrainRecordPage) => {
      sent.push(page.slug)
      await port.putRecord(page)
    },
    getPage: (slug: string) => port.getPage(slug),
    listChanged: (after?: string, opts?: { includeDeleted?: boolean; tag?: string }) =>
      port.listChanged(after, opts),
    restorePage: (slug: string) => port.restorePage(slug),
  }
  let memory: MemoryEvent[] = []
  const disk = new Map<string, MemoryEvent>()
  const ledger = createMemoryOutboxLedger({ memory: disk })
  /* an install that has read this brain's mew/meta, as after its first
     launch: S6 sends pages only to a brain whose meta it has read */
  const joined = (l: typeof ledger) =>
    void l.setSyncState(`endpoint:${URL_}`, { ...NO_SYNC_STATE, brainId: `live-${run}` })
  joined(ledger)
  const outbox = createBrainOutbox({
    openLedger: () => ledger,
    brain,
    brainKey: () => `endpoint:${URL_}`,
    brainOn: () => true,
    link: () => URL_,
    memory: () => memory,
    ready: () => true,
    now: () => Date.now(),
  })
  const row = (id: string, kind: MemoryEvent['kind'], extra: Partial<MemoryEvent> = {}) =>
    ({ id: `${run}-${id}`, ts: Date.now(), kind, dayKey: '2026-12-29', ...extra }) as MemoryEvent
  const save = async (evs: MemoryEvent[]) => {
    memory = [...memory, ...evs]
    await outbox.save(evs)
  }
  const pageOn = async (slug: string) => {
    const got = await port.getPage(slug)
    return got?.body ? parseRecord(got.body) : null
  }

  beforeAll(() => setBrainRecords(true))
  afterAll(() => setBrainRecords(false))

  it('each changed page lands once and reads back as the local copy', async () => {
    const pref = row('pref', 'preference', {
      pref: {
        kind: 'time-default',
        match: `gym ${run}`,
        value: 'starts 07:00',
        stated: 'gym at 7',
      },
    })
    const done = row('done', 'completed', { title: 'Deck polish', tag: 'work', startMin: 840 })
    await save([pref, done])
    for (let i = 0; i < 10; i++)
      await save([
        row(`rule-${i}`, 'learned_rule', {
          rule: { match: `deep work ${run}`, durationMin: 30 + i },
        }),
      ])
    await outbox.drain(true)

    const device = await ledger.deviceId()
    const slugs = refsOf(memory).map((r) => slugOfRef(r, device))
    /* three pages, one send each: ten edits of one rule are one page */
    expect([...sent].sort()).toEqual([...slugs].sort())
    expect(await ledger.dirty(`endpoint:${URL_}`)).toEqual([])
    expect(await pageOn(slugs[0])).toMatchObject({
      rec: 'preference',
      status: 'active',
      event: pref,
    })
    expect(await pageOn(slugs[1])).toMatchObject({ rec: 'events', events: [done] })
    expect(await pageOn(slugs[2])).toMatchObject({
      rec: 'learned_rule',
      event: memory.at(-1),
    })
    /* what the ledger says landed is what gbrain holds, hash for hash */
    const base = await ledger.base(`endpoint:${URL_}`)
    expect(base.map((b) => b.slug).sort()).toEqual([...slugs].sort())
    for (const b of base)
      expect(recordHash((await port.getPage(b.slug))!.body!), b.slug).toBe(b.hash)
    console.log(`ok ${sent.length} sends for ${slugs.length} pages: ${slugs.join(', ')}`)
  }, 60_000)

  it('undoing the only remember retires its page on the brain', async () => {
    const pref = memory.find((e) => e.kind === 'preference')!
    const device = await ledger.deviceId()
    const slug = slugOfRef(refsOf([pref])[0], device)
    sent.length = 0
    memory = memory.filter((e) => e.id !== pref.id)
    await outbox.remove([pref.id])
    await outbox.drain(true)
    expect(sent).toEqual([slug])
    expect(await pageOn(slug)).toMatchObject({ rec: 'preference', status: 'retired', event: null })

    /* nothing changed since: a second drain sends nothing */
    sent.length = 0
    await outbox.drain(true)
    expect(sent).toEqual([])
    console.log(`ok ${slug} retired on the brain`)
  }, 60_000)

  it('an emptied day page replaces the full page and reads back exact', async () => {
    const done = memory.find((event) => event.kind === 'completed')!
    const device = await ledger.deviceId()
    const slug = slugOfRef(refsOf([done])[0], device)
    sent.length = 0
    memory = memory.filter((event) => event.id !== done.id)
    await outbox.remove([done.id])
    await outbox.drain(true)

    expect(sent).toEqual([slug])
    const page = await port.getPage(slug)
    expect(page?.body).toContain('# 2026-12-29')
    expect(parseRecord(page!.body!)).toMatchObject({
      rec: 'events',
      period: '2026-12-29',
      events: [],
    })
    const base = await ledger.base(`endpoint:${URL_}`)
    expect(recordHash(page!.body!)).toBe(base.find((row) => row.slug === slug)?.hash)
    console.log(`ok ${slug} emptied on the brain; ${JSON.stringify(parseRecord(page!.body!))}`)
  }, 60_000)

  it('an adopted event and its removal mark are written, listed and read back', async () => {
    const adopted = row('adopted', 'drift', { by: 'd-origin-offline', title: 'Restored drift' })
    await save([adopted])
    await outbox.drain(true)
    const device = await ledger.deviceId()
    const slug = slugOfRef(refsOf([adopted])[0], device)
    expect(await pageOn(slug)).toMatchObject({ rec: 'events', events: [adopted] })

    memory = memory.filter((event) => event.id !== adopted.id)
    await outbox.remove([adopted.id])
    await outbox.drain(true)
    const listed = await port.listChanged(undefined, { tag: 'mew-record' })
    expect(listed.pages.some((page) => page.slug === slug)).toBe(true)
    const page = await port.getPage(slug)
    const record = parseRecord(page!.body!)
    expect(record).toMatchObject({ rec: 'events', events: [] })
    const marks = record?.rec === 'events' ? record.marks : []
    expect(
      marks?.some(
        (mark) =>
          mark.id === adopted.id &&
          mark.by === device &&
          mark.revision === 1 &&
          mark.state === 'removed'
      )
    ).toBe(true)
    console.log(`ok adopted + marked ${slug}; ${JSON.stringify(record)}`)
  }, 60_000)

  it('two devices keep one week total through two nights', async () => {
    const week = '2026-w13'
    const oldDay = '2026-03-25'
    const liveInstall = (id: string) => {
      let local: MemoryEvent[] = []
      const disk = new Map<string, MemoryEvent>()
      const ledger = createMemoryOutboxLedger({ memory: disk })
      ledger.deviceId = async () => id
      joined(ledger)
      const outbox = createBrainOutbox({
        openLedger: () => ledger,
        brain,
        brainKey: () => `endpoint:${URL_}`,
        brainOn: () => true,
        link: () => URL_,
        memory: () => local,
        mergeEvents: async (day, events) => {
          local = [
            ...local.filter((event) => !isDayEvent(event) || event.dayKey !== day),
            ...events,
          ]
          return true
        },
        mergeSummaries: async (atWeek, events) => {
          local = [
            ...local.filter(
              (event) => event.kind !== 'weekly_summary' || isoWeekKey(event.dayKey) !== atWeek
            ),
            ...events,
          ]
          return true
        },
        ready: () => true,
        now: () => Date.now(),
      })
      return {
        get memory() {
          return local
        },
        async save(events: MemoryEvent[]) {
          local = [...local, ...events]
          await outbox.save(events)
        },
        async fold(today: Date) {
          const result = consolidate(local, today, () => 'unused', id, outbox.canFold)
          if (!result.removedIds.length) return
          local = result.kept
          await outbox.fold(result.summaries, result.removedIds)
        },
        drain: () => outbox.drain(true),
        total: () =>
          local.reduce(
            (sum, event) =>
              sum +
              (!event.id.includes(run) || isoWeekKey(event.dayKey) !== week
                ? 0
                : event.kind === 'completed'
                  ? 1
                  : event.kind === 'weekly_summary'
                    ? (event.summary?.completed ?? 0)
                    : 0),
            0
          ),
      }
    }
    const a = liveInstall(`d-live-a-${run}`)
    const b = liveInstall(`d-live-b-${run}`)
    const done = (id: string, ts: number): MemoryEvent => ({
      id: `${run}-${id}`,
      ts,
      kind: 'completed',
      dayKey: oldDay,
      by: `d-live-a-${run}`,
      plannedMin: 30,
      deep: true,
    })

    await a.save([done('night-a', 1), done('night-b', 2)])
    await a.drain()
    await b.drain()
    await b.fold(new Date(2026, 5, 10))
    await b.drain()
    expect(b.total()).toBe(2)

    await a.fold(new Date(2026, 5, 10))
    await a.drain()
    await b.drain()
    expect(a.total()).toBe(2)
    expect(b.total()).toBe(2)

    await a.save([done('night-c', 3)])
    await a.drain()
    await a.fold(new Date(2026, 5, 11))
    await a.drain()
    await b.drain()
    expect(a.total()).toBe(3)
    expect(b.total()).toBe(3)

    const rows = a.memory.filter((event) => event.id.includes(run))
    console.log(
      `ok two devices, two nights: ${JSON.stringify({ totals: [a.total(), b.total()], rows })}`
    )
  }, 60_000)
  it('a copied profile takes its own id the first time it reads a page the other copy wrote, and a first listing or a re-listing takes none', async () => {
    const key = `endpoint:${URL_}`
    const id = `d-live-x-${run}`
    const install = (tables: OutboxTables) => {
      const ledger = createMemoryOutboxLedger(tables)
      let local = [...ledger.tables.memory.values()]
      const outbox = createBrainOutbox({
        openLedger: () => ledger,
        brain,
        brainKey: () => key,
        brainOn: () => true,
        link: () => URL_,
        memory: () => local,
        mergeEvents: async (day, events) => {
          local = [
            ...local.filter((event) => !isDayEvent(event) || event.dayKey !== day),
            ...events,
          ]
          return true
        },
        ready: () => true,
        now: () => Date.now(),
      })
      return {
        ledger,
        outbox,
        get memory() {
          return local
        },
        async save(event: MemoryEvent) {
          const stamped = { ...event, ...outbox.origin() }
          local = [...local, stamped]
          await outbox.save([stamped])
        },
        drain: () => outbox.drain(true),
      }
    }
    /* a copied profile: the same rows, the same ledger, so the same id */
    const copy = (t: Required<OutboxTables>): Required<OutboxTables> => {
      const clone = <K, V>(m: Map<K, V>) => new Map([...m].map(([k, v]) => [k, structuredClone(v)]))
      return {
        memory: clone(t.memory),
        dirty: clone(t.dirty),
        base: clone(t.base),
        kv: clone(t.kv),
      }
    }
    const done = (name: string, dayKey: string): MemoryEvent => ({
      id: `${run}-${name}`,
      ts: Date.now(),
      kind: 'completed',
      dayKey,
      title: name,
    })

    const x = install({ memory: new Map(), kv: new Map([['deviceId', id]]) })
    joined(x.ledger)
    await x.drain()
    await x.save(done('copy-e0', '2026-11-02'))
    await x.drain()
    const y = install(copy(x.ledger.tables))
    expect(await y.ledger.deviceId()).toBe(id)

    /* X writes on its day; Y reads that page, which it never put */
    await x.save(done('copy-e1', '2026-11-03'))
    await x.drain()
    await y.drain()
    const fresh = await y.ledger.deviceId()
    expect(fresh).not.toBe(id)
    expect(y.memory.map((e) => e.id)).toContain(`${run}-copy-e1`)
    /* Y's day goes under its own id, and X reads it as another device's */
    await y.save(done('copy-e2', '2026-11-04'))
    await y.drain()
    expect(await pageOn(slugOfRef({ rec: 'events', day: '2026-11-04' }, fresh))).toMatchObject({
      events: [expect.objectContaining({ id: `${run}-copy-e2`, by: fresh })],
    })
    await x.drain()
    expect(x.memory.map((e) => e.id)).toContain(`${run}-copy-e2`)
    /* the adapter lists again what changed just before its cursor: a page
       already read is no news, so both keep their ids */
    for (let i = 0; i < 2; i++) {
      await x.drain()
      await y.drain()
    }
    expect(await x.ledger.deviceId()).toBe(id)
    expect(await y.ledger.deviceId()).toBe(fresh)

    /* a first listing (as after a restore: nothing landed, nothing read)
       finds X's own pages and keeps the id, then and on the next listing */
    const restoredTables = copy(x.ledger.tables)
    restoredTables.base.clear()
    restoredTables.kv.delete('brainRemoteLogs')
    const z = install(restoredTables)
    await z.drain()
    await z.drain()
    expect(await z.ledger.deviceId()).toBe(id)
    console.log(
      `ok copied profile: ${JSON.stringify({ shared: id, copyTook: fresh, xKept: await x.ledger.deviceId(), firstListingKept: await z.ledger.deviceId() })}`
    )
  }, 60_000)
})
