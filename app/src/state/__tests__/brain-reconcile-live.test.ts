/* Live proof for the reconcile (MEMORY S4). It needs a running
   `gbrain serve --http` at the pin (desktop/gbrain.version) and is env-gated,
   so CI never depends on it:
   MEW_BRAIN_LIVE=1 MEW_BRAIN_URL=http://127.0.0.1:3131 MEW_BRAIN_TOKEN=gbrain_… \
     npx vitest run brain-reconcile-live

   The outbox as it ships, over the shipping port (createGbrainHttp), with the
   Map-backed ledger standing in for IndexedDB. What it relies on from gbrain,
   proven here:
   - a page edited in the brain moves updated_at and shows in the feed after
     the cursor;
   - delete_page is soft: get_page and the feed stop showing the page, the
     feed shows it again with include_deleted, and updated_at stays as it was;
   - a put alone leaves a deleted page deleted, and restore_page brings it back.
   delete_page is not a port call (MEW never deletes a page), so this file
   speaks MCP for it, as a person's agent would. */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createGbrainHttp } from '../../adapters/brain/gbrainHttp'
import { RECORD_V, parseRecord } from '../../adapters/brain/records'
import { renderRecord, slugOfRef, stateRecord } from '../../adapters/brain/recordRender'
import { createMemoryOutboxLedger } from '../../adapters/brain/syncStore'
import { refsOf } from '../../domain/memorySync'
import type { MemoryEvent } from '../../domain/types'
import { createBrainOutbox } from '../brainOutbox'
import { setBrainRecords, type BrainAdoption, type BrainSyncDeps } from '../brainSync'

const LIVE = process.env.MEW_BRAIN_LIVE === '1'
const URL_ = (process.env.MEW_BRAIN_URL ?? 'http://localhost:3131').replace(/\/$/, '')
const TOKEN = process.env.MEW_BRAIN_TOKEN ?? ''

/** the smallest MCP client that does the job: one session, tools/call */
function mcp() {
  let session: string | null = null
  let id = 0
  const post = async (body: unknown) => {
    const res = await fetch(`${URL_}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${TOKEN}`,
        ...(session ? { 'Mcp-Session-Id': session } : {}),
      },
      body: JSON.stringify(body),
    })
    session = res.headers.get('mcp-session-id') ?? session
    const text = await res.text()
    const data = text.includes('data:')
      ? text
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trim())
          .join('')
      : text
    return (data ? JSON.parse(data) : {}) as {
      result?: { isError?: boolean; content?: { type: string; text?: string }[] }
    }
  }
  return async (name: string, args: Record<string, unknown>): Promise<string> => {
    if (!session) {
      await post({
        jsonrpc: '2.0',
        id: ++id,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'mew', version: '1.0' },
        },
      })
      await post({ jsonrpc: '2.0', method: 'notifications/initialized' })
    }
    const rpc = await post({
      jsonrpc: '2.0',
      id: ++id,
      method: 'tools/call',
      params: { name, arguments: args },
    })
    return rpc.result?.content?.find((c) => c.type === 'text')?.text ?? ''
  }
}

describe.skipIf(!LIVE)('the reconcile, live on the pinned gbrain', () => {
  /* run-unique names, so every run writes fresh pages */
  const run = Date.now().toString(36)
  const port = createGbrainHttp({ url: () => URL_, token: () => TOKEN, enabled: () => true })
  const call = mcp()
  const calls: string[] = []
  const brain: BrainSyncDeps['brain'] = {
    putRecord: async (page) => {
      calls.push(`put ${page.slug}`)
      await port.putRecord(page)
    },
    getPage: (slug) => port.getPage(slug),
    listChanged: (after, opts) => port.listChanged(after, opts),
    restorePage: async (slug) => {
      calls.push(`restore ${slug}`)
      await port.restorePage(slug)
    },
  }
  let memory: MemoryEvent[] = []
  const disk = new Map<string, MemoryEvent>()
  const ledger = createMemoryOutboxLedger({ memory: disk })
  const adoptions: BrainAdoption[] = []
  /* what the store's adoptBrainRecords does with the rows */
  const adopt = (batch: BrainAdoption) => {
    adoptions.push(batch)
    const gone = new Set([...batch.del, ...batch.put.map((e) => e.id)])
    memory = [...memory.filter((e) => !gone.has(e.id)), ...batch.put].sort((a, b) => a.ts - b.ts)
  }
  /* a launch: a new outbox over the same ledger, which sweeps the feed once */
  const launch = () =>
    createBrainOutbox({
      openLedger: () => ledger,
      brain,
      brainKey: () => `endpoint:${URL_}`,
      brainOn: () => true,
      link: () => URL_,
      memory: () => memory,
      ready: () => true,
      now: () => Date.now(),
      adopt,
    })
  let outbox = launch()
  const pref: MemoryEvent = {
    id: `${run}-gym`,
    ts: Date.now(),
    kind: 'preference',
    dayKey: '2026-12-29',
    pref: { kind: 'time-default', match: `gym ${run}`, value: 'starts 07:00', stated: 'gym at 7' },
  }
  let slug = ''
  const pageOn = async (s: string) => {
    const got = await port.getPage(s)
    return got?.body ? parseRecord(got.body) : null
  }
  const ours = (b: BrainAdoption) => b.put.filter((e) => e.pref?.match === pref.pref!.match)

  beforeAll(async () => {
    setBrainRecords(true)
    /* the brain MEW has moved into (S6 writes this) */
    await port.putRecord(
      renderRecord({
        rec: 'meta',
        format: RECORD_V,
        brainId: `live-${run}`,
        migratedAt: Date.now(),
      })
    )
    /* a launch's first sync reads mew/meta; pages go to a brain once it has
       (MEMORY S6) */
    await outbox.reconcile()
  })
  afterAll(() => setBrainRecords(false))

  it('a rule told here lands, and the first sweep takes it as it is', async () => {
    /* beside what the first sync took from other runs: a page this device
       landed and holds no row for reads as one it let go */
    memory = [...memory, pref]
    await outbox.save([pref])
    await outbox.drain(true)
    slug = slugOfRef(refsOf([pref])[0], await ledger.deviceId())
    expect(await pageOn(slug)).toMatchObject({ status: 'active', event: { id: pref.id } })

    await outbox.reconcile()
    expect(adoptions.flatMap(ours)).toEqual([])
    console.log(`ok ${slug} landed; the sweep read ${adoptions.length} batch(es) from other runs`)
  }, 120_000)

  it('an edit made in gbrain is adopted on the next sync, dated by when the brain stored it', async () => {
    const device = await ledger.deviceId()
    /* the page as the brain holds it, 07:00 changed to 08:00 by hand */
    const held = (await port.getPage(slug))!.body!
    const page = renderRecord(stateRecord({ ...pref, by: device }, device)!)
    await port.putRecord({ ...page, body: held.replaceAll('starts 07:00', 'starts 08:00') })
    const editedAt = Date.parse((await port.getPage(slug))!.updatedAt!)
    const before = adoptions.length

    await outbox.reconcile()
    const got = adoptions.slice(before).flatMap(ours)
    expect(got).toEqual([
      {
        ...pref,
        id: `${pref.id}~${editedAt.toString(36)}`,
        ts: editedAt,
        by: device,
        pref: { ...pref.pref, value: 'starts 08:00' },
      },
    ])
    expect(adoptions.at(-1)!.receipt).toContain(`gym ${run} → starts 08:00`)

    /* the page goes back as MEW writes it, with the edit's time */
    await outbox.drain(true)
    expect(await pageOn(slug)).toMatchObject({
      status: 'active',
      ts: editedAt,
      event: { id: got[0].id, pref: { value: 'starts 08:00' } },
    })
    console.log(`ok ${slug} edited in the brain at ${new Date(editedAt).toISOString()}, adopted`)
  }, 120_000)

  it('a soft delete moves no updated_at and shows only with include_deleted', async () => {
    const live = await port.getPage(slug)
    const { cursor } = await port.listChanged(live!.updatedAt)
    console.log('delete_page', await call('delete_page', { slug }))

    expect(await port.getPage(slug)).toBeNull()
    const after = await port.listChanged(cursor ?? undefined)
    expect(after.pages.map((p) => p.slug)).not.toContain(slug)
    const all = await port.listChanged(undefined, { includeDeleted: true })
    const mine = all.pages.find((p) => p.slug === slug)!
    expect(mine.updatedAt).toBe(live!.updatedAt)
    expect(mine.deletedAt).not.toBeNull()
    console.log(`ok ${slug} deleted at ${mine.deletedAt}, updated_at still ${mine.updatedAt}`)
  }, 120_000)

  it('the next launch reads the delete as a forget, and undo restores the page before its put', async () => {
    const before = adoptions.length
    outbox = launch()
    await outbox.reconcile()
    const forgot = adoptions.slice(before).flatMap(ours)
    expect(forgot).toMatchObject([{ kind: 'forgotten_pref', pref: { match: `gym ${run}` } }])
    expect(adoptions.at(-1)!.receipt).toContain('whose page was deleted there')

    /* "undo that": the forget's row goes, the rule is live again */
    memory = memory.filter((e) => e.id !== forgot[0].id)
    calls.length = 0
    await outbox.remove([forgot[0].id])
    await outbox.drain(true)
    expect(calls, calls.join(', ')).toEqual([`restore ${slug}`, `put ${slug}`])
    expect(await pageOn(slug)).toMatchObject({
      status: 'active',
      event: { pref: { value: 'starts 08:00' } },
    })
    console.log(`ok ${slug} forgotten on launch, then restored and sent: ${calls.join(', ')}`)
  }, 120_000)

  it("a restore puts the backup's rule on the brain, over the brain's newer page", async () => {
    expect(await pageOn(slug)).toMatchObject({ event: { pref: { value: 'starts 08:00' } } })
    /* the backup holds the rule as first told, 07:00: the restore replaces
       the local copy with it */
    memory = [pref]
    disk.clear()
    disk.set(pref.id, pref)
    const before = adoptions.length
    await outbox.restored()

    expect(adoptions.slice(before).flatMap(ours)).toEqual([])
    expect(await pageOn(slug)).toMatchObject({
      status: 'active',
      event: { id: pref.id, pref: { value: 'starts 07:00' } },
    })
    /* and the next sync agrees */
    await outbox.reconcile()
    expect(adoptions.slice(before).flatMap(ours)).toEqual([])
    console.log(`ok ${slug} restored to 07:00 over the brain's 08:00`)
  }, 120_000)

  it('a put-back returns the brain to how it stood before the restore, and the next sync agrees (MEMORY S6b)', async () => {
    const key = `endpoint:${URL_}`
    const device = await ledger.deviceId()
    const told = (name: string, value: string): MemoryEvent => ({
      ...pref,
      id: `${run}-${name}`,
      ts: Date.now(),
      pref: { kind: 'time-default', match: `${name} ${run}`, value, stated: '' },
    })
    const slugOf = (e: MemoryEvent) => slugOfRef(refsOf([e])[0], device)
    /* before the restore: gym at 07:00 (as above) and swim told here, landed */
    const swim = told('swim', 'starts 06:00')
    memory = [...memory, swim]
    await outbox.save([swim])
    await outbox.drain(true)
    const before = [...memory]
    const was = await outbox.times()
    const then = { gym: await pageOn(slug), swim: await pageOn(slugOf(swim)) }
    expect(then.gym).toMatchObject({ status: 'active', event: { pref: { value: 'starts 07:00' } } })
    expect(then.swim).toMatchObject({ status: 'active', event: { id: swim.id } })

    /* the backup: gym at 09:00, piano, no swim */
    const piano = told('piano', 'starts 18:00')
    const gymThen: MemoryEvent = { ...pref, pref: { ...pref.pref!, value: 'starts 09:00' } }
    memory = [gymThen, piano]
    disk.clear()
    for (const e of memory) disk.set(e.id, e)
    calls.length = 0
    await outbox.restored()
    expect(await pageOn(slug)).toMatchObject({ event: { pref: { value: 'starts 09:00' } } })
    expect(await pageOn(slugOf(piano))).toMatchObject({ status: 'active' })
    const restoreCalls = calls.filter((c) => c.includes(run)).join(', ')

    /* put it back: plan, the snapshot's import, then the ledger and the send */
    calls.length = 0
    await outbox.planPutBack(`live-${run}`, before, was)
    memory = before
    disk.clear()
    for (const e of before) disk.set(e.id, e)
    await outbox.putBackImported()
    await outbox.finishPutBack()
    const putBackCalls = calls.filter((c) => c.includes(run)).join(', ')

    expect(await pageOn(slug)).toEqual(then.gym)
    expect(await pageOn(slugOf(swim))).toMatchObject({ status: 'active', event: { id: swim.id } })
    expect(await pageOn(slugOf(piano))).toMatchObject({ rec: 'preference', status: 'retired' })
    expect(await ledger.dirty(key)).toEqual([])

    /* the next sync, and the next launch, take nothing the backup brought */
    const seen = adoptions.length
    await outbox.reconcile()
    outbox = launch()
    await outbox.reconcile()
    const taken = adoptions
      .slice(seen)
      .flatMap((b) => b.put)
      .filter((e) => e.id === piano.id || e.pref?.value === 'starts 09:00')
    expect(taken).toEqual([])
    expect(
      memory.filter((e) => e.id.startsWith(run)).map((e) => `${e.id} ${e.pref?.value}`)
    ).toEqual([`${pref.id} starts 07:00`, `${swim.id} starts 06:00`])
    console.log(`ok restored: ${restoreCalls}`)
    console.log(`ok put back: ${putBackCalls}`)
    console.log(
      `ok ${slug} reads 07:00 again, ${slugOf(swim)} active, ${slugOf(piano)} retired; the next sync and launch took nothing the backup brought`
    )
  }, 180_000)

  it('restore_page on a live page and on an absent one resolves', async () => {
    await port.restorePage(slug)
    await port.restorePage(`pref/absent-${run}`)
    console.log('ok restorePage resolves on a live page and on an absent one')
  }, 60_000)
})
