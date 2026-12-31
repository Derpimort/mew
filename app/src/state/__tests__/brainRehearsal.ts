/* MEMORY rehearsal (task 53): the engine behind scripts/rehearse-brain-move.mjs.

   It runs the move into the brain (MEMORY S6) the way the app ships it, on a
   copy of a backup, and reports in counts, kinds, dates and verdicts only.
   Two test files drive it, each registering the same fakes around the store:
   - brain-rehearsal-live.test.ts, which the script runs against a throwaway
     gbrain at the pin through the shipping HTTP port;
   - scripts/__tests__/rehearse-brain-move-engine.test.ts, on CI, against the
     in-memory brain below (the gbrain behaviour the move relies on, as
     brain-migrate.test.ts fakes it).

   What runs is the app, apart from the edges a desktop has:
   - the store, its restore (importData), the outbox and its ledger, over
     Dexie on an in-memory IndexedDB (fake-indexeddb, which the test file
     loads first). That is the throwaway profile, gone with the process;
   - the brain port pinned to the throwaway brain whatever the restored
     settings name, and a fetch that refuses every other address;
   - the desktop shell as the bundled sidecar: its endpoint, the safety copy
     made and kept in memory, the real module's no-ops for the rest;
   - a launch is a fresh copy of the app's modules over the same database. A
     launch that has ended can no longer reach the brain.

   The steps: the copy restored into a fresh profile with the brain closed
   (a profile from before the move) → a desktop launch with the sidecar,
   which moves memory in → checks 1, 2 and 6 → a second launch (check 3) →
   the switch off and on again (check 4) → the same backup restored again
   (check 5). Every string the report holds is a word from the script's
   vocabulary (scripts/lib/rehearsalReport.mjs), a date or a count. */

import { vi } from 'vitest'
import type { BrainChange, BrainPage, BrainPort, BrainRecordPage } from '../../adapters/brain/types'
import {
  mergedEvents,
  parseRecord,
  prefFromBody,
  type MemRecord,
} from '../../adapters/brain/records'
import { canonicalJson, dayLogSlug } from '../../adapters/brain/recordRender'
import { PAGE_OF, isStateRef, isoWeekKey, refsOf, rowsFor } from '../../domain/memorySync'
import type { ChatMessage, MemoryEvent } from '../../domain/types'
import { dayKey } from '../../domain/time'
import { onNoPage } from '../../domain/seedRow'

/** What the fakes and the engine share; each test file makes one in vi.hoisted. */
export interface World {
  url: string
  token: string
  /** the sidecar answers only once the desktop launch opens it */
  open: boolean
  tauri: boolean
  /** the launch that may reach the brain; every earlier one has ended */
  live: number
  /** brain calls per launch, by port method, counted while that launch is live */
  calls: Record<string, number>[]
  /** fetches to any address but the throwaway brain (refused) */
  refused: number
  safety: number
  /** the order of the first safety copy and the first page written */
  seq: number
  safetyAt: number
  firstPutAt: number
  /** a test file's own step after each launch's module reset (its mocks
      registered again); the rehearsal command sets none */
  afterReset?: () => void
}

export const newWorld = (url: string, token: string): World => ({
  url: url.replace(/\/+$/, ''),
  token,
  open: false,
  tauri: false,
  live: -1,
  calls: [],
  refused: 0,
  safety: 0,
  seq: 0,
  safetyAt: 0,
  firstPutAt: 0,
})

export interface Timing {
  /** how long a launch must stay quiet before it counts as settled */
  quietMs: number
  /** the longest the move (or a restore) may take on a large profile */
  moveCapMs: number
  launchCapMs: number
}
export const LIVE_TIMING: Timing = {
  quietMs: 3_000,
  moveCapMs: 15 * 60_000,
  launchCapMs: 3 * 60_000,
}

/* ── the fakes, for each test file's vi.mock ─────────────────────────── */

/** The desktop shell as the bundled sidecar, over the real module. */
export function desktopFakes(world: () => World) {
  return {
    isTauri: () => world().tauri,
    brainEndpoint: async () => {
      const h = world()
      return h.open ? { url: h.url, token: h.token } : null
    },
    brainStatus: async () => (world().open ? 'connected' : null),
    safetyBackupPath: () => 'Documents/MEW/mew-backup-before-brain.json',
    /* the copy is made (the export runs) and kept in memory only */
    writeSafetyBackup: async (json: () => Promise<string>) => {
      await json()
      const h = world()
      h.safety++
      h.safetyAt ||= ++h.seq
      return true as boolean | null
    },
  }
}

/** A launch's brain port, counted while the launch is live; every call from
    an ended launch finds the brain off. */
export function launchPort(
  h: World,
  make: (enabled: () => boolean) => BrainPort,
  appOn: () => boolean
) {
  const launch = h.calls.length
  const calls: Record<string, number> = {}
  h.calls.push(calls)
  const live = () => h.open && h.live === launch
  const port = make(() => live() && appOn())
  const counted = (name: string, fn: (...a: unknown[]) => unknown) =>
    function (this: unknown, ...args: unknown[]) {
      if (live()) {
        calls[name] = (calls[name] ?? 0) + 1
        if (name === 'putRecord') h.firstPutAt ||= ++h.seq
      }
      return fn.apply(this, args)
    }
  return Object.fromEntries(
    Object.entries(port).map(([name, v]) => [
      name,
      typeof v === 'function' ? counted(name, v as (...a: unknown[]) => unknown) : v,
    ])
  ) as unknown as BrainPort
}

/** A brain in memory, behaving as the pinned gbrain does where the move
    relies on it: the feed lists one tag (mew-record unless told), ascending,
    with deleted pages only when asked; an identical put changes nothing; tags
    only add; a delete is soft and a put into a deleted page leaves it
    deleted; a restore brings it back. The older rulebook read (listPrefs)
    reads what the shipping port reads. */
export function memoryBrain() {
  const pages = new Map<
    string,
    { body: string; tags: string[]; updatedAt: number; deletedAt: number | null }
  >()
  let stamp = 0
  const now = () => (stamp = Math.max(Date.now(), stamp + 1))
  const iso = (ms: number) => new Date(ms).toISOString()
  const write = (slug: string, body: string, tags: string[]) => {
    const was = pages.get(slug)
    if (was?.body === body) return
    pages.set(slug, {
      body,
      tags: [...new Set([...(was?.tags ?? []), ...tags])],
      updatedAt: now(),
      deletedAt: was?.deletedAt ?? null,
    })
  }
  const port = (enabled: () => boolean): BrainPort => {
    const on = () => {
      if (!enabled()) throw new Error('brain is not enabled')
    }
    return {
      async ingest(page: BrainPage) {
        if (!enabled()) return false
        if (page.body) write(page.slug, page.body, page.tags ?? [])
        return true
      },
      async putRecord(page: BrainRecordPage) {
        on()
        write(page.slug, page.body, page.tags)
      },
      async getPage(slug: string) {
        on()
        const p = pages.get(slug)
        if (!p || p.deletedAt !== null) return null
        return { slug, body: p.body, updatedAt: iso(p.updatedAt) }
      },
      async listChanged(after?: string, opts?: { includeDeleted?: boolean; tag?: string }) {
        on()
        const since = after ? Date.parse(after) - 60_000 : Number.NEGATIVE_INFINITY
        const tag = opts?.tag ?? 'mew-record'
        const listed: BrainChange[] = [...pages.entries()]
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
        const last = listed.at(-1)?.updatedAt
        const cursor = !after ? (last ?? null) : !last || last < after ? after : last
        return { pages: listed, cursor }
      },
      async restorePage(slug: string) {
        on()
        const p = pages.get(slug)
        if (p && p.deletedAt !== null) Object.assign(p, { deletedAt: null, updatedAt: now() })
      },
      async recall() {
        return enabled() ? [] : null
      },
      async health() {
        return enabled()
      },
      /* the older rulebook read (records off): the newest 30 pages tagged
         preference, each parsed as an rc1 MEW reads it, as the port does */
      async listPrefs() {
        if (!enabled()) return []
        return [...pages.entries()]
          .filter(([slug, p]) => slug.startsWith('pref/') && p.tags.includes('preference'))
          .filter(([, p]) => p.deletedAt === null)
          .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
          .slice(0, 30)
          .map(([, p]) => prefFromBody(p.body))
          .filter((p): p is NonNullable<typeof p> => p !== null)
      },
      async links() {
        return []
      },
    }
  }
  /** a page deleted in the brain, the way gbrain deletes one (kept, marked) */
  const drop = async (slug: string) => {
    const p = pages.get(slug)
    if (p) p.deletedAt = now()
  }
  return { port, pages, drop }
}

/* ── the report's words ──────────────────────────────────────────────── */

type Verdict = 'PASS' | 'FAIL'
export type CheckName =
  | 'local-copy-kept'
  | 'brain-pages-match'
  | 'second-launch-quiet'
  | 'switch-off-and-on'
  | 'restore-merges'
  | 'move-receipts'
type Phase = 'load' | 'move' | 'second-launch' | 'switch' | 'restore' | 'report'
type ReceiptKind =
  | 'moved-in'
  | 'sample-kept'
  | 'taken-from-brain'
  | 'page-left-as-is'
  | 'read-only'
  | 'restored'
  | 'nudge'
  | 'other'
type Counts = Record<string, number>
export interface Check {
  check: number
  name: CheckName
  verdict: Verdict
  counts: Counts
  byKind?: Record<string, Counts>
  days?: Record<string, Counts>
  weeks?: Record<string, Counts>
  receipts?: Record<string, number>
}
export interface Report {
  rehearsal: 1
  verdict: Verdict
  ranOn: string
  stoppedAt?: Phase
  fault?: 'lose-one-record' | 'lose-one-page'
  backup: Counts
  backupKinds: Counts
  load: { verdict: Verdict; counts: Counts }
  move: Counts
  checks: Check[]
  failed: CheckName[]
}

const verdictOf = (ok: boolean): Verdict => (ok ? 'PASS' : 'FAIL')
const sum = (c: Counts) => Object.values(c).reduce((a, b) => a + b, 0)
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const WRITES = ['putRecord', 'restorePage', 'ingest'] as const
const writesIn = (c: Counts) => WRITES.reduce((n, k) => n + (c[k] ?? 0), 0)
const minus = (now: Counts, then: Counts): Counts =>
  Object.fromEntries(Object.entries(now).map(([k, v]) => [k, v - (then[k] ?? 0)]))

/* ── a launch: the app's modules, fresh, over the same database ──────── */

type Store = typeof import('../store')
type Sync = typeof import('../brainSync')
interface Launch {
  useMew: Store['useMew']
  sync: Sync
  calls: Counts
}

async function launch(h: World): Promise<Launch> {
  vi.resetModules()
  h.afterReset?.()
  h.live = h.calls.length
  const { useMew } = await import('../store')
  const sync = await import('../brainSync')
  const calls = h.calls[h.live] ?? {}
  const at = Date.now()
  useMew.setState({ lastTickDay: dayKey(new Date(at)), nowMs: at, lastActivityMs: at })
  await useMew.getState().hydrate()
  return { useMew, sync, calls }
}

/** A launch ends: its switch goes off (in memory only), and its port no
    longer reaches the brain once the next launch is live. */
function end(l: Launch) {
  l.sync.setBrainRecords(false)
}

/** The launch has nothing waiting for the brain, the brain is where memory
    is kept, and no call has gone out for quietMs. */
async function settled(l: Launch, t: Timing, capMs: number): Promise<boolean> {
  const stop = Date.now() + capMs
  let last = -1
  let since = Date.now()
  while (Date.now() < stop) {
    const total = sum(l.calls)
    if (total !== last) {
      last = total
      since = Date.now()
    }
    const st = l.sync.brainRecordsStatus()
    if (st?.phase === 'kept' && st.waiting === 0 && Date.now() - since >= t.quietMs) return true
    await sleep(Math.min(200, t.quietMs))
  }
  return false
}

/** No brain call from this launch for quietMs (with the switch off). */
async function quiet(l: Launch, t: Timing): Promise<void> {
  let last = sum(l.calls)
  let since = Date.now()
  const stop = Date.now() + t.launchCapMs
  while (Date.now() < stop && Date.now() - since < t.quietMs) {
    await sleep(Math.min(200, t.quietMs))
    if (sum(l.calls) !== last) {
      last = sum(l.calls)
      since = Date.now()
    }
  }
}

interface Profile {
  settings: unknown
  blocks: { id: string }[]
  captures: { id: string }[]
  chat: ChatMessage[]
  memory: MemoryEvent[]
  chatDigests?: { dayKey: string }[]
}
const profileOf = async (l: Launch): Promise<Profile> =>
  JSON.parse(await l.useMew.getState().exportData()) as Profile

/* ── the brain, read as a person's other tools would see it ──────────── */

interface PageView {
  slug: string
  updatedAt: string
  deleted: boolean
  record: MemRecord | null
}
interface BrainView {
  pages: PageView[]
  /** pages tagged mew that are not records (the narrative layer) */
  narrative: number
}
export type Reader = Pick<BrainPort, 'listChanged' | 'getPage'>

async function readBrain(reader: Reader): Promise<BrainView> {
  const records = await reader.listChanged(undefined, { includeDeleted: true })
  const tagged = await reader.listChanged(undefined, { includeDeleted: true, tag: 'mew' })
  const pages: PageView[] = []
  for (const c of records.pages) {
    const page = c.deletedAt ? null : await reader.getPage(c.slug)
    pages.push({
      slug: c.slug,
      updatedAt: c.updatedAt,
      deleted: !!c.deletedAt,
      record: page?.body ? parseRecord(page.body) : null,
    })
  }
  const recordSlugs = new Set(records.pages.map((p) => p.slug))
  return { pages, narrative: tagged.pages.filter((p) => !recordSlugs.has(p.slug)).length }
}

/* ── the comparisons ─────────────────────────────────────────────────── */

const isDayRow = (e: MemoryEvent) => PAGE_OF[e.kind] === 'events'
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b)
/** A local row against the row a page holds. A local row with no `by` is
    this device's (S6's rule; a restore brings rows back unstamped), while a
    page always carries its writer, so the row is read with this device's id. */
const sameRow = (local: MemoryEvent | undefined, page: MemoryEvent | null, device: string) =>
  same(local && local.by === undefined ? { ...local, by: device } : local, page)
const bump = (into: Record<string, Counts>, key: string, field: string, by = 1) => {
  const row = (into[key] ??= {})
  row[field] = (row[field] ?? 0) + by
}

/** Rows before and after, by id. A row from before origins may come back
    carrying this device's id; that stamp is the move's, and counted apart.
    So is the mark task 185's start pass puts on a row of 2026.9.0's sample
    history (`sample`: it stays on this device), counted as `sampleMarked`. */
function compareRows(before: MemoryEvent[], after: MemoryEvent[]) {
  const afterById = new Map(after.map((e) => [e.id, e]))
  const beforeIds = new Set(before.map((e) => e.id))
  const byKind: Record<string, Counts> = {}
  const days: Record<string, Counts> = {}
  const devices = new Set<string>()
  let stamped = 0
  let sampleMarked = 0
  for (const e of before) {
    bump(byKind, e.kind, 'before')
    if (isDayRow(e)) bump(days, e.dayKey, 'before')
    const a = afterById.get(e.id)
    if (!a) {
      bump(byKind, e.kind, 'missing')
      if (isDayRow(e)) bump(days, e.dayKey, 'missing')
      continue
    }
    let seen: MemoryEvent = a
    if (e.by === undefined && a.by !== undefined) {
      const { by, ...rest } = a
      devices.add(by)
      stamped++
      seen = rest
    }
    if (e.sample === undefined && seen.sample) {
      const { sample: _sample, ...rest } = seen
      sampleMarked++
      seen = rest
    }
    if (!same(seen, e)) {
      bump(byKind, e.kind, 'changed')
      if (isDayRow(e)) bump(days, e.dayKey, 'changed')
    }
  }
  for (const a of after) {
    bump(byKind, a.kind, 'after')
    if (isDayRow(a)) bump(days, a.dayKey, 'after')
    if (!beforeIds.has(a.id)) {
      bump(byKind, a.kind, 'added')
      if (isDayRow(a)) bump(days, a.dayKey, 'added')
    }
  }
  const total = (field: string) => Object.values(byKind).reduce((n, c) => n + (c[field] ?? 0), 0)
  const off = Object.fromEntries(
    Object.entries(days).filter(
      ([, c]) => (c.before ?? 0) !== (c.after ?? 0) || c.missing || c.changed || c.added
    )
  )
  return {
    counts: {
      rows: before.length,
      rowsAfter: after.length,
      missing: total('missing'),
      changed: total('changed'),
      added: total('added'),
      stamped,
      stampDevices: devices.size,
      sampleMarked,
      days: Object.keys(days).length,
      daysDiffering: Object.keys(off).length,
    },
    byKind,
    days: off,
  }
}

/** Two copies of a table hold the same rows (in any order). */
function sameTable<T extends { id?: string; dayKey?: string }>(a: T[] = [], b: T[] = []) {
  const key = (r: T) => r.id ?? r.dayKey ?? ''
  const sort = (rows: T[]) => [...rows].sort((x, y) => key(x).localeCompare(key(y)))
  return same(sort(a), sort(b))
}

/** A week's totals: summaries plus the raw rows still on its days (rule j). */
function weekTotals(rows: MemoryEvent[]): Map<string, Counts> {
  const weeks = new Map<string, Counts>()
  const add = (week: string, field: string, n: number) => {
    const w = weeks.get(week) ?? {}
    w[field] = (w[field] ?? 0) + n
    weeks.set(week, w)
  }
  for (const e of rows) {
    const week = isoWeekKey(e.dayKey)
    if (e.kind === 'weekly_summary' && e.summary) {
      for (const [field, n] of Object.entries(e.summary)) add(week, field, n)
      continue
    }
    if (e.kind === 'completed') {
      add(week, 'completed', 1)
      if (e.deep) add(week, 'deepMin', e.plannedMin ?? 0)
    } else if (e.kind === 'rolled') add(week, 'rolled', 1)
    else if (e.kind === 'rest_kept') add(week, 'restKept', 1)
    else if (e.kind === 'rest_skipped') add(week, 'restSkipped', 1)
    else if (e.kind === 'drift') add(week, 'drifts', 1)
  }
  return weeks
}

/** The brain against the local copy: one page per rule, every day's and
    week's rows on the pages, and the weeks' totals equal. A row on no page
    by design (DS-1's demo rows, task 185's sample history) stays out of
    both sides, counted as `onDevice`. */
function brainAgainst(view: BrainView, held: MemoryEvent[], digests: number, device: string) {
  const local = held.filter((e) => !onNoPage(e))
  const byKind: Record<string, Counts> = {}
  const days: Record<string, Counts> = {}
  const weeks: Record<string, Counts> = {}
  let meta = 0
  let unread = 0
  let deleted = 0
  let brainDigests = 0
  const state = new Map<string, PageView[]>()
  const logs = new Map<string, PageView[]>()
  for (const p of view.pages) {
    if (p.deleted) {
      deleted++
      continue
    }
    const r = p.record
    if (!r) unread++
    else if (r.rec === 'meta') meta++
    else if (r.rec === 'chat_digest') brainDigests++
    else if ('period' in r) {
      const k = `${r.rec}\u0000${r.period}`
      logs.set(k, [...(logs.get(k) ?? []), p])
    } else if ('key' in r) {
      const k = `${r.rec}\u0000${r.key}`
      state.set(k, [...(state.get(k) ?? []), p])
    }
  }

  /* rules: one page per key, holding the newest row with its status */
  const wanted = new Set<string>()
  for (const ref of refsOf(local).filter(isStateRef)) {
    const k = `${ref.rec}\u0000${ref.key}`
    wanted.add(k)
    const want = rowsFor(ref, local, '')[0]
    const kind = want?.kind ?? ref.rec
    bump(byKind, kind, 'rules')
    const got = state.get(k) ?? []
    if (!got.length) bump(byKind, kind, 'missing')
    else if (got.length > 1) bump(byKind, kind, 'doubled')
    else {
      const r = got[0].record
      const status =
        kind === 'forgotten_pref' ? 'retired' : kind === 'dismissed_rule' ? 'dismissed' : 'active'
      if (r?.rec !== ref.rec || r.status !== status || !sameRow(want, r.event, device))
        bump(byKind, kind, 'differ')
      else bump(byKind, kind, 'pages')
    }
  }
  const extraRules = [...state.keys()].filter((k) => !wanted.has(k)).length

  /* days and weeks: the merged read of every page for the period */
  const localDays = new Map<string, MemoryEvent[]>()
  const localWeeks = new Map<string, MemoryEvent[]>()
  for (const e of local) {
    if (isDayRow(e)) localDays.set(e.dayKey, [...(localDays.get(e.dayKey) ?? []), e])
    else if (e.kind === 'weekly_summary') {
      const w = isoWeekKey(e.dayKey)
      localWeeks.set(w, [...(localWeeks.get(w) ?? []), e])
    }
  }
  const brainRows: MemoryEvent[] = []
  const period = (rec: 'events' | 'weekly_summary', key: string, rows: MemoryEvent[]) => {
    const pages = logs.get(`${rec}\u0000${key}`) ?? []
    const merged = mergedEvents(pages.map((p) => p.record))
    brainRows.push(...merged)
    /* an id on more than one page of this period */
    const copies = new Map<string, number>()
    for (const p of pages)
      for (const e of p.record && 'events' in p.record ? p.record.events : [])
        copies.set(e.id, (copies.get(e.id) ?? 0) + 1)
    const got = new Map(merged.map((e) => [e.id, e]))
    const c: Counts = { local: rows.length, brain: merged.length, pages: pages.length }
    for (const e of rows) {
      const b = got.get(e.id)
      if (!b) c.missing = (c.missing ?? 0) + 1
      else if (!sameRow(e, b, device)) c.differ = (c.differ ?? 0) + 1
    }
    const ids = new Set(rows.map((e) => e.id))
    c.extra = merged.filter((e) => !ids.has(e.id)).length
    c.doubled = [...copies.values()].filter((n) => n > 1).length
    return c
  }
  let periods = 0
  let periodsOff = 0
  for (const [day, rows] of localDays) {
    periods++
    const c = period('events', day, rows)
    if (c.missing || c.differ || c.extra || c.doubled || c.local !== c.brain) {
      periodsOff++
      days[day] = c
    }
  }
  for (const [week, rows] of localWeeks) {
    periods++
    const c = period('weekly_summary', week, rows)
    if (c.missing || c.differ || c.extra || c.doubled || c.local !== c.brain) {
      periodsOff++
      weeks[week] = c
    }
  }
  /* log pages for a period the local copy does not hold */
  const localPeriods = new Set([
    ...[...localDays.keys()].map((d) => `events\u0000${d}`),
    ...[...localWeeks.keys()].map((w) => `weekly_summary\u0000${w}`),
  ])
  const extraPeriods = [...logs.keys()].filter((k) => !localPeriods.has(k)).length

  /* rule j: a week's totals, summaries plus raw rows, agree */
  const mine = weekTotals(local)
  const theirs = weekTotals(brainRows)
  let weeksOff = 0
  for (const week of new Set([...mine.keys(), ...theirs.keys()])) {
    if (!same(mine.get(week) ?? {}, theirs.get(week) ?? {})) {
      weeksOff++
      weeks[week] = { ...(weeks[week] ?? {}), totalsDiffer: 1 }
    }
  }

  const total = (field: string) => Object.values(byKind).reduce((n, c) => n + (c[field] ?? 0), 0)
  const counts: Counts = {
    pages: view.pages.length,
    meta,
    unread,
    deleted,
    rules: total('rules'),
    rulesMissing: total('missing'),
    rulesDoubled: total('doubled'),
    rulesDiffer: total('differ'),
    rulesExtra: extraRules,
    periods,
    periodsDiffering: periodsOff,
    periodsExtra: extraPeriods,
    weeks: new Set([...mine.keys(), ...theirs.keys()]).size,
    weeksTotalsDiffer: weeksOff,
    narrativePages: view.narrative,
    digestsLocal: digests,
    digestsBrain: brainDigests,
    onDevice: held.length - local.length,
  }
  const ok =
    meta === 1 &&
    unread === 0 &&
    deleted === 0 &&
    counts.rulesMissing === 0 &&
    counts.rulesDoubled === 0 &&
    counts.rulesDiffer === 0 &&
    extraRules === 0 &&
    periodsOff === 0 &&
    extraPeriods === 0 &&
    weeksOff === 0
  return { ok, counts, byKind, days, weeks }
}

/** What kind of line MEW posted, by the move's own wording. */
function receiptKind(m: ChatMessage): ReceiptKind {
  /* an offer the app makes on its own (the inbox, a plan), not the move's */
  if (m.role === 'nudge') return 'nudge'
  if (m.role !== 'mew') return 'other'
  if (m.body.startsWith('Your memory now lives in your brain')) return 'moved-in'
  /* task 185: the sample history that stays here, with its one tap */
  if (/^\d+ sample entr(y|ies) an earlier MEW started you with/.test(m.body)) return 'sample-kept'
  if (m.body.startsWith("I'm leaving your brain's page")) return 'page-left-as-is'
  if (m.body.startsWith("Your brain keeps MEW's memory in a newer format")) return 'read-only'
  if (m.body.startsWith('Restored —')) return 'restored'
  if (m.choices?.some((c) => c.id === 'undo')) return 'taken-from-brain'
  return 'other'
}
function receiptsSince(l: Launch, seen: Set<string>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const m of l.useMew.getState().chat)
    if (!seen.has(m.id) && m.role !== 'user') out[receiptKind(m)] = (out[receiptKind(m)] ?? 0) + 1
  return out
}

/* ── the rehearsal ───────────────────────────────────────────────────── */

export function newReport(): Report {
  return {
    rehearsal: 1,
    verdict: 'FAIL',
    ranOn: dayKey(new Date()),
    backup: {},
    backupKinds: {},
    load: { verdict: 'FAIL', counts: {} },
    move: {},
    checks: [],
    failed: [],
  }
}

/** Rehearse the move on `json` (a backup's text). Never throws: where a run
    stopped is in the report, and what was thrown, which may hold record
    text, stays here. */
export async function rehearse(
  json: string,
  h: World,
  reader: Reader,
  opts: {
    timing?: Timing
    fault?: string
    /** deletes a page in the brain, for the 'lose-one-page' stand-in fault
        (the in-memory brain has one; the shipping port deletes nothing) */
    losePage?: (slug: string) => Promise<void>
  } = {}
): Promise<Report> {
  const t = opts.timing ?? LIVE_TIMING
  const report = newReport()
  /* the throwaway brain is the only address this process may reach */
  const realFetch = globalThis.fetch
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!h.url || !href.startsWith(`${h.url}/`)) {
      h.refused++
      return Promise.reject(new TypeError('the rehearsal reaches only its throwaway brain'))
    }
    return realFetch(input, init)
  }) as typeof fetch
  try {
    await steps(report, json, h, reader, t, opts.fault ?? '', opts.losePage)
  } catch {
    /* stoppedAt says where */
  } finally {
    globalThis.fetch = realFetch
    /* every launch has ended: none of them reaches the brain again */
    h.open = false
    h.live = -1
  }
  report.failed = report.checks.filter((c) => c.verdict === 'FAIL').map((c) => c.name)
  report.verdict = verdictOf(
    report.stoppedAt === 'report' &&
      report.load.verdict === 'PASS' &&
      report.checks.length === 6 &&
      report.failed.length === 0
  )
  if (report.stoppedAt === 'report') delete report.stoppedAt
  return report
}

async function steps(
  report: Report,
  json: string,
  h: World,
  reader: Reader,
  t: Timing,
  fault: string,
  losePage?: (slug: string) => Promise<void>
): Promise<void> {
  const backup = JSON.parse(json) as Partial<Profile>
  const rows = backup.memory ?? []
  report.backup = {
    rows: rows.length,
    days: new Set(rows.filter(isDayRow).map((e) => e.dayKey)).size,
    weeks: new Set(rows.map((e) => isoWeekKey(e.dayKey))).size,
    rowsWithOrigin: rows.filter((e) => e.by !== undefined).length,
    blocks: backup.blocks?.length ?? 0,
    captures: backup.captures?.length ?? 0,
    chat: backup.chat?.length ?? 0,
    chatDigests: backup.chatDigests?.length ?? 0,
  }
  for (const e of rows) report.backupKinds[e.kind] = (report.backupKinds[e.kind] ?? 0) + 1

  /* ── load: a profile from before the move (web build, brain closed) ── */
  report.stoppedAt = 'load'
  h.tauri = false
  h.open = false
  const first = await launch(h)
  await first.useMew.getState().importData(json)
  /* the throwaway profile reaches only the throwaway brain, as the bundled
     sidecar; nightly folding and live calendars stay out of the rehearsal */
  const s = first.useMew.getState().settings
  first.useMew.getState().updateSettings({
    brainEnabled: false,
    brainUrl: '',
    brainToken: '',
    brainRecords: undefined,
    overnightConsolidation: false,
    /* the day-start pass (meals, the morning proposal) waits past midnight,
       so no launch of the run posts or places anything of its own */
    briefMin: 1440,
    calendars: s.calendars.filter((c) => c.kind !== 'live'),
  })
  await sleep(Math.min(500, t.quietMs))
  const before = await profileOf(first)
  const load = compareRows(rows, before.memory)
  report.load = {
    verdict: verdictOf(!load.counts.missing && !load.counts.changed && !load.counts.added),
    counts: load.counts,
  }
  end(first)

  /* ── the move: the desktop build launches with the sidecar ── */
  report.stoppedAt = 'move'
  h.tauri = true
  h.open = true
  /* every line on record before this launch; what the launch posts is new */
  const seen = new Set(before.chat.map((m) => m.id))
  const second = await launch(h)
  const movedIn = await settled(second, t, t.moveCapMs)
  if (fault === 'lose-one-record') {
    /* the stand-in fault: one local row lost after the move */
    report.fault = 'lose-one-record'
    const victim = (await profileOf(second)).memory.find(isDayRow)
    if (victim) {
      /* the launch's own copy of the storage module, so its database */
      const { MewDb } = await import('../../adapters/storage')
      const db = new MewDb()
      await db.memory.delete(victim.id)
      db.close()
    }
  }
  if (fault === 'lose-one-page' && losePage) {
    /* the stand-in fault on the brain's side: one day's page gone after the move */
    report.fault = 'lose-one-page'
    const held = await profileOf(second)
    const day = held.memory.find(isDayRow)
    const by = held.memory.find((e) => e.by !== undefined)?.by
    if (day && by) await losePage(dayLogSlug(day.dayKey, by))
  }
  const moved = await profileOf(second)
  /* the id the move stamped on every row (check 1 counts that it is one) */
  const device = moved.memory.find((e) => e.by !== undefined)?.by ?? ''
  report.move = {
    settled: movedIn ? 1 : 0,
    calls: sum(second.calls),
    writes: writesIn(second.calls),
    pagesWritten: second.calls.putRecord ?? 0,
    pagesRead: second.calls.getPage ?? 0,
    narrativeWrites: second.calls.ingest ?? 0,
    safetyCopies: h.safety,
    safetyCopyFirst: h.safetyAt > 0 && h.safetyAt < h.firstPutAt ? 1 : 0,
    otherAddressesRefused: h.refused,
  }

  /* check 1: the local copy is all there, equal */
  const one = compareRows(before.memory, moved.memory)
  const tables =
    (sameTable(before.blocks, moved.blocks) ? 0 : 1) +
    (sameTable(before.captures, moved.captures) ? 0 : 1) +
    (sameTable(before.chatDigests, moved.chatDigests) ? 0 : 1)
  report.checks.push({
    check: 1,
    name: 'local-copy-kept',
    verdict: verdictOf(
      movedIn &&
        !one.counts.missing &&
        !one.counts.changed &&
        !one.counts.added &&
        one.counts.stampDevices <= 1 &&
        tables === 0
    ),
    counts: { ...one.counts, otherTablesChanged: tables },
    byKind: one.byKind,
    days: one.days,
  })

  /* check 2: the brain holds every page, and reads back as the local copy */
  const view = await readBrain(reader)
  const two = brainAgainst(view, moved.memory, moved.chatDigests?.length ?? 0, device)
  report.checks.push({
    check: 2,
    name: 'brain-pages-match',
    verdict: verdictOf(movedIn && two.ok),
    counts: two.counts,
    byKind: two.byKind,
    days: two.days,
    weeks: two.weeks,
  })

  /* check 6, reported in its place below: what the move posted */
  const receipts = receiptsSince(second, seen)
  end(second)

  /* ── check 3: a second launch writes nothing ── */
  report.stoppedAt = 'second-launch'
  const third = await launch(h)
  const calm = await settled(third, t, t.launchCapMs)
  const waiting = third.sync.brainRecordsStatus()?.waiting ?? -1
  report.checks.push({
    check: 3,
    name: 'second-launch-quiet',
    verdict: verdictOf(calm && writesIn(third.calls) === 0 && waiting === 0),
    counts: {
      settled: calm ? 1 : 0,
      writes: writesIn(third.calls),
      pagesWritten: third.calls.putRecord ?? 0,
      pagesRestored: third.calls.restorePage ?? 0,
      narrativeWrites: third.calls.ingest ?? 0,
      reads: (third.calls.getPage ?? 0) + (third.calls.listChanged ?? 0),
      waiting,
    },
  })

  /* ── check 4: off hands authority to the local copy and deletes nothing;
     on again writes nothing new ── */
  report.stoppedAt = 'switch'
  const local3 = await profileOf(third)
  const pagesOn = await readBrain(reader)
  const atOff = { ...third.calls }
  third.useMew.getState().updateSettings({ brainRecords: false })
  await quiet(third, t)
  const offIsOff = !third.sync.brainRecordsOn() && third.sync.brainRecordsStatus() === null
  const whileOff = minus(third.calls, atOff)
  const pagesOff = await readBrain(reader)
  const localOff = await profileOf(third)
  const offRows = compareRows(local3.memory, localOff.memory).counts
  const stamp = (v: BrainView) =>
    new Map(v.pages.map((p) => [p.slug, `${p.updatedAt}|${p.deleted}`]))
  const changedBetween = (a: BrainView, b: BrainView) => {
    const was = stamp(a)
    const now = stamp(b)
    let changed = 0
    for (const [slug, at] of now) if (was.get(slug) !== at) changed++
    for (const slug of was.keys()) if (!now.has(slug)) changed++
    return changed
  }
  const atOn = { ...third.calls }
  third.useMew.getState().updateSettings({ brainRecords: true })
  const onAgain = await settled(third, t, t.launchCapMs)
  const whileOnAgain = minus(third.calls, atOn)
  const pagesAgain = await readBrain(reader)
  const four: Counts = {
    switchedOff: offIsOff ? 1 : 0,
    localRowsKept: offRows.missing === 0 && offRows.added === 0 ? 1 : 0,
    localRowsChanged: offRows.changed,
    pagesDeletedInBrain: pagesOff.pages.filter((p) => p.deleted).length,
    pagesChangedWhileOff: changedBetween(pagesOn, pagesOff),
    recordWritesWhileOff: (whileOff.putRecord ?? 0) + (whileOff.restorePage ?? 0),
    narrativeWritesWhileOff: whileOff.ingest ?? 0,
    settledOnAgain: onAgain ? 1 : 0,
    writesOnAgain: writesIn(whileOnAgain),
    pagesChangedOnAgain: changedBetween(pagesOff, pagesAgain),
    waitingOnAgain: third.sync.brainRecordsStatus()?.waiting ?? -1,
  }
  report.checks.push({
    check: 4,
    name: 'switch-off-and-on',
    verdict: verdictOf(
      offIsOff &&
        four.localRowsKept === 1 &&
        four.localRowsChanged === 0 &&
        four.pagesDeletedInBrain === 0 &&
        four.pagesChangedWhileOff === 0 &&
        four.recordWritesWhileOff === 0 &&
        onAgain &&
        four.writesOnAgain === 0 &&
        four.pagesChangedOnAgain === 0 &&
        four.waitingOnAgain === 0
    ),
    counts: four,
  })

  /* ── check 5: the same backup restored again merges: no duplicate, no loss ── */
  report.stoppedAt = 'restore'
  const beforeRestore = await profileOf(third)
  const seenRestore = new Set(third.useMew.getState().chat.map((m) => m.id))
  const atRestore = { ...third.calls }
  /* the same backup, restored on this machine: its rows, with this
     profile's own connection (the owner's machine keeps its own brain) */
  const again = JSON.stringify({ ...backup, settings: beforeRestore.settings })
  await third.useMew.getState().importData(again)
  const restoredOk = await settled(third, t, t.moveCapMs)
  const restored = await profileOf(third)
  const kept = compareRows(beforeRestore.memory, restored.memory)
  const fromBackup = compareRows(rows, restored.memory)
  const twice = (rs: MemoryEvent[]) => {
    const seenRows = new Set<string>()
    let n = 0
    for (const e of rs) {
      const { id: _id, by: _by, ...rest } = e
      const k = canonicalJson(rest)
      if (seenRows.has(k)) n++
      seenRows.add(k)
    }
    return n
  }
  const afterView = await readBrain(reader)
  const five = brainAgainst(afterView, restored.memory, restored.chatDigests?.length ?? 0, device)
  const fiveCounts: Counts = {
    settled: restoredOk ? 1 : 0,
    rows: restored.memory.length,
    lostSinceMove: kept.counts.missing,
    addedSinceMove: kept.counts.added,
    backupRowsMissing: fromBackup.counts.missing,
    backupRowsChanged: fromBackup.counts.changed,
    sameContentTwiceBefore: twice(beforeRestore.memory),
    sameContentTwiceAfter: twice(restored.memory),
    pagesBefore: pagesAgain.pages.length,
    pagesAfter: afterView.pages.length,
    pagesWritten: minus(third.calls, atRestore).putRecord ?? 0,
    brainMeta: five.counts.meta,
    brainUnread: five.counts.unread,
    brainPagesDeleted: five.counts.deleted,
    brainRulesDoubled: five.counts.rulesDoubled,
    brainRulesMissing: five.counts.rulesMissing,
    brainRulesDiffer: five.counts.rulesDiffer,
    brainRulesExtra: five.counts.rulesExtra,
    brainPeriodsDiffering: five.counts.periodsDiffering,
    brainPeriodsExtra: five.counts.periodsExtra,
    brainWeeksTotalsDiffer: five.counts.weeksTotalsDiffer,
  }
  report.checks.push({
    check: 5,
    name: 'restore-merges',
    verdict: verdictOf(
      restoredOk &&
        fiveCounts.lostSinceMove === 0 &&
        fiveCounts.addedSinceMove === 0 &&
        fiveCounts.backupRowsMissing === 0 &&
        fiveCounts.sameContentTwiceAfter <= fiveCounts.sameContentTwiceBefore &&
        fiveCounts.pagesAfter === fiveCounts.pagesBefore &&
        five.ok
    ),
    counts: fiveCounts,
    receipts: receiptsSince(third, seenRestore),
    days: five.days,
    weeks: five.weeks,
  })

  /* check 6: the receipts the move posted, each of a known kind */
  report.checks.push({
    check: 6,
    name: 'move-receipts',
    verdict: verdictOf(movedIn && (receipts['moved-in'] ?? 0) === 1 && !receipts.other),
    counts: { receipts: sum(receipts) },
    receipts,
  })
  report.checks.sort((a, b) => a.check - b.check)
  end(third)
  report.stoppedAt = 'report'
}
