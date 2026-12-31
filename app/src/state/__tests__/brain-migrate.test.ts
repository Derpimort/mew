/* MEMORY S6, through the REAL store: the move into a brain with no mew/meta.

   The profile is one an older MEW (rc1) left: rows from before origins (no
   `by`), a rule let go here after the brain last saw it, a day of history,
   and a rulebook in the brain written the rc1 way (fenced payloads, the "let
   go" line), one rule of which only the brain holds and one whose match an
   rc1 build put under an older slug.

   The seams are brain-reconcile's: storage is the shared in-memory fake, the
   ledger is the Map-backed OutboxLedger over the same memory map, and the
   brain fake keeps pages the way the pinned gbrain does (the feed lists one
   tag, mew-record unless asked for another; an identical put is skipped; a
   delete is soft and hides the page unless deleted pages are asked for; a
   put into a deleted page leaves it deleted; a restore brings it back). Every call to it is counted, so a test can make the brain stop
   answering at any one of them. */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage, BrainRecordPage } from '../../adapters/brain/types'
import { META_SLUG, RECORD_V, parseRecord } from '../../adapters/brain/records'
import { renderRecord, slugOfRef, stateKey, stateSlug } from '../../adapters/brain/recordRender'
import { learnedRulePage, prefPage } from '../../adapters/brain/senses'
import type { DirtyRow } from '../../adapters/brain/syncStore'
import { RECONCILE_EVERY_MS } from '../../domain/memorySync'
import type { LearnedRule } from '../../domain/prefs'
import type { MemoryEvent, PrefPayload } from '../../domain/types'
import { addDaysKey, dayKey } from '../../domain/time'
import {
  aiAdapterMock,
  brainMock,
  clearTimersKeepClock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

const h = vi.hoisted(() => ({
  dirty: new Map<string, DirtyRow>(),
  base: new Map<string, { brainKey: string; slug: string; hash: string }>(),
  kv: new Map<string, unknown>(),
  /* the brain: slug → page, with its tags and the server's own times (ms) */
  pages: new Map<
    string,
    { body: string; tags: string[]; updatedAt: number; deletedAt: number | null }
  >(),
  stamp: 0,
  /* the safety backup and every write to the brain, in order */
  calls: [] as string[],
  /* every call the brain was asked, answered or not */
  asked: 0,
  /* from this call on, the brain does not answer */
  failFrom: Number.POSITIVE_INFINITY,
  /* the brain never answers at all */
  silent: false,
  tauri: true,
  /* what writing the safety backup comes to: kept, could not, or no disk */
  safetyKept: true as boolean | null,
  safety: null as string | null,
  /* the move waits here once: after its ledger write ('adopt'), or at the
     put of this slug; `go` lets it on */
  holdAt: null as string | null,
  go: null as (() => void) | null,
  /* DS-1: mew-backup.json on disk, the copies kept from it, and how many
     backups were written */
  backup: null as string | null,
  kept: [] as string[],
  backups: 0,
  /* the on-close hooks (the store's backup flush among them) */
  closeFlush: [] as { dirty: () => boolean; flush: () => Promise<void> }[],
}))
/* a kept copy by its file name (keepBackup's names below), or undefined for
   mew-backup.json itself */
const keptAt = (file: string) => {
  const n = /^mew-backup-kept-2026-06-10(?:-(\d+))?\.json$/.exec(file)
  return n ? (h.kept[Number(n[1] ?? 1) - 1] ?? null) : undefined
}
/* the move reaches the hold, and waits there until the test lets it on */
const holdHere = (at: string) => {
  if (h.holdAt !== at) return
  h.holdAt = null
  return new Promise<void>((resolve) => (h.go = resolve))
}

/* a backup holds memory (the shape exportJson writes) */
vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  return {
    ...real,
    createDexieStorage: () => ({
      ...real.createDexieStorage(),
      exportJson: async () => JSON.stringify({ memory: [...fakeDb.memory.values()] }),
      /* DS-1: a restore brings the backup's blocks and memory back */
      importJson: async (json: string) => {
        const state = JSON.parse(json)
        fakeDb.reset()
        for (const b of state.blocks ?? []) fakeDb.blocks.set(b.id, b)
        for (const e of state.memory ?? []) fakeDb.memory.set(e.id, e)
        fakeDb.settings = state.settings ?? null
      },
    }),
  }
})
vi.mock('../../adapters/brain/syncStore', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../adapters/brain/syncStore')>()
  return {
    ...real,
    createDexieOutboxLedger: () => {
      const ledger = real.createMemoryOutboxLedger({
        memory: fakeDb.memory as Map<string, MemoryEvent>,
        dirty: h.dirty,
        base: h.base,
        kv: h.kv,
      })
      /* a transaction is written before its promise resolves */
      return {
        ...ledger,
        async adopt(batch: Parameters<typeof ledger.adopt>[0]) {
          await ledger.adopt(batch)
          await holdHere('adopt')
        },
      }
    },
  }
})
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  isTauri: () => h.tauri,
  safetyBackupPath: () => 'Documents/MEW/mew-backup-before-brain.json',
  /* the first copy written is the one kept */
  writeSafetyBackup: async (json: () => Promise<string>) => {
    if (!h.tauri) return null
    h.calls.push('safety backup')
    if (h.safetyKept === true) h.safety ??= await json()
    return h.safetyKept
  },
  registerCloseFlush: (dirty: () => boolean, flush: () => Promise<void>) => {
    h.closeFlush.push({ dirty, flush })
  },
  /* DS-1: one disk for the backup, and the copies kept from it by name */
  readBackup: async (file = 'mew-backup.json') => keptAt(file) ?? h.backup,
  hasBackup: async (file = 'mew-backup.json') => (keptAt(file) ?? h.backup) !== null,
  latestBackupDate: async () => '2026-06-08',
  backupPath: (file = 'mew-backup.json') => `Documents/MEW/${file}`,
  writeBackup: async (json: string) => {
    h.backup = json
    h.backups++
  },
  keepBackup: async (json: string) => {
    h.kept.push(json)
    return `Documents/MEW/mew-backup-kept-2026-06-10${h.kept.length > 1 ? `-${h.kept.length}` : ''}.json`
  },
}))
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => {
  /* the server's clock: never twice the same instant */
  const now = () => (h.stamp = Math.max(Date.now(), h.stamp + 1))
  const iso = (ms: number) => new Date(ms).toISOString()
  const answer = async () => {
    if (h.silent) await new Promise(() => {})
    if (h.asked++ >= h.failFrom) throw new Error('the brain is not answering')
  }
  return {
    createGbrainHttp: (cfg: { enabled: () => boolean }) => ({
      ...brainMock().createGbrainHttp(),
      async putRecord(page: BrainRecordPage) {
        await answer()
        if (!cfg.enabled()) throw new Error('brain is not enabled')
        await holdHere(page.slug)
        h.calls.push(`put ${page.slug}`)
        const was = h.pages.get(page.slug)
        if (was?.body === page.body) return
        h.pages.set(page.slug, {
          body: page.body,
          tags: page.tags,
          updatedAt: now(),
          deletedAt: was?.deletedAt ?? null,
        })
      },
      async getPage(slug: string): Promise<BrainPage | null> {
        await answer()
        const p = h.pages.get(slug)
        if (!p || p.deletedAt !== null) return null
        return { slug, body: p.body, updatedAt: iso(p.updatedAt) }
      },
      /* the port lists one tag, records unless told otherwise */
      async listChanged(after?: string, opts?: { includeDeleted?: boolean; tag?: string }) {
        await answer()
        const since = after ? Date.parse(after) - 60_000 : Number.NEGATIVE_INFINITY
        const tag = opts?.tag ?? 'mew-record'
        const pages = [...h.pages.entries()]
          .filter(
            ([, p]) =>
              p.tags.includes(tag) &&
              p.updatedAt > since &&
              (opts?.includeDeleted || p.deletedAt === null)
          )
          .sort(([, a], [, b]) => a.updatedAt - b.updatedAt)
          .map(([slug, p]) => ({
            slug,
            updatedAt: iso(p.updatedAt),
            deletedAt: p.deletedAt === null ? null : iso(p.deletedAt),
          }))
        const last = pages.at(-1)?.updatedAt
        const cursor = !after ? (last ?? null) : !last || last < after ? after : last
        return { pages, cursor }
      },
      async restorePage(slug: string) {
        await answer()
        h.calls.push(`restore ${slug}`)
        const p = h.pages.get(slug)
        if (p && p.deletedAt !== null) Object.assign(p, { deletedAt: null, updatedAt: now() })
      },
    }),
  }
})
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { activePrefsFrom, useMew } from '../store'
import { isSeedRow } from '../../domain/seedRow'
import { untouchedSeed } from '../seedPrint'
import { setSidecarBrain } from '../../adapters/brain/sidecar'
import { brainRecordsStatus } from '../brainSync'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
const DAY = 86_400_000
const BRAIN = 'http://brain.example.test:3131'
const TOMORROW = addDaysKey(dayKey(WED), 1)
const REVIEW = {
  id: 'b1',
  title: 'Weekly review',
  dayKey: dayKey(WED),
  startMin: 14 * 60,
  endMin: 15 * 60,
  tag: 'work',
  status: 'open',
  kind: 'block',
}

/* ── the rc1 profile ─────────────────────────────────────────────────── */

const T0 = WED.getTime() - 3 * DAY
const YESTERDAY = WED.getTime() - DAY
const GYM: PrefPayload = {
  kind: 'time-default',
  match: 'gym',
  value: 'starts 07:00',
  stated: 'gym is always at 7am',
}
const SWIM: PrefPayload = {
  kind: 'time-default',
  match: 'swim',
  value: 'starts 06:00',
  stated: 'swim is at 6am',
}
const PIANO: PrefPayload = {
  kind: 'time-default',
  match: 'piano',
  value: 'starts 18:00',
  stated: 'piano is at 6pm',
}
const STANDUP: LearnedRule = { match: 'standup', durationMin: 15 }
/* an rc1 build named this rule's page by a slug this build no longer uses */
const CAFE: LearnedRule = { match: 'café run', durationMin: 20 }

const legacy = (): MemoryEvent[] => [
  { id: 'p-gym', ts: T0, kind: 'preference', dayKey: dayKey(new Date(T0)), pref: GYM },
  { id: 'p-swim', ts: T0, kind: 'preference', dayKey: dayKey(new Date(T0)), pref: SWIM },
  /* let go here after the brain last saw the rule */
  {
    id: 'p-swim-let-go',
    ts: YESTERDAY,
    kind: 'forgotten_pref',
    dayKey: dayKey(new Date(YESTERDAY)),
    pref: { kind: 'time-default', match: 'swim', value: '', stated: '' },
  },
  { id: 'r-standup', ts: T0, kind: 'learned_rule', dayKey: dayKey(new Date(T0)), rule: STANDUP },
  { id: 'r-cafe', ts: T0, kind: 'learned_rule', dayKey: dayKey(new Date(T0)), rule: CAFE },
  {
    id: 'e-done',
    ts: YESTERDAY,
    kind: 'completed',
    dayKey: dayKey(new Date(YESTERDAY)),
    title: 'Standup',
  } as MemoryEvent,
]

/* the rulebook an rc1 MEW wrote, an hour after the rules were told; piano
   was told on another device */
const RC1_AT = T0 + 3_600_000
function plantRc1() {
  for (const page of [
    prefPage(GYM),
    prefPage(SWIM),
    prefPage(PIANO),
    learnedRulePage(STANDUP),
    learnedRulePage(CAFE),
  ])
    h.pages.set(page.slug, {
      body: page.body ?? '',
      tags: page.tags ?? [],
      updatedAt: RC1_AT,
      deletedAt: null,
    })
}

/* ── the store ───────────────────────────────────────────────────────── */

const run = (ms: number) => vi.advanceTimersByTimeAsync(ms)
const settings = (over: Record<string, unknown> = {}) =>
  ({ sustenance: 'off', brainEnabled: true, brainUrl: BRAIN, brainRecords: true, ...over }) as never
const boot = async (memory: MemoryEvent[] = legacy(), over: Record<string, unknown> = {}) => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [REVIEW] as never,
    memory,
    settings: settings(over),
    pristine,
  })
  await run(0)
}
/* the next launch: every timer gone, the store emptied, then hydrated */
const relaunch = async () => {
  clearTimersKeepClock()
  useMew.setState(pristine, true)
  await useMew.getState().hydrate()
  await run(0)
}
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await settle((ms) => vi.advanceTimersByTime(ms))
  await run(0)
}
const device = () => h.kv.get('deviceId') as string
const memory = () => useMew.getState().memory
const onBrain = (slug: string) => {
  const p = h.pages.get(slug)
  return p && p.deletedAt === null ? parseRecord(p.body) : null
}
const mewSaid = (re: RegExp) =>
  useMew.getState().chat.filter((m) => m.role === 'mew' && re.test(m.body))
const placed = (title: RegExp) =>
  useMew.getState().blocks.find((b) => b.dayKey === TOMORROW && title.test(b.title))
const prefSlug = (p: PrefPayload) =>
  stateSlug('preference', stateKey({ kind: 'preference', pref: p } as MemoryEvent)!)
const ruleSlug = (r: LearnedRule) => stateSlug('learned_rule', r.match)
const writes = () => h.calls.filter((c) => !c.startsWith('get '))
const RECEIPT = /^Your memory now lives in your brain/

/* what the brain and the device hold, with the times a retry moves left out:
   each page by what it is, and each row by its id, kind and origin */
function holdings() {
  const pages: Record<string, string> = {}
  for (const [slug, p] of h.pages) {
    if (p.deletedAt !== null) continue
    const r = parseRecord(p.body)
    if (!r) pages[slug] = 'unread'
    else if (r.rec === 'meta') pages[slug] = `meta v${r.format}`
    else if (r.rec === 'preference' || r.rec === 'learned_rule')
      pages[slug] =
        `${r.rec} ${r.status} ${r.key} ${r.event?.id ?? '-'} by ${r.by === device() ? 'me' : r.by}`
    else if (r.rec === 'events' || r.rec === 'weekly_summary')
      pages[slug] = `${r.rec} ${r.period} ${r.events.map((e) => e.id).join(',')}`
    else pages[slug] = r.rec
  }
  const rows = [...(fakeDb.memory as Map<string, MemoryEvent>).values()]
    .map((e) => `${e.id} ${e.kind} by ${e.by === device() ? 'me' : (e.by ?? '-')}`)
    .sort()
  return { pages, rows }
}

/* the outbox loads on first use; a module load is real time, which fake
   timers cannot advance, so it loads once here, as a running app has it */
beforeAll(async () => {
  await import('../brainOutbox')
})
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(WED)
  h.dirty.clear()
  h.base.clear()
  /* the ledger starts empty; the device keeps its id, as the outbox does */
  for (const k of [...h.kv.keys()]) if (k !== 'deviceId') h.kv.delete(k)
  h.pages.clear()
  h.calls.length = 0
  h.stamp = 0
  h.asked = 0
  h.failFrom = Number.POSITIVE_INFINITY
  h.silent = false
  h.tauri = true
  h.safetyKept = true
  h.safety = null
  h.holdAt = null
  h.go = null
  h.backup = null
  h.kept = []
  h.backups = 0
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('MEMORY S6 — the move into a brain with no mew/meta', () => {
  it('old pref/ and rule/ pages already in a brain are upgraded in place, and a newer local forget still wins', async () => {
    /* the rc1 build used this rule's page name; this one keeps the match
       in a hashed slug, so the old page is left behind */
    expect(learnedRulePage(CAFE).slug).not.toBe(ruleSlug(CAFE))
    plantRc1()
    await boot()
    await run(5_000)
    const me = device()

    /* every rule is a record at its own page: the rc1 pages in place */
    expect(prefPage(GYM).slug).toBe(prefSlug(GYM))
    expect(onBrain(prefSlug(GYM))).toMatchObject({
      rec: 'preference',
      status: 'active',
      by: me,
      event: { id: 'p-gym', pref: GYM },
    })
    expect(onBrain(ruleSlug(STANDUP))).toMatchObject({
      rec: 'learned_rule',
      status: 'active',
      event: { id: 'r-standup', rule: STANDUP },
    })
    /* let go here a day after the brain last saw it: the forget wins */
    expect(onBrain(prefSlug(SWIM))).toMatchObject({
      status: 'retired',
      ts: YESTERDAY,
      event: { id: 'p-swim-let-go' },
    })
    expect(activePrefsFrom(memory(), null).map((p) => p.match)).not.toContain('swim')
    /* the rule only the brain held is taken as it is, dated when the brain
       stored it, and placement reads it like any rule told here */
    const piano = memory().find((e) => e.pref?.match === 'piano')!
    expect(piano).toMatchObject({ ts: RC1_AT, by: me, pref: PIANO })
    expect(onBrain(prefSlug(PIANO))).toMatchObject({ status: 'active', event: { id: piano.id } })
    await say('add piano tomorrow')
    expect(placed(/piano/i)?.startMin).toBe(18 * 60)
    /* the rule under the older slug has its own page now; the old one goes
       retired there, so no older build reads it as live */
    expect(onBrain(ruleSlug(CAFE))).toMatchObject({ status: 'active', event: { id: 'r-cafe' } })
    expect(onBrain(learnedRulePage(CAFE).slug)).toMatchObject({
      rec: 'learned_rule',
      status: 'retired',
      key: CAFE.match,
    })
    /* rows from before origins carry this device's id from now on */
    for (const e of memory()) expect(e.by).toBe(me)
    const day = slugOfRef({ rec: 'events', day: dayKey(new Date(YESTERDAY)) }, me)
    expect(onBrain(day)).toMatchObject({
      rec: 'events',
      by: me,
      events: [{ id: 'e-done', by: me }],
    })
  })

  it('meta is written last', async () => {
    plantRc1()
    await boot()
    await run(5_000)

    /* the way back first, then every page, then mew/meta, once */
    const w = writes()
    expect(w[0]).toBe('safety backup')
    expect(w.at(-1)).toBe(`put ${META_SLUG}`)
    expect(w.filter((c) => c === `put ${META_SLUG}`)).toHaveLength(1)
    expect(onBrain(META_SLUG)).toMatchObject({ rec: 'meta', format: RECORD_V })
    /* the safety backup is the local copy from before the move */
    expect(
      JSON.parse(h.safety!)
        .memory.map((e: MemoryEvent) => e.id)
        .sort()
    ).toEqual(
      legacy()
        .map((e) => e.id)
        .sort()
    )
    /* one receipt line */
    expect(mewSaid(RECEIPT).map((m) => m.body)).toEqual([
      'Your memory now lives in your brain: 5 rules and 1 page of history. Every change is saved here first and reaches your brain as soon as it answers. A copy from before the move is in Documents/MEW/mew-backup-before-brain.json; switch this off anytime in Settings.',
    ])
    expect(brainRecordsStatus()).toEqual({ waiting: 0, phase: 'kept' })

    /* a later sync is an ordinary one: nothing moves again */
    const before = writes().length
    await run(RECONCILE_EVERY_MS)
    await relaunch()
    await run(5_000)
    expect(writes().slice(before)).toEqual([])
    expect(mewSaid(RECEIPT)).toHaveLength(1)
  })

  it('interrupted at any page, it resumes and finishes', async () => {
    /* the move, uninterrupted: how many calls it asks of the brain, and
       what it leaves on both sides */
    plantRc1()
    await boot()
    await run(5_000)
    const calls = h.asked
    /* the meta read, the feed, each page read, the old slug let go, each
       page sent and read back, mew/meta and its read-back, the first sync */
    expect(calls).toBeGreaterThanOrEqual(30)
    const done = holdings()
    expect(done.pages[META_SLUG]).toBe(`meta v${RECORD_V}`)

    for (let k = 0; k < calls; k++) {
      h.dirty.clear()
      h.base.clear()
      for (const key of [...h.kv.keys()]) if (key !== 'deviceId') h.kv.delete(key)
      h.pages.clear()
      h.calls.length = 0
      h.asked = 0
      h.safety = null
      plantRc1()
      /* the brain stops answering at call k … */
      h.failFrom = k
      await boot()
      await run(10_000)
      /* … and the next launch finds it again */
      h.failFrom = Number.POSITIVE_INFINITY
      await relaunch()
      await run(10_000)
      expect({ k, ...holdings() }).toEqual({ k, ...done })
      expect(mewSaid(RECEIPT).length, `receipts when stopped at call ${k}`).toBe(1)
      expect(writes()[0], `the first write when stopped at call ${k}`).toBe('safety backup')
    }
  })

  it('a rule let go while the move waits on the brain stays let go, here and there', async () => {
    /* the move waits once its ledger write is in, or at the put that lets
       an older slug go; meanwhile the owner forgets a rule told before origins */
    for (const at of ['adopt', learnedRulePage(CAFE).slug]) {
      h.dirty.clear()
      h.base.clear()
      for (const key of [...h.kv.keys()]) if (key !== 'deviceId') h.kv.delete(key)
      h.pages.clear()
      plantRc1()
      h.holdAt = at
      await boot()
      expect(h.go, at).not.toBeNull()
      useMew.getState().forgetRule(STANDUP.match)
      h.go!()
      await run(10_000)

      expect(
        memory()
          .filter((e) => e.rule?.match === STANDUP.match)
          .map((e) => e.kind),
        at
      ).toEqual(['dismissed_rule'])
      expect([...fakeDb.memory.keys()], at).not.toContain('r-standup')
      expect(onBrain(ruleSlug(STANDUP)), at).toMatchObject({ status: 'dismissed' })
      /* the rest moved as it does: every row carries this device's id */
      for (const e of memory()) expect(e.by, `${at} ${e.id}`).toBe(device())
      expect(onBrain(META_SLUG), at).toMatchObject({ rec: 'meta' })
      h.go = null
    }
  })

  it('switching off loses nothing', async () => {
    plantRc1()
    await boot()
    await run(5_000)
    const moved = holdings()

    /* off: the copy on this device is the record, and nothing in the brain is
       deleted */
    useMew.getState().updateSettings({ brainRecords: false })
    await run(0)
    expect(brainRecordsStatus()).toBeNull()
    const before = writes().length
    await say('remember that yoga is always at 5pm')
    useMew.getState().forgetStandingPref(GYM)
    await run(0)
    await run(RECONCILE_EVERY_MS)
    /* the brain still hears of each rule changed here, as its record (task
       72): the one told goes active and the one let go retired; nothing else
       in it changes */
    expect(writes().slice(before)).toEqual(['put pref/time-default-yoga', `put ${prefSlug(GYM)}`])
    const { 'pref/time-default-yoga': told, ...pages } = holdings().pages
    expect(told).toMatch(/^preference active time-default:yoga /)
    expect(pages).toEqual({
      ...moved.pages,
      [prefSlug(GYM)]: expect.stringMatching(/^preference retired time-default:gym /),
    })
    /* every rule still plans, from this device */
    await say('add piano tomorrow')
    expect(placed(/piano/i)?.startMin).toBe(18 * 60)
    await say('add yoga tomorrow')
    expect(placed(/yoga/i)?.startMin).toBe(17 * 60)

    /* on again: what changed while off goes, and nothing is lost either way */
    useMew.getState().updateSettings({ brainRecords: true })
    await relaunch()
    await run(5_000)
    const yoga = memory().find((e) => e.kind === 'preference' && e.pref?.match === 'yoga')!
    expect(onBrain(prefSlug(yoga.pref!))).toMatchObject({
      status: 'active',
      event: { id: yoga.id },
    })
    expect(onBrain(prefSlug(GYM))).toMatchObject({ status: 'retired' })
    expect(onBrain(prefSlug(PIANO))).toMatchObject({ status: 'active' })
    expect(mewSaid(RECEIPT)).toHaveLength(1)
  })

  it('the week is usable before the brain answers', async () => {
    plantRc1()
    h.silent = true
    await boot()
    await run(60_000)

    /* the move waits on the brain; the week does not */
    expect(onBrain(META_SLUG)).toBeNull()
    expect(writes()).toEqual([])
    await say('add gym tomorrow')
    expect(placed(/gym/i)?.startMin).toBe(7 * 60)
    await say('remember that yoga is always at 5pm')
    expect(activePrefsFrom(memory(), null).map((p) => p.match)).toContain('yoga')
    /* nothing the brain holds is read as a delete meanwhile */
    expect(memory().map((e) => e.id)).toEqual(expect.arrayContaining(legacy().map((e) => e.id)))
  })

  it('a page deleted in the brain is no delete before the move: a live rule is restored there and sent', async () => {
    plantRc1()
    /* someone deleted the gym page in the brain; standup's too, and this
       device lets standup go as well */
    h.pages.get(prefSlug(GYM))!.deletedAt = RC1_AT + 1
    h.pages.get(ruleSlug(STANDUP))!.deletedAt = RC1_AT + 1
    const memory0 = legacy().filter((e) => e.id !== 'r-standup')
    memory0.push({
      id: 'r-standup-let-go',
      ts: YESTERDAY,
      kind: 'dismissed_rule',
      dayKey: dayKey(new Date(YESTERDAY)),
      rule: { match: STANDUP.match },
    } as MemoryEvent)
    await boot(memory0)
    await run(5_000)

    expect(h.calls).toContain(`restore ${prefSlug(GYM)}`)
    expect(onBrain(prefSlug(GYM))).toMatchObject({ status: 'active', event: { id: 'p-gym' } })
    expect(activePrefsFrom(memory(), null).map((p) => p.match)).toContain('gym')
    /* let go on both sides: it stays as the brain has it */
    expect(h.calls).not.toContain(`restore ${ruleSlug(STANDUP)}`)
    expect(onBrain(META_SLUG)).toMatchObject({ rec: 'meta' })
  })

  it('the move waits for its safety backup: nothing is sent without it', async () => {
    plantRc1()
    h.safetyKept = false
    await boot()
    await say('remember that yoga is always at 5pm')
    await run(60_000)
    expect(writes().filter((c) => c !== 'safety backup')).toEqual([])
    expect(brainRecordsStatus()).toMatchObject({ phase: 'moving' })

    /* once it can be written, the move goes */
    h.safetyKept = true
    await relaunch()
    await run(5_000)
    expect(onBrain(META_SLUG)).toMatchObject({ rec: 'meta' })
    expect(writes()[writes().indexOf('safety backup', 1) - 1]).toBe('safety backup')
  })

  it('the web build with no brain makes no call and keeps no backup', async () => {
    h.tauri = false
    plantRc1()
    await boot(legacy(), { brainEnabled: false, brainRecords: undefined })
    await say('remember that yoga is always at 5pm')
    await run(RECONCILE_EVERY_MS)
    expect(h.asked).toBe(0)
    expect(h.calls).toEqual([])
    expect(brainRecordsStatus()).toBeNull()
  })

  it('your own gbrain is asked about once; the answer is the switch', async () => {
    h.tauri = false
    plantRc1()
    await boot(legacy(), { brainRecords: undefined })
    const ask = () =>
      useMew.getState().chat.filter((m) => m.choices?.some((c) => c.id === 'brain-records-yes'))
    expect(ask()).toHaveLength(1)
    expect(ask()[0].body).toBe(
      'Shall your gbrain be where I keep my memory? Every change is saved here first and reaches it as soon as it answers, and you can switch this anytime in Settings.'
    )
    /* until you answer, memory stays on this device */
    await run(5_000)
    expect(h.asked).toBe(0)

    await useMew.getState().pickChoice(ask()[0].id, 'brain-records-yes')
    /* the answer at once … */
    expect(mewSaid(/^Done: your brain keeps my memory/)).toHaveLength(1)
    await run(5_000)
    expect(useMew.getState().settings.brainRecords).toBe(true)
    expect(onBrain(META_SLUG)).toMatchObject({ rec: 'meta' })
    /* … and the move's receipt takes its place: one line after the ask */
    expect(mewSaid(RECEIPT)).toHaveLength(1)
    expect(mewSaid(/^Done: your brain keeps my memory/)).toEqual([])
    const chat = useMew.getState().chat
    expect(chat[chat.indexOf(ask()[0]) + 1].body).toMatch(RECEIPT)
    expect(chat.filter((m) => m.role === 'mew' && /saved here first/.test(m.body))).toHaveLength(2)

    /* asked once: a relaunch asks no more */
    await relaunch()
    expect(ask()).toHaveLength(1)
    expect(mewSaid(RECEIPT)).toHaveLength(1)
  })

  it('your own gbrain, already moved into elsewhere: the answer is the one line', async () => {
    h.tauri = false
    h.pages.set(META_SLUG, {
      body: renderRecord({ rec: 'meta', format: RECORD_V, brainId: 'elsewhere', migratedAt: T0 })
        .body,
      tags: ['mew', 'mew-record'],
      updatedAt: T0,
      deletedAt: null,
    })
    await boot(legacy(), { brainRecords: undefined })
    const ask = useMew
      .getState()
      .chat.find((m) => m.choices?.some((c) => c.id === 'brain-records-yes'))!
    await useMew.getState().pickChoice(ask.id, 'brain-records-yes')
    await run(5_000)
    expect(brainRecordsStatus()).toMatchObject({ phase: 'kept' })
    expect(mewSaid(RECEIPT)).toEqual([])
    expect(mewSaid(/^Done: your brain keeps my memory/)).toHaveLength(1)
  })
})

describe('DS-1: a seeded boot and the built-in brain, moved into already or not yet', () => {
  /* a webview data reset leaves the desktop's own brain as it is: it holds the
     owner's memory, written by the device that was here before */
  const OWNER_DAY = dayKey(new Date(YESTERDAY))
  const theirs = {
    id: 'e-theirs',
    ts: YESTERDAY,
    kind: 'completed',
    dayKey: OWNER_DAY,
    title: 'Standup',
    by: 'd-before',
  } as MemoryEvent
  function plantMovedIn() {
    h.pages.set(META_SLUG, {
      body: renderRecord({ rec: 'meta', format: RECORD_V, brainId: 'owners', migratedAt: T0 }).body,
      tags: ['mew', 'mew-record'],
      updatedAt: T0,
      deletedAt: null,
    })
    const page = renderRecord({
      rec: 'events',
      period: OWNER_DAY,
      by: 'd-before',
      events: [theirs],
    })
    h.pages.set(page.slug, { body: page.body, tags: page.tags, updatedAt: T0, deletedAt: null })
  }
  /* the owner's backup on disk: their week and their memory */
  const backed = {
    id: 'e-backed',
    ts: YESTERDAY + 3_600_000,
    kind: 'completed',
    dayKey: OWNER_DAY,
    title: 'Weekly review',
    by: 'd-before',
  } as MemoryEvent
  const ownerBackup = () =>
    JSON.stringify({ blocks: [REVIEW], memory: [theirs, backed], settings: null })
  /* the reinstall: an empty profile on the desktop, the built-in brain up */
  async function seededBoot() {
    setSidecarBrain({ url: BRAIN, token: 'built-in' })
    h.backup = ownerBackup()
    await freshStore(useMew, { at: WED, pristine })
    await run(0)
  }
  const offer = () => useMew.getState().chat.filter((m) => m.nudgeType === 'restore' && !m.resolved)
  /* every row any page of the brain holds */
  const brainRows = () =>
    [...h.pages.values()]
      .filter((p) => p.deletedAt === null)
      .flatMap((p) => {
        const r = parseRecord(p.body)
        return r && (r.rec === 'events' || r.rec === 'weekly_summary') ? r.events : []
      })
  /* the brain's day and week pages that hold no row */
  const emptyLogPages = () =>
    [...h.pages.entries()].flatMap(([slug, p]) => {
      const r = parseRecord(p.body)
      return (r?.rec === 'events' || r?.rec === 'weekly_summary') && !r.events.length ? [slug] : []
    })
  /* every row and every mark any page of the brain holds, by id (a mark
     that puts a row back carries the row as well) */
  const brainIds = () =>
    [...h.pages.values()]
      .filter((p) => p.deletedAt === null)
      .flatMap((p) => {
        const r = parseRecord(p.body)
        if (r?.rec !== 'events' && r?.rec !== 'weekly_summary') return []
        return [
          ...r.events.map((e) => e.id),
          ...(r.marks ?? []).flatMap((m) => [m.id, ...(m.event ? [m.event.id] : [])]),
        ]
      })
  afterEach(() => setSidecarBrain(null))

  it('reads and sends nothing while the offer is open, and after "bring it back" the brain holds none of the demo', async () => {
    plantMovedIn()
    await seededBoot()
    expect(offer()).toHaveLength(1)
    expect(memory().some(isSeedRow)).toBe(true) // the seed's three weeks of history
    await run(120_000)
    expect(h.asked).toBe(0) // not one page read or written
    expect(writes()).toEqual([])

    useMew.getState().nudgeAction(offer()[0].id, 'accept')
    await vi.waitFor(() => expect(mewSaid(/^Restored\b/)).toHaveLength(1))
    await run(120_000)
    /* the device holds the owner's week; the brain the owner's memory, and
       none of the demo's (a row another device wrote stays that device's) */
    expect(memory().some(isSeedRow)).toBe(false)
    expect(
      memory()
        .map((e) => e.id)
        .sort()
    ).toEqual(['e-backed', 'e-theirs'])
    expect(brainRows().some(isSeedRow)).toBe(false)
    expect(brainRows().map((e) => e.id)).toContain('e-theirs')
  })

  it('after "start fresh" this device joins with the brain\'s memory, and the demo history stays off it', async () => {
    plantMovedIn()
    await seededBoot()
    await run(60_000)
    expect(h.asked).toBe(0)

    useMew.getState().nudgeAction(offer()[0].id, 'decline')
    await vi.waitFor(() => expect(mewSaid(/^Starting fresh/)).toHaveLength(1))
    await run(120_000)
    expect(h.asked).toBeGreaterThan(0) // the brain runs again
    expect(brainRows().some(isSeedRow)).toBe(false)
    /* the device holds the brain's memory, and none of the demo's */
    expect(memory().some(isSeedRow)).toBe(false)
    expect(memory().map((e) => e.id)).toContain('e-theirs')
    /* the demo week itself stays to plan in */
    expect(useMew.getState().blocks.length).toBeGreaterThan(1)
  })

  it('task 87: the join lets the demo history go while the demo week stays, and what MEW says on that week is still marked the sample’s', async () => {
    plantMovedIn()
    await seededBoot()
    await run(60_000)
    useMew.getState().nudgeAction(offer()[0].id, 'decline')
    await vi.waitFor(() => expect(mewSaid(/^Starting fresh/)).toHaveLength(1))
    await run(120_000)
    expect(h.asked, 'the brain runs: the join is done').toBeGreaterThan(0)
    expect(memory().some(isSeedRow), 'the join let the demo history go').toBe(false)
    const s = useMew.getState()
    expect(untouchedSeed(s.settings.seedPrint, s), 'the demo week is as seeded').toBe(true)

    const from = s.chat.length
    useMew.getState().proposeScaffold() // "rough out next week": MEW answers on the demo week
    await run(0)
    const said = useMew.getState().chat.slice(from)
    expect(said.length, 'MEW answers').toBeGreaterThan(0)
    /* the mark keeps a line out of every digest the owner's brain is sent */
    expect(
      said.filter((m) => !m.sample),
      'every line it says there is the sample’s'
    ).toEqual([])
    expect(
      fakeDb.chatAsc().filter((m) => said.some((x) => x.id === m.id) && !m.sample),
      'and so on disk, where the digest reads'
    ).toEqual([])
  })

  it('once the owner works on the demo week with the offer open, the brain runs again and the demo stays off it', async () => {
    plantMovedIn()
    await seededBoot()
    await useMew.getState().speak('block 1h for spec review tomorrow at 15')
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(31_000) // the backup's 30 s timer: the offered backup is kept, the hold lifts
    await vi.waitFor(() => expect(useMew.getState().settings.backupHold).toBeUndefined())
    expect(h.kept).toEqual([ownerBackup()])
    expect(useMew.getState().settings.backupHold).toBeUndefined()
    await run(120_000)
    expect(h.asked).toBeGreaterThan(0)
    expect(brainRows().some(isSeedRow)).toBe(false)
    expect(memory().map((e) => e.id)).toContain('e-theirs')
  })

  it('on a brain MEW has not moved into yet, working on the demo week and then "bring it back" leaves no demo row in the brain or on the device', async () => {
    await seededBoot() // no mew/meta: the move brings this device's memory in
    await useMew.getState().speak('block 1h for spec review tomorrow at 15')
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(31_000) // the backup's 30 s timer: the offered backup is kept, the hold lifts
    await vi.waitFor(() => expect(useMew.getState().settings.backupHold).toBeUndefined())
    expect(h.kept).toEqual([ownerBackup()])
    await run(120_000)
    expect(h.pages.has(META_SLUG)).toBe(true) // the move ran, the offer still open
    expect(brainRows().some(isSeedRow)).toBe(false)
    expect(emptyLogPages()).toEqual([]) // and no page for a day only the demo filled

    expect(offer()).toHaveLength(1)
    useMew.getState().nudgeAction(offer()[0].id, 'accept')
    await vi.waitFor(() => expect(mewSaid(/^Restored\b/)).toHaveLength(1))
    await run(120_000)
    expect(brainRows().some(isSeedRow)).toBe(false)
    expect(memory().some(isSeedRow)).toBe(false)
    expect(
      memory()
        .map((e) => e.id)
        .sort()
    ).toEqual(['e-backed', 'e-theirs'])
  })

  it("a demo completion undone and then put back by a restore: when that day's page is written, it carries no demo row and no mark for one", async () => {
    await seededBoot() // no mew/meta: the move brings this device's memory in
    await useMew.getState().speak('block 1h for spec review tomorrow at 15')
    await settle((ms) => vi.advanceTimersByTime(ms))
    await run(31_000) // the backup's 30 s timer: the offered backup is kept, the hold lifts
    await vi.waitFor(() => expect(useMew.getState().settings.backupHold).toBeUndefined())
    await run(120_000)
    expect(h.pages.has(META_SLUG)).toBe(true)
    /* the backup written meanwhile holds the demo week and its history */
    const backup = JSON.stringify({
      blocks: useMew.getState().blocks,
      memory: memory(),
      settings: null,
    })
    /* two demo blocks done yesterday; the first one's length is its own, so
       its un-mew takes its own completion */
    const done = useMew
      .getState()
      .blocks.filter((b) => b.dayKey === OWNER_DAY && b.status === 'done')
    const len = (b: (typeof done)[number]) => b.endMin - b.startMin
    const first = done.find((b) => done.filter((o) => len(o) === len(b)).length === 1)!
    const second = done.find((b) => len(b) !== len(first))!
    /* un-mewed: its demo completion goes, with a mark */
    const before = memory().map((e) => e.id)
    useMew.getState().toggleComplete(first.id)
    const gone = before.filter((id) => !memory().some((e) => e.id === id))
    expect(gone).toHaveLength(1)
    expect(isSeedRow({ id: gone[0] })).toBe(true)
    await run(60_000)
    /* the backup puts it back, with a mark that carries it */
    await useMew.getState().importData(backup)
    await run(60_000)
    expect(memory().map((e) => e.id)).toContain(gone[0])
    /* the owner un-mews another block of that day and marks it done again:
       the completion is theirs, and the day's page is written */
    useMew.getState().toggleComplete(second.id)
    useMew.getState().toggleComplete(second.id)
    await run(120_000)
    expect(brainRows().some((e) => e.dayKey === OWNER_DAY && !isSeedRow(e))).toBe(true)
    expect(brainIds().filter((id) => isSeedRow({ id }))).toEqual([])
  })
})

/* Task 87: the sample week a tap brings back after onboarding stays on this
   device. With records on and the owner planning in it, the brain runs and
   holds the owner's rows, and none of the sample's. */
describe('task 87: the sample week a tap brings stays off the brain', () => {
  /* every row any page of the brain holds */
  const brainRowsNow = () =>
    [...h.pages.values()]
      .filter((p) => p.deletedAt === null)
      .flatMap((p) => {
        const r = parseRecord(p.body)
        return r && (r.rec === 'events' || r.rec === 'weekly_summary') ? r.events : []
      })

  it('with records on, the sample shown after onboarding and the owner planning in it: no sample row reaches the brain', async () => {
    h.tauri = false // the web: no backup offer holds the brain
    vi.setSystemTime(WED)
    await freshStore(useMew, { at: WED, settings: settings(), pristine })
    await run(0)
    expect(memory().some(isSeedRow), 'the seed is in').toBe(true)

    useMew.getState().dismissOnboarding() // "Skip all": the demo goes
    await run(0)
    const sampleMsg = useMew
      .getState()
      .chat.findLast((m) => m.choices?.some((c) => c.label === 'show a sample week'))
    expect(sampleMsg, 'the sample a tap away').toBeDefined()
    const chip = sampleMsg!.choices!.find((c) => c.label === 'show a sample week')!
    await useMew.getState().pickChoice(sampleMsg!.id, chip.id)
    await vi.dynamicImportSettled()
    await run(0)
    expect(memory().some(isSeedRow), 'the sample’s history').toBe(true)

    await say('block 1h for the dentist tomorrow at 15') // the owner's own
    await run(120_000)
    expect(h.asked, 'the brain runs').toBeGreaterThan(0)
    expect(brainRowsNow().filter(isSeedRow), 'no row of the sample').toEqual([])
    expect(memory().some(isSeedRow), 'it stays on this device').toBe(true)
  })
})
