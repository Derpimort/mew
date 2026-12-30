/* Live proof for the move (MEMORY S6), and the runner that moves a copied
   profile. It needs a running `gbrain serve --http` at the pin
   (desktop/gbrain.version) whose brain has no mew/meta, and is env-gated, so
   CI never depends on it.

   The proof: a rulebook written the way rc1 wrote it (the port's ingest),
   and a local copy from before origins. The move runs as it ships, over the
   shipping port, with the Map-backed ledger standing in for IndexedDB; the
   brain stops answering at call MEW_MOVE_STOP_AT (12 unless set), and a
   fresh launch over the same ledger finishes the move.
     MEW_BRAIN_LIVE=1 MEW_BRAIN_URL=http://127.0.0.1:3142 MEW_BRAIN_TOKEN=gbrain_… \
       npx vitest run brain-migrate-live --reporter=verbose

   A copied profile: the local copy is a MEW backup file (Settings → Backup
   & restore → download, or the desktop's Documents/MEW/mew-backup.json),
   and the brain is a COPY of the brain it moves into, served by the pinned
   gbrain. For the desktop's own brain: quit MEW, copy its brain home (the
   `brain` folder in MEW's app data folder) somewhere new, then, with
   GBRAIN_HOME set to the copy,
   `gbrain auth create mew-check --takes-holders world` for a token and
   `gbrain serve --http --port 3142 --suppress-bootstrap-token`. The original
   is never touched: this writes only to the copy, and reads the backup file.
     MEW_BRAIN_LIVE=1 MEW_PROFILE_BACKUP=/path/to/mew-backup.json \
       MEW_BRAIN_URL=http://127.0.0.1:3142 MEW_BRAIN_TOKEN=gbrain_… \
       [MEW_MOVE_STOP_AT=<n>] npx vitest run brain-migrate-live --reporter=verbose
   It prints what moved, what it took from the brain and any page it left as
   it was, and fails if mew/meta is not written last or a page that landed
   does not read back as it was sent. */

import { readFileSync } from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createGbrainHttp } from '../../adapters/brain/gbrainHttp'
import { META_SLUG, RECORD_V, parseRecord } from '../../adapters/brain/records'
import { recordHash, slugOfRef, stateKey, stateSlug } from '../../adapters/brain/recordRender'
import { learnedRulePage, prefPage } from '../../adapters/brain/senses'
import { createMemoryOutboxLedger } from '../../adapters/brain/syncStore'
import { isStateRef, refsOf } from '../../domain/memorySync'
import type { LearnedRule } from '../../domain/prefs'
import type { MemoryEvent, PrefPayload } from '../../domain/types'
import { dayKey } from '../../domain/time'
import { createBrainOutbox } from '../brainOutbox'
import {
  setBrainRecords,
  type BrainAdoption,
  type BrainMove,
  type BrainSyncDeps,
} from '../brainSync'

const LIVE = process.env.MEW_BRAIN_LIVE === '1'
const URL_ = (process.env.MEW_BRAIN_URL ?? 'http://localhost:3131').replace(/\/$/, '')
const TOKEN = process.env.MEW_BRAIN_TOKEN ?? ''
const PROFILE = process.env.MEW_PROFILE_BACKUP ?? ''
const STOP_AT = Number(process.env.MEW_MOVE_STOP_AT || (PROFILE ? NaN : 12))

describe.skipIf(!LIVE)('the move, live on the pinned gbrain', () => {
  const port = createGbrainHttp({ url: () => URL_, token: () => TOKEN, enabled: () => true })
  const KEY = `endpoint:${URL_}`
  /* the safety backup and every write to the brain, in order */
  const writes: string[] = []
  /* the brain as one launch sees it: from its `stopAt`th call on it does
     not answer, so a stopped launch's retries never reach the brain */
  const brainFor = (stopAt: number): BrainSyncDeps['brain'] => {
    let asked = 0
    const answer = () => {
      if (asked++ >= stopAt) throw new Error('the brain is not answering')
    }
    return {
      putRecord: async (page) => {
        answer()
        writes.push(`put ${page.slug}`)
        await port.putRecord(page)
      },
      getPage: async (slug) => {
        answer()
        return port.getPage(slug)
      },
      listChanged: async (after, opts) => {
        answer()
        return port.listChanged(after, opts)
      },
      restorePage: async (slug) => {
        answer()
        writes.push(`restore ${slug}`)
        await port.restorePage(slug)
      },
    }
  }

  /* run-unique names, so the proof never meets an earlier run's rules */
  const run = Date.now().toString(36)
  const T0 = Date.now() - 3 * 86_400_000
  const YESTERDAY = Date.now() - 86_400_000
  const GYM: PrefPayload = {
    kind: 'time-default',
    match: `gym ${run}`,
    value: 'starts 07:00',
    stated: 'gym at 7',
  }
  const SWIM: PrefPayload = {
    kind: 'time-default',
    match: `swim ${run}`,
    value: 'starts 06:00',
    stated: 'swim at 6',
  }
  const PIANO: PrefPayload = {
    kind: 'time-default',
    match: `piano ${run}`,
    value: 'starts 18:00',
    stated: 'piano at 6pm',
  }
  const STANDUP: LearnedRule = { match: `standup ${run}`, durationMin: 15 }
  /* an rc1 build named this rule's page by a slug this build no longer uses */
  const CAFE: LearnedRule = { match: `café run ${run}`, durationMin: 20 }
  const day = (ms: number) => dayKey(new Date(ms))
  const fixture = (): MemoryEvent[] => [
    { id: `${run}-gym`, ts: T0, kind: 'preference', dayKey: day(T0), pref: GYM },
    { id: `${run}-swim`, ts: T0, kind: 'preference', dayKey: day(T0), pref: SWIM },
    /* let go here after the brain last saw the rule */
    {
      id: `${run}-swim-let-go`,
      ts: YESTERDAY,
      kind: 'forgotten_pref',
      dayKey: day(YESTERDAY),
      pref: { kind: 'time-default', match: SWIM.match, value: '', stated: '' },
    },
    { id: `${run}-standup`, ts: T0, kind: 'learned_rule', dayKey: day(T0), rule: STANDUP },
    { id: `${run}-cafe`, ts: T0, kind: 'learned_rule', dayKey: day(T0), rule: CAFE },
    {
      id: `${run}-done`,
      ts: YESTERDAY,
      kind: 'completed',
      dayKey: day(YESTERDAY),
      title: 'Standup',
    } as MemoryEvent,
  ]

  /* the local copy, as the store holds it */
  let memory: MemoryEvent[] = PROFILE
    ? ((JSON.parse(readFileSync(PROFILE, 'utf8')) as { memory?: MemoryEvent[] }).memory ?? [])
    : fixture()
  const had = new Set(memory.map((e) => e.id))
  const disk = new Map(memory.map((e) => [e.id, e]))
  const ledger = createMemoryOutboxLedger({ memory: disk })
  const adoptions: BrainAdoption[] = []
  const moves: BrainMove[] = []
  /* what the store's adoptBrainRecords does with the rows */
  const adopt = (batch: BrainAdoption) => {
    adoptions.push(batch)
    const gone = new Set([...batch.del, ...batch.put.map((e) => e.id)])
    memory = [...memory.filter((e) => !gone.has(e.id)), ...batch.put].sort((a, b) => a.ts - b.ts)
    /* the move's stamp: only rows still held take this device's id */
    const stamp = batch.stamp
    if (stamp)
      memory = memory.map((e) => (stamp.ids.includes(e.id) && !e.by ? { ...e, by: stamp.by } : e))
  }
  /* a launch: a new outbox over the same ledger */
  const launch = (stopAt = Number.POSITIVE_INFINITY) =>
    createBrainOutbox({
      openLedger: () => ledger,
      brain: brainFor(stopAt),
      brainKey: () => KEY,
      brainOn: () => true,
      link: () => URL_,
      memory: () => memory,
      ready: () => true,
      now: () => Date.now(),
      adopt,
      /* the copy from before the move: the fixture, or the backup file
         itself, which nothing here writes to */
      safetyBackup: async () => {
        if (!writes.includes('safety backup')) writes.push('safety backup')
        return true
      },
      movedIn: (move) => moves.push(move),
    })
  const read = async (slug: string) => {
    const p = await port.getPage(slug)
    return p?.body ? parseRecord(p.body) : null
  }

  beforeAll(async () => {
    setBrainRecords(true)
    if (await read(META_SLUG))
      throw new Error(
        `${URL_} already holds mew/meta: the move runs only into a brain MEW has not moved into`
      )
    if (PROFILE) return
    /* the rulebook an rc1 MEW wrote, the way it wrote it; piano was told on
       another device */
    for (const page of [
      prefPage(GYM),
      prefPage(SWIM),
      prefPage(PIANO),
      learnedRulePage(STANDUP),
      learnedRulePage(CAFE),
    ])
      await port.ingest(page)
    /* the brain stamps a page with its own clock, so swim is let go here
       just after the brain last saw it, as when it was let go with the
       brain off */
    const seen = Date.parse((await port.getPage(prefPage(SWIM).slug))!.updatedAt!)
    const letGo = { ...disk.get(`${run}-swim-let-go`)!, ts: Math.max(Date.now(), seen + 1000) }
    disk.set(letGo.id, letGo)
    memory = memory.map((e) => (e.id === letGo.id ? letGo : e))
  }, 120_000)
  afterAll(() => setBrainRecords(false))

  it('stopped partway, a fresh launch finishes the move, and mew/meta is written last', async () => {
    if (Number.isFinite(STOP_AT)) {
      await launch(STOP_AT).reconcile()
      expect(await read(META_SLUG)).toBeNull()
      console.log(
        `ok the brain stopped answering at call ${STOP_AT}, after ${writes.length - 1} write(s); no mew/meta yet`
      )
    }
    await launch().reconcile()

    /* the way back first, then every page, then mew/meta, once */
    expect(writes[0]).toBe('safety backup')
    expect(writes.at(-1)).toBe(`put ${META_SLUG}`)
    expect(writes.filter((w) => w === `put ${META_SLUG}`)).toHaveLength(1)
    expect(await read(META_SLUG)).toMatchObject({ rec: 'meta', format: RECORD_V })
    expect(moves).toHaveLength(1)

    /* every page that landed reads back as it was sent, and nothing waits */
    expect(await ledger.dirty(KEY)).toEqual([])
    const base = await ledger.base(KEY)
    /* (a page that does not read as a record is left as it is, and noted) */
    const landed = base.filter((b) => !b.deleted && !b.held)
    for (const b of landed) {
      const got = await port.getPage(b.slug)
      expect(got?.body ? recordHash(got.body) : null, b.slug).toBe(b.hash)
    }
    /* every page this device's copy holds has landed */
    const device = await ledger.deviceId()
    const slugs = new Set(base.map((b) => b.slug))
    for (const ref of refsOf(memory)) expect(slugs, ref.rec).toContain(slugOfRef(ref, device))

    const took = adoptions.flatMap((a) => a.put).filter((e) => !had.has(e.id))
    const notes = adoptions.flatMap((a) => a.notes ?? [])
    const kinds = new Map<string, number>()
    for (const e of took) kinds.set(e.kind, (kinds.get(e.kind) ?? 0) + 1)
    console.log(
      `ok moved in: ${moves[0].rules} rule(s) and ${moves[0].days} page(s) of history; ` +
        `${landed.length} page(s) read back as sent; ${writes.length - 1} write(s) in all`
    )
    console.log(
      `ok taken from the brain: ${took.length} row(s)` +
        (kinds.size ? ` (${[...kinds].map(([k, n]) => `${n} ${k}`).join(', ')})` : '')
    )
    console.log(`ok left as the brain holds them: ${notes.length} page(s)`)
    for (const n of notes) console.log(`note ${n}`)
  }, 600_000)

  it.skipIf(!!PROFILE)(
    'an rc1 rulebook is upgraded in place, a newer forget here wins, and the older slug goes retired',
    async () => {
      const me = await ledger.deviceId()
      const prefSlug = (p: PrefPayload) =>
        stateSlug('preference', stateKey({ kind: 'preference', pref: p } as MemoryEvent)!)
      const ruleSlug = (r: LearnedRule) => stateSlug('learned_rule', r.match)

      /* the rc1 pages, in place */
      expect(prefPage(GYM).slug).toBe(prefSlug(GYM))
      expect(await read(prefSlug(GYM))).toMatchObject({
        rec: 'preference',
        status: 'active',
        by: me,
        event: { id: `${run}-gym`, pref: GYM },
      })
      expect(await read(ruleSlug(STANDUP))).toMatchObject({
        rec: 'learned_rule',
        status: 'active',
        event: { id: `${run}-standup`, rule: STANDUP },
      })
      /* let go here after the brain last saw it: the forget wins */
      expect(await read(prefSlug(SWIM))).toMatchObject({
        status: 'retired',
        event: { id: `${run}-swim-let-go` },
      })
      /* the rule only the brain held is taken as it is */
      const piano = memory.find((e) => e.pref?.match === PIANO.match)!
      expect(piano).toMatchObject({ by: me, pref: PIANO })
      expect(await read(prefSlug(PIANO))).toMatchObject({
        status: 'active',
        event: { id: piano.id },
      })
      /* the rule under the older slug has its own page; the old one retired */
      expect(learnedRulePage(CAFE).slug).not.toBe(ruleSlug(CAFE))
      expect(await read(ruleSlug(CAFE))).toMatchObject({
        status: 'active',
        event: { id: `${run}-cafe` },
      })
      expect(await read(learnedRulePage(CAFE).slug)).toMatchObject({
        rec: 'learned_rule',
        status: 'retired',
        key: CAFE.match,
      })
      /* rows from before origins carry this device's id from now on */
      for (const e of memory) expect(e.by, e.id).toBe(me)
      const days = refsOf(memory).filter((r) => !isStateRef(r))
      expect(days).toHaveLength(1)
      expect(await read(slugOfRef(days[0], me))).toMatchObject({
        rec: 'events',
        by: me,
        events: [{ id: `${run}-done`, by: me }],
      })
      console.log(
        `ok ${prefSlug(GYM)} upgraded in place; ${prefSlug(SWIM)} retired by the newer forget; ` +
          `${prefSlug(PIANO)} taken from the brain; ${learnedRulePage(CAFE).slug} retired for ${ruleSlug(CAFE)}`
      )
    },
    120_000
  )
})
