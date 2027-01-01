/* Records: the v1 page format for MEW's memory of record in gbrain (MEMORY
   lane, S1). Pure: no I/O, no clock, no device lookup. The caller hands in
   the device id (`by`) and every time; the same input renders the same bytes.

   One mechanism for every memory kind. A page body is readable lines on top
   and ends in ONE ```json fence; MEW reads only the fence, so a person can
   reword the lines above it freely. Payloads never travel in frontmatter:
   gbrain parses frontmatter with js-yaml 3, which turns 2026-12-29 into a
   Date and 7:00 into the number 420.

   - State (preference, learned_rule): the PrefPayload or LearnedRule sits at
     the TOP level of the fence beside `_mew`, so an rc1 build's parsePrefBody
     still reads an active pref. A retired or dismissed record carries ONLY
     `_mew` (the row's payload is tucked inside it), so rc1 skips it.
   - Events (completed, rolled, drift, …): one page per day per device,
     `{"_mew":…,"events":[…]}`, one verbatim MemoryEvent per line. One writer
     per page, so two devices never contend for it.
   - Weekly summaries: one page per ISO week per device, the same shape.
   - Chat digest and mew/meta round it out.

   A forget is a `status` inside the fence, never a tag removal or a
   delete_page: tags are add-only on put_page and a soft delete is invisible
   to the change feed. The hash is over canonical (sorted-key) JSON of the
   fence, so a person's whitespace edit is not a change.

   This module is the format and its reader: the types, the slugs today's
   pages already use, and the parser. The writer (rendering, the hash, the
   gate, every other slug) is recordRender.ts, which loads with the outbox.
   Neither is on first paint: this module loads with the brain stack
   (brainStack.ts, PERF 2) or the outbox, whichever comes first. */

import { isDayEvent, isoWeekKey } from '../../domain/memory'
import type { LearnedRule } from '../../domain/prefs'
import { prefKey } from '../../domain/prefMerge'
import type { MemoryEvent, PrefPayload } from '../../domain/types'
import { META_SLUG, slugCuts, slugify } from './senseNames'

/* slugify lives with the names the store reads on first paint (senseNames.ts,
   PERF 2); the page format keeps exporting it, so every caller reads the same */
export { slugify }

/** the record format this build writes and fully understands */
export const RECORD_V = 1
/** the one tag the change feed filters on */
export const RECORD_TAG = 'mew-record'
/* the meta page's slug lives with the names the store reads before this
   module loads (senseNames.ts) */
export { META_SLUG }

/** what a page holds — also its tag, stable for the life of the slug */
export type RecKind =
  'preference' | 'learned_rule' | 'events' | 'weekly_summary' | 'chat_digest' | 'meta'
export type StateRec = 'preference' | 'learned_rule'
export type RecordStatus = 'active' | 'retired' | 'dismissed'

/** A rulebook page: one per rule. */
export interface StateRecord {
  rec: StateRec
  status: RecordStatus
  /** identity: prefKey for a pref, the exact match for a learned rule */
  key: string
  /** when MEW decided this: the row's ts, or the forget's time */
  ts: number
  /** the device that wrote it */
  by: string
  /** the local row this page mirrors; null for a retire that left no row
      (forgetting a learned rule deletes its rows) */
  event: MemoryEvent | null
}

export interface EventMark {
  id: string
  day: string
  by: string
  revision: number
  state: 'removed' | 'restored'
  /** A restored mark carries the event, so an origin can recreate it. */
  event?: MemoryEvent
}

/** A log page: one day's events, or one ISO week's summaries, per device. */
export interface LogRecord {
  rec: 'events' | 'weekly_summary'
  /** a dayKey for events, an ISO week key (2026-w53) for summaries */
  period: string
  by: string
  events: MemoryEvent[]
  marks?: EventMark[]
}

/** A past day's chat, distilled. `lines` are plain text, no list marker. */
export interface DigestRecord {
  rec: 'chat_digest'
  day: string
  lines: string[]
  ts: number
  by: string
}

/** mew/meta: which brain this is and which format it holds. */
export interface MetaRecord {
  rec: 'meta'
  format: number
  brainId: string
  migratedAt: number
}

export type MemRecord = StateRecord | LogRecord | DigestRecord | MetaRecord

/** A rendered page. Structurally a BrainPage, plus the title and the fence hash. */
export interface RecordPage {
  slug: string
  type: string
  title: string
  tags: string[]
  body: string
  /** canonical-JSON hash of the fence (recordHash of body) */
  hash: string
}

/** Why a body did not parse. Named so callers can log and tests can pin them. */
export type RecordWarning =
  | 'record/no-fence'
  | 'record/broken-fence'
  | 'record/no-envelope'
  | 'record/newer-version'
  | 'record/bad-shape'
  | 'record/key-changed'
  /** the record reads; rows or fields that belong elsewhere were set aside */
  | 'record/set-aside'

export type WarnFn = (code: RecordWarning, detail: string) => void

/* ── slugs ─────────────────────────────────────────────────────────── */

/** pref/<kind>-<slug(match)>: today's slug, so pages upgrade in place. A
    match whose slug is cut at 64 takes `--` and 6 hex of its key (task 242):
    the slug its record takes (recordRender's stateSlug), so two rules alike
    for their first 64 characters keep two pages, and the move upgrades a
    long rule's page in place. Its page from before sits at the cut slug;
    senses' keptPage sends the rule back there while that page holds it. */
export function prefSlug(p: Pick<PrefPayload, 'kind' | 'match'>): string {
  const plain = `pref/${p.kind}-${slugify(p.match)}`
  return slugCuts(p.match) ? `${plain}--${hash64(prefKey(p)).slice(0, 6)}` : plain
}

/** The line an older MEW writes on a rule it let go (senses'
    forgottenPrefPage, and forgottenRulePage for a learned rule). */
export const LET_GO = /^(.+?) — let go of this rule; MEW no longer applies it\.$/

/** The rule an older "let go" page at `slug` names: its words, under the kind
    the slug holds before them (pref/<kind>-<slug of the words>, and for words
    whose slug is cut, that and the `--` and 6 hex prefSlug adds). Null when
    the page is no let-go page for a rule at that slug. */
export function letGoPref(slug: string, body: string): Pick<PrefPayload, 'kind' | 'match'> | null {
  const name = LET_GO.exec(body.trim())?.[1]
  if (name === undefined || !slug.startsWith('pref/')) return null
  const tail = `-${slugify(name)}`
  const base = slug.replace(/--[0-9a-f]{6}$/, '')
  if (!base.endsWith(tail) || base.length <= 5 + tail.length) return null
  const kind = base.slice(5, -tail.length) as PrefPayload['kind']
  /* a suffixed slug is the rule's own: its 6 hex are the rule's key's */
  return base === slug || prefSlug({ kind, match: name }) === slug ? { kind, match: name } : null
}

/** 64-bit non-cryptographic hash (cyrb53's mixing, both lanes kept), as 16
    hex chars. It detects change and names a long rule's page; it guards
    nothing. */
export function hash64(s: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')
}

/** rule/<slug(match)>: today's slug */
export function ruleSlug(match: string): string {
  return `rule/${slugify(match)}`
}

/** Every row a record carries (the inverse of recordOf, many rows per log). */
export function eventsOf(r: MemRecord): MemoryEvent[] {
  if (r.rec === 'preference' || r.rec === 'learned_rule') return r.event ? [r.event] : []
  if (r.rec === 'events' || r.rec === 'weekly_summary') return r.events
  return []
}

type EventCopy = { event: MemoryEvent; pageBy: string }

/** The merged day: revisioned marks first, then origin, edit time and page id. */
export function mergedEvents(records: readonly (MemRecord | null)[]): MemoryEvent[] {
  const copies = new Map<string, EventCopy[]>()
  const marks = new Map<string, EventMark[]>()
  for (const record of records) {
    if (record?.rec !== 'events' && record?.rec !== 'weekly_summary') continue
    for (const event of record.events) {
      const list = copies.get(event.id) ?? []
      list.push({ event, pageBy: record.by })
      copies.set(event.id, list)
    }
    for (const mark of record.marks ?? []) {
      const list = marks.get(mark.id) ?? []
      list.push(mark)
      marks.set(mark.id, list)
      if (mark.state === 'restored' && mark.event) {
        const list = copies.get(mark.id) ?? []
        list.push({ event: mark.event, pageBy: mark.by })
        copies.set(mark.id, list)
      }
    }
  }

  const out: MemoryEvent[] = []
  for (const [id, candidates] of copies) {
    const latest = marks.get(id) ?? []
    const revision = Math.max(0, ...latest.map((mark) => mark.revision))
    const atTop = latest.filter((mark) => mark.revision === revision)
    if (atTop.length && atTop.every((mark) => mark.state === 'removed')) continue
    const origin = candidates.filter((copy) => copy.pageBy === copy.event.by)
    const pool = origin.length ? origin : candidates
    pool.sort((a, b) => {
      const edit = (b.event.foldedAt ?? b.event.ts) - (a.event.foldedAt ?? a.event.ts)
      return edit || a.pageBy.localeCompare(b.pageBy)
    })
    if (pool[0]) out.push(pool[0].event)
  }
  return out.sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id))
}

/* ── the fence ─────────────────────────────────────────────────────── */

export type FenceRead =
  | { ok: true; value: unknown }
  | { ok: false; code: 'record/no-fence' | 'record/broken-fence'; detail: string }

/** The record fence is the LAST line that is exactly ```json, closed by the
    next line that is exactly ```. Line-based on purpose: a fence marker inside
    the readable text never sits alone on its line, and inside the fence every
    string is JSON-escaped, so no payload can close it early. */
export function readFence(body: string): FenceRead {
  const lines = body.split(/\r?\n/)
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!/^```json$/i.test(lines[i].trim())) continue
    let end = -1
    for (let j = i + 1; j < lines.length && end < 0; j++) if (lines[j].trim() === '```') end = j
    if (end < 0) return { ok: false, code: 'record/broken-fence', detail: 'the fence never closes' }
    try {
      return { ok: true, value: JSON.parse(lines.slice(i + 1, end).join('\n')) }
    } catch (err) {
      return { ok: false, code: 'record/broken-fence', detail: String(err).slice(0, 160) }
    }
  }
  return { ok: false, code: 'record/no-fence', detail: 'no ```json block' }
}

/** "45m · work · morning": what a learned rule fills */
export function ruleDims(r: LearnedRule): string {
  return [
    r.durationMin != null ? `${r.durationMin}m` : null,
    r.tag ?? null,
    r.window ?? null,
    r.attention === 'background' ? 'background' : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/* ── parsing ───────────────────────────────────────────────────────── */

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

const STATUSES: readonly RecordStatus[] = ['active', 'retired', 'dismissed']

function isRow(v: unknown): v is MemoryEvent {
  return (
    isObj(v) &&
    isStr(v.id) &&
    isNum(v.ts) &&
    isStr(v.kind) &&
    isStr(v.dayKey) &&
    (v.by === undefined || isStr(v.by))
  )
}

function isPref(v: unknown): v is PrefPayload {
  /* the rc1 reader's own test, so both builds agree on what a pref is */
  return isObj(v) && isStr(v.kind) && isStr(v.match) && isStr(v.value)
}

function isRule(v: unknown): v is LearnedRule {
  return isObj(v) && isStr(v.match)
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/

/** The fields a rulebook row carries in `_mew.more`, and the only ones read
    back: the device that made the row, and, on a learned rule, the mark of a
    rule a delete in the brain let go. A page cannot add anything else to a
    rule row.
    A new rule-row field needs RECORD_V + 1. Every top-level field of a rule
    row past id, ts, kind, dayKey, pref and rule travels in `_mew.more`, and a
    build reads back only the fields listed here: an older build at the same
    RECORD_V sets a newer field aside, its reconcile re-sends the page without
    it, and the field is gone on every device. One version up, an older
    build leaves the page as it is and plans with its own copy
    (record/newer-version). The pin is
    "the fields a rule row carries beside its payload are fixed per RECORD_V"
    in records.test.ts. */
export const MORE_FIELDS: Record<'by' | 'letGo', (v: unknown, rec: StateRec) => boolean> = {
  by: isStr,
  letGo: (v, rec) => rec === 'learned_rule' && v === true,
}

function moreOf(env: Obj, rec: StateRec, warn: WarnFn): Partial<MemoryEvent> {
  if (env.more === undefined) return {}
  const more = isObj(env.more) ? env.more : {}
  const kept: Record<string, unknown> = {}
  for (const [field, reads] of Object.entries(MORE_FIELDS))
    if (Object.hasOwn(more, field) && reads(more[field], rec)) kept[field] = more[field]
  const aside = isObj(env.more) ? Object.keys(more).length - Object.keys(kept).length : 1
  if (aside > 0)
    warn('record/set-aside', `kept the row fields MEW writes; ${aside} other field(s) set aside`)
  return kept
}

/** Read a fence value as a v1 record. */
function fromFence(value: unknown, warn: WarnFn): MemRecord | null {
  const bad = (detail: string) => {
    warn('record/bad-shape', detail)
    return null
  }
  if (!isObj(value)) return bad('the fence is not a JSON object')
  const env = value._mew
  if (env === undefined) {
    warn('record/no-envelope', 'no _mew envelope (an rc1 page)')
    return null
  }
  if (!isObj(env) || !isNum(env.v)) return bad('_mew carries no version')
  if (env.v > RECORD_V) {
    warn('record/newer-version', `written in v${env.v}; this build reads v${RECORD_V}`)
    return null
  }
  switch (env.rec) {
    case 'preference':
    case 'learned_rule': {
      const rec = env.rec
      const status = env.status as RecordStatus
      if (!STATUSES.includes(status)) return bad(`unknown status ${String(env.status)}`)
      if (rec === 'preference' && status === 'dismissed') return bad('a pref is never dismissed')
      if (!isStr(env.key) || !isNum(env.ts) || !isStr(env.by)) return bad('_mew needs key, ts, by')
      const { _mew: _env, ...top } = value
      const base = { rec, status, key: env.key, ts: env.ts, by: env.by }
      /* a rule's identity is its key: a payload that now names another rule
         (its match edited in gbrain) is reported and left as it is */
      const keyChanged = (payload: unknown) => {
        const named =
          rec === 'preference'
            ? isObj(payload) && isStr(payload.kind) && isStr(payload.match)
              ? prefKey(payload as Pick<PrefPayload, 'kind' | 'match'>)
              : null
            : isObj(payload) && isStr(payload.match)
              ? payload.match
              : null
        if (named === null || named === env.key) return false
        warn('record/key-changed', `the payload names another ${rec} than _mew.key`)
        return true
      }
      if (status === 'active') {
        if (rec === 'preference' ? !isPref(top) : !isRule(top))
          return bad(`an active ${rec} needs its payload at the top level`)
        if (keyChanged(top)) return null
        if (!isStr(env.id) || !isStr(env.day)) return bad('_mew needs id and day')
        const event = {
          ...moreOf(env, rec, warn),
          id: env.id,
          ts: env.ts,
          kind: rec,
          dayKey: env.day,
          [rec === 'preference' ? 'pref' : 'rule']: top,
        } as MemoryEvent
        return { ...base, event }
      }
      if (Object.keys(top).length) return bad(`a ${status} record carries only _mew`)
      /* learned rules have no tombstone row: a retire there is the page alone */
      if (env.id === undefined || (rec === 'learned_rule' && status === 'retired'))
        return { ...base, event: null }
      if (!isStr(env.id) || !isStr(env.day)) return bad('_mew needs id and day')
      if (env.payload !== undefined && !(rec === 'preference' ? isObj : isRule)(env.payload))
        return bad('the tucked payload is malformed')
      if (keyChanged(env.payload)) return null
      const event = {
        ...moreOf(env, rec, warn),
        id: env.id,
        ts: env.ts,
        kind: rec === 'preference' ? 'forgotten_pref' : 'dismissed_rule',
        dayKey: env.day,
        ...(env.payload !== undefined
          ? { [rec === 'preference' ? 'pref' : 'rule']: env.payload }
          : {}),
      } as MemoryEvent
      return { ...base, event }
    }
    case 'events':
    case 'weekly_summary': {
      const period = env.rec === 'events' ? env.day : env.week
      if (!isStr(period) || !isStr(env.by)) return bad('_mew needs its period and by')
      if (!Array.isArray(value.events)) return bad('events is not a list')
      const bent = value.events.findIndex((e) => !isRow(e))
      if (bent >= 0) return bad(`event ${bent} needs id, ts, kind, dayKey`)
      const marks = value.marks ?? []
      if (!Array.isArray(marks)) return bad('marks is not a list')
      const badMark = marks.findIndex(
        (mark) =>
          !isObj(mark) ||
          !isStr(mark.id) ||
          !isStr(mark.day) ||
          !isStr(mark.by) ||
          !isNum(mark.revision) ||
          mark.revision < 1 ||
          (mark.state !== 'removed' && mark.state !== 'restored') ||
          (mark.state === 'restored' && !isRow(mark.event)) ||
          (mark.event !== undefined && !isRow(mark.event))
      )
      if (badMark >= 0) return bad(`mark ${badMark} is malformed`)
      /* A page carries only the rows that belong to it: a day page that
         day's events, a week page that week's summaries, and marks only on a
         day page, for that day. A rule row or another day's event reaches
         memory through its own page or not at all, so the rest is set aside
         with one warning and the page reads as what it may hold. */
      const rec = env.rec
      const belongs = (event: MemoryEvent) =>
        rec === 'events'
          ? isDayEvent(event) && event.dayKey === period
          : event.kind === 'weekly_summary' &&
            DAY_KEY.test(event.dayKey) &&
            isoWeekKey(event.dayKey) === period
      const events = (value.events as MemoryEvent[]).filter(belongs)
      const kept = (marks as EventMark[]).filter(
        (mark) =>
          rec === 'events' &&
          mark.day === period &&
          (mark.event === undefined || (mark.event.id === mark.id && belongs(mark.event)))
      )
      const aside = value.events.length - events.length + marks.length - kept.length
      if (aside > 0)
        warn(
          'record/set-aside',
          `kept the rows that belong to ${period}; ${aside} other(s) set aside`
        )
      return {
        rec,
        period,
        by: env.by,
        events,
        ...(kept.length ? { marks: kept } : {}),
      }
    }
    case 'chat_digest': {
      if (!isStr(env.day) || !isNum(env.ts) || !isStr(env.by)) return bad('_mew needs day, ts, by')
      if (!Array.isArray(value.lines) || !value.lines.every(isStr)) return bad('lines are not text')
      return { rec: 'chat_digest', day: env.day, lines: value.lines, ts: env.ts, by: env.by }
    }
    case 'meta': {
      if (!isNum(value.format) || !isStr(value.brainId) || !isNum(value.migratedAt))
        return bad('meta needs format, brainId, migratedAt')
      return {
        rec: 'meta',
        format: value.format,
        brainId: value.brainId,
        migratedAt: value.migratedAt,
      }
    }
    default:
      return bad(`unknown record ${String(env.rec)}`)
  }
}

/** Parse a page body back into its record: null, with one named warning, on
    anything this build cannot read exactly. */
export function parseRecord(body: string, warn: WarnFn = () => {}): MemRecord | null {
  const f = readFence(body)
  if (!f.ok) {
    warn(f.code, f.detail)
    return null
  }
  return fromFence(f.value, warn)
}

/** The active preference a pref page holds, from an rc1 page or a v1 page;
    null for a retired record, a broken fence, or anything else. This is the
    reader behind senses' parsePrefBody. */
export function prefFromBody(body: string): PrefPayload | null {
  const f = readFence(body)
  if (!f.ok || !isObj(f.value)) return null
  if (f.value._mew === undefined) return isPref(f.value) ? f.value : null
  const r = fromFence(f.value, () => {})
  return r?.rec === 'preference' && r.status === 'active' ? (r.event?.pref ?? null) : null
}
