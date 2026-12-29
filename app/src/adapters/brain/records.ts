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
   fence, so a person's whitespace edit is not a change. */

import type { LearnedRule } from '../../domain/prefs'
import { prefKey } from '../../domain/prefMerge'
import type { MemoryEvent, MemoryKind, PrefPayload } from '../../domain/types'
import { fmtTime } from '../../domain/time'

/** brain-safe slugs: lowercase alnum + hyphens, collapsed and trimmed */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '')
}

/** the record format this build writes and fully understands */
export const RECORD_V = 1
/** the one tag the change feed filters on */
export const RECORD_TAG = 'mew-record'
export const META_SLUG = 'mew/meta'

/** what a page holds — also its tag, stable for the life of the slug */
export type RecKind =
  'preference' | 'learned_rule' | 'events' | 'weekly_summary' | 'chat_digest' | 'meta'
export type StateRec = 'preference' | 'learned_rule'
export type RecordStatus = 'active' | 'retired' | 'dismissed'

/** Which page every memory kind lives on. Exhaustive by type, so a new
    MemoryKind fails to compile here until it has a home. */
const REC_OF: Record<MemoryKind, RecKind> = {
  preference: 'preference',
  forgotten_pref: 'preference',
  learned_rule: 'learned_rule',
  dismissed_rule: 'learned_rule',
  weekly_summary: 'weekly_summary',
  completed: 'events',
  rolled: 'events',
  drift: 'events',
  interruption: 'events',
  nudge_outcome: 'events',
  rest_kept: 'events',
  rest_skipped: 'events',
}

export function recOf(kind: MemoryKind): RecKind {
  return REC_OF[kind]
}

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

/** A log page: one day's events, or one ISO week's summaries, per device. */
export interface LogRecord {
  rec: 'events' | 'weekly_summary'
  /** a dayKey for events, an ISO week key (2026-w53) for summaries */
  period: string
  by: string
  events: MemoryEvent[]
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

export type WarnFn = (code: RecordWarning, detail: string) => void

/* ── slugs ─────────────────────────────────────────────────────────── */

/** pref/<kind>-<slug(match)>: today's slug, so pages upgrade in place */
export function prefSlug(p: Pick<PrefPayload, 'kind' | 'match'>): string {
  return `pref/${p.kind}-${slugify(p.match)}`
}

/** rule/<slug(match)>: today's slug */
export function ruleSlug(match: string): string {
  return `rule/${slugify(match)}`
}

export function dayLogSlug(day: string, by: string): string {
  return `mew/log/${day}-${slugify(by)}`
}

export function weekLogSlug(week: string, by: string): string {
  return `mew/log/${week}-${slugify(by)}`
}

/** week/<day>-chat: the slug condenseChatPage already writes */
export function digestSlug(day: string): string {
  return `week/${day}-chat`
}

/** The ISO week a dayKey falls in, as `<isoYear>-w<ww>` (2026-12-29 →
    2026-w53, 2025-12-29 → 2026-w01). Calendar math in UTC, so no time zone
    or DST shift can move a day into the wrong week. */
export function isoWeekKey(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  const x = new Date(Date.UTC(y, m - 1, d))
  x.setUTCDate(x.getUTCDate() + 4 - (x.getUTCDay() || 7)) // the week's Thursday
  const year = x.getUTCFullYear()
  const week = Math.ceil(((x.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7)
  return `${year}-w${String(week).padStart(2, '0')}`
}

/** A pref key splits back into kind and match (PrefKind never holds ':'). */
function splitPrefKey(key: string): { kind: string; match: string } {
  const at = key.indexOf(':')
  return at < 0 ? { kind: key, match: '' } : { kind: key.slice(0, at), match: key.slice(at + 1) }
}

/** A rulebook page's slug, decided by its key alone, so every device agrees
    with no lookup. The key whose match reads exactly as its slug (hyphens read
    as spaces, except between digits: "deep work", "the deck", "gym",
    "2026-12-29") keeps today's plain slug, so
    those pages upgrade in place. Every other spelling that slugifies the same
    ("deep-work", "gym!", "1:1 with dana", an emoji, a match cut at 64) takes
    `--<6 hex of its key>`. slugify never emits "--", so a suffixed slug can
    never equal a plain one, and two plain keys never share a slug. A rule
    that moved off its rc1 slug leaves that page behind; migration (S6)
    retires it. */
export function stateSlug(rec: StateRec, key: string): string {
  const { prefix, match } =
    rec === 'preference'
      ? { prefix: `pref/${splitPrefKey(key).kind}-`, match: splitPrefKey(key).match }
      : { prefix: 'rule/', match: key }
  const plain = slugify(match)
  /* read the slug back as words: a hyphen is a space, except between two
     digits, so a date like 2026-12-29 keeps its plain slug too */
  return match === plain.replace(/-(?!\d)|(?<!\d)-/g, ' ')
    ? `${prefix}${plain}`
    : `${prefix}${plain}--${hash64(key).slice(0, 6)}`
}

/** The page a record lives on. */
export function recordSlug(r: MemRecord): string {
  switch (r.rec) {
    case 'preference':
    case 'learned_rule':
      return stateSlug(r.rec, r.key)
    case 'events':
      return dayLogSlug(r.period, r.by)
    case 'weekly_summary':
      return weekLogSlug(r.period, r.by)
    case 'chat_digest':
      return digestSlug(r.day)
    case 'meta':
      return META_SLUG
  }
}

/* ── building records from local rows ──────────────────────────────── */

/** The identity of a rulebook row, or null for any other kind (or a row with
    no payload to key it by). */
export function stateKey(ev: MemoryEvent): string | null {
  const rec = REC_OF[ev.kind]
  if (rec === 'preference') return ev.pref ? prefKey(ev.pref) : null
  if (rec === 'learned_rule') return ev.rule ? ev.rule.match : null
  return null
}

/** The rulebook page a row renders to: preference → active, forgotten_pref →
    retired, learned_rule → active, dismissed_rule → dismissed. Null for any
    other kind. */
export function stateRecord(ev: MemoryEvent, by: string): StateRecord | null {
  const key = stateKey(ev)
  if (key === null) return null
  const status: RecordStatus =
    ev.kind === 'forgotten_pref' ? 'retired' : ev.kind === 'dismissed_rule' ? 'dismissed' : 'active'
  return { rec: REC_OF[ev.kind] as StateRec, status, key, ts: ev.ts, by, event: ev }
}

/** A retire with no row behind it. */
export function retiredRecord(rec: StateRec, key: string, ts: number, by: string): StateRecord {
  return { rec, status: 'retired', key, ts, by, event: null }
}

/** The page a single row belongs on, holding just that row. */
export function recordOf(ev: MemoryEvent, by: string): MemRecord | null {
  const rec = REC_OF[ev.kind]
  if (rec === 'preference' || rec === 'learned_rule') return stateRecord(ev, by)
  if (rec === 'weekly_summary') return { rec, period: isoWeekKey(ev.dayKey), by, events: [ev] }
  return { rec: 'events', period: ev.dayKey, by, events: [ev] }
}

/** Every row a record carries (the inverse of recordOf, many rows per log). */
export function eventsOf(r: MemRecord): MemoryEvent[] {
  if (r.rec === 'preference' || r.rec === 'learned_rule') return r.event ? [r.event] : []
  if (r.rec === 'events' || r.rec === 'weekly_summary') return r.events
  return []
}

/* ── canonical JSON and the hash ───────────────────────────────────── */

/** Sorted-key JSON with no whitespace: the form MEW hashes. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null'
  if (Array.isArray(v)) return `[${v.map((x) => canonicalJson(x ?? null)).join(',')}]`
  const o = v as Record<string, unknown>
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined && typeof o[k] !== 'function')
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`
}

/** 64-bit non-cryptographic hash (cyrb53's mixing, both lanes kept), as 16
    hex chars. It detects change; it guards nothing. */
function hash64(s: string): string {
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

/** The hash covers what a record says, not which device rendered it: the
    envelope's `by` is left out, so two devices rendering one row agree. An
    event's own `by` (where it was created) is part of the row and counts. */
function hashValue(v: unknown): string {
  return hash64(canonicalJson(withoutRenderer(v)))
}

function withoutRenderer(v: unknown): unknown {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return v
  const { _mew: env, ...rest } = v as Record<string, unknown>
  if (env === null || typeof env !== 'object' || Array.isArray(env)) return v
  const { by: _by, ...kept } = env as Record<string, unknown>
  return { ...rest, _mew: kept }
}

/** Deep copy with object keys sorted, so rendering never depends on the order
    a row's fields were assigned in. */
function sorted<T>(v: T): T {
  if (v === null || typeof v !== 'object') return v
  if (Array.isArray(v)) return v.map(sorted) as T
  const o = v as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(o).sort()) if (o[k] !== undefined) out[k] = sorted(o[k])
  return out as T
}

/* ── the fence ─────────────────────────────────────────────────────── */

type FenceRead =
  | { ok: true; value: unknown }
  | { ok: false; code: 'record/no-fence' | 'record/broken-fence'; detail: string }

/** The record fence is the LAST line that is exactly ```json, closed by the
    next line that is exactly ```. Line-based on purpose: a fence marker inside
    the readable text never sits alone on its line, and inside the fence every
    string is JSON-escaped, so no payload can close it early. */
function readFence(body: string): FenceRead {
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

/** The hash of a body's fence (canonical JSON), or null when there is none
    to read. Rewording the text above the fence, or re-indenting the JSON,
    keeps it; changing any value changes it. */
export function recordHash(body: string): string | null {
  const f = readFence(body)
  return f.ok ? hashValue(f.value) : null
}

/* ── gbrain's content gate ─────────────────────────────────────────
   At the pin, put_page hard-fails when the title or the body's first 2048
   bytes match one of gbrain's junk patterns (src/core/content-sanity.ts,
   BUILT_IN_JUNK_PATTERNS), and text a person types can match: a line that
   starts "access denied", or "verify you are human" anywhere, fence included.
   Every pattern needs a literal space after its first word, so MEW breaks
   each match there: a no-break space in readable text (it reads the same),
   \u0020 inside the fence (JSON.parse reads a plain space, so the record and
   its hash are exact). The title-only patterns ("Forbidden", "404") match a
   whole title, and every title here carries a fixed part. */
const GATE: readonly RegExp[] = [
  /attention required.*cloudflare/i,
  /just a moment\.\.\.[\s\S]{0,500}cdn-cgi\/challenge-platform/i,
  /cloudflare ray id:/i,
  /^\s*access denied\b/im,
  /verify you are (a )?human|captcha required|please complete the security check/i,
]

/** `text` with every gate phrase broken at its first inner space by `space`. */
export function clearOfGate(text: string, space: string): string {
  let out = text
  for (let hit = true; hit;) {
    hit = false
    for (const re of GATE) {
      const m = re.exec(out)
      if (!m) continue
      const lead = m[0].search(/\S/)
      const at = m[0].indexOf(' ', lead)
      if (at < 0) continue
      out = `${out.slice(0, m.index + at)}${space}${out.slice(m.index + at + 1)}`
      hit = true
    }
  }
  return out
}

/** readable text and titles: a no-break space */
const NBSP = '\u00a0'
/** inside JSON strings: an escape JSON.parse reads as a plain space */
const JSON_SPACE = '\\u0020'

/* ── rendering ─────────────────────────────────────────────────────── */

/** readable text: one line, no fence markers, so nothing a person or a
    payload says can open a fence or a gbrain timeline split */
function oneLine(s: string): string {
  return s.replace(/\s+/g, ' ').replace(/`{3,}/g, '`').trim()
}

function cap(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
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

const LET_GO = 'let go of this rule; MEW plans without it now.'

/** The envelope's fixed field order, then the row's identity. */
function stateEnvelope(r: StateRecord): Record<string, unknown> {
  const env: Record<string, unknown> = {
    v: RECORD_V,
    rec: r.rec,
    status: r.status,
    key: r.key,
    ts: r.event ? r.event.ts : r.ts,
    by: r.by,
  }
  if (r.event) {
    const { id, ts: _ts, kind: _kind, dayKey, pref, rule, ...more } = r.event
    env.id = id
    env.day = dayKey
    /* a tombstone keeps its row's payload inside _mew, off the top level */
    const payload = r.rec === 'preference' ? pref : rule
    if (r.status !== 'active' && payload) env.payload = sorted(payload)
    if (Object.keys(more).length) env.more = sorted(more)
  }
  return env
}

function renderState(r: StateRecord): {
  title: string
  text: string
  fence: string
  tags: string[]
} {
  const env = stateEnvelope(r)
  const active = r.status === 'active' && r.event
  const payload = active ? (r.rec === 'preference' ? r.event!.pref : r.event!.rule) : null
  /* payload keys sorted, `_mew` last: the rc1 reader looks only at the top */
  const fenceObj = payload ? { ...sorted(payload), _mew: env } : { _mew: env }
  const fence = JSON.stringify(fenceObj, null, 2)

  if (r.rec === 'preference') {
    const kind = splitPrefKey(r.key).kind
    const tags = ['mew', RECORD_TAG, 'preference', kind]
    const p = active ? r.event!.pref! : null
    const match = oneLine(p?.match ?? r.event?.pref?.match ?? splitPrefKey(r.key).match)
    if (p) {
      const head = `${match} → ${oneLine(p.value)}`
      const stated = oneLine(p.stated ?? '')
      return { title: head, text: stated ? `${head}\n\nstated: "${stated}"` : head, fence, tags }
    }
    return { title: `${match} — let go`, text: `${match} — ${LET_GO}`, fence, tags }
  }

  const tags = ['mew', RECORD_TAG, 'learned_rule']
  const match = oneLine(r.event?.rule?.match ?? r.key)
  if (active) {
    const head = `${match} → ${oneLine(ruleDims(r.event!.rule!)) || 'confirmed'}`
    return {
      title: head,
      text: `${head}\n\nlearned from what you repeatedly do, confirmed by you`,
      fence,
      tags,
    }
  }
  if (r.status === 'dismissed')
    return {
      title: `${match} — passed on`,
      text: `${match} — you passed on this pattern; MEW leaves it to you.`,
      fence,
      tags,
    }
  return { title: `${match} — let go`, text: `${match} — ${LET_GO}`, fence, tags }
}

const OUTCOME = { accepted: 'taken', declined: 'passed on', ignored: 'let pass' } as const

/** One readable line per row, in the senses voice ("rolled", never "missed"). */
function eventLine(e: MemoryEvent): string {
  const at = e.startMin != null ? `${fmtTime(e.startMin)} ` : ''
  const title = e.title ? ` — ${oneLine(e.title)}` : ''
  switch (e.kind) {
    case 'completed': {
      const size = e.plannedMin != null ? ` (${e.plannedMin}m${e.deep ? ', deep' : ''})` : ''
      return `${at}completed${title}${size}`
    }
    case 'rolled':
      return `${at}rolled${title}`
    case 'drift':
      return `${at}drift${title}`
    case 'interruption':
      return `${at}interruption${title}`
    case 'nudge_outcome':
      return `nudge${e.nudgeType ? ` ${e.nudgeType}` : ''}: ${OUTCOME[e.outcome ?? 'ignored']}`
    case 'rest_kept':
      return 'rest day kept'
    case 'rest_skipped':
      return 'rest day carried open work'
    case 'weekly_summary': {
      const s = e.summary
      if (!s) return `week from ${e.dayKey}`
      return (
        `week from ${e.dayKey}: ${s.completed} completed · ${s.rolled} rolled · ` +
        `${s.deepMin}m deep · rest ${s.restKept} kept, ${s.restSkipped} carried work · ` +
        `${s.drifts} drift${s.drifts === 1 ? '' : 's'}`
      )
    }
    default:
      return `${e.kind}${title}`
  }
}

/** rows in a stable order, so the same set always renders the same bytes */
function byTime(a: MemoryEvent, b: MemoryEvent): number {
  return a.ts - b.ts || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

function renderLog(r: LogRecord): { title: string; text: string; fence: string; tags: string[] } {
  const events = [...r.events].sort(byTime)
  const env =
    r.rec === 'events'
      ? { v: RECORD_V, rec: r.rec, day: r.period, by: r.by }
      : { v: RECORD_V, rec: r.rec, week: r.period, by: r.by }
  /* one verbatim row per line: a diff of a day page reads as rows */
  const rows = events.map((e) => `    ${JSON.stringify(sorted(e))}`)
  const fence = `{\n  "_mew": ${JSON.stringify(env)},\n  "events": [${
    rows.length ? `\n${rows.join(',\n')}\n  ` : ''
  }]\n}`
  const heading = r.rec === 'events' ? `# ${r.period}` : `# week ${r.period}`
  const lines = events.map((e) => `- ${eventLine(e)}`)
  return {
    title: `${r.rec === 'events' ? r.period : `week ${r.period}`} · ${r.by}`,
    text: lines.length ? `${heading}\n\n${lines.join('\n')}` : heading,
    fence,
    tags: ['mew', RECORD_TAG, r.rec],
  }
}

/** A short guide on the meta page, for whoever opens the brain. */
const META_GUIDE = [
  "# MEW's memory",
  '',
  'MEW keeps its memory here as pages tagged mew-record: the standing rules you',
  'gave it (pref/…), the rules it learned with you (rule/…), and a log for each',
  'day and week from each device (mew/log/…).',
  '',
  'Each page ends with a JSON block. MEW reads only that block; the lines above',
  'it are for you.',
  '',
  '- To change a rule, edit its JSON and keep its "match" and the "_mew" part',
  '  as they are. MEW applies the change on its next sync and tells you in chat,',
  '  with a way back.',
  '- To rename a rule, tell MEW in chat. A page whose "match" was edited stays',
  '  as it is, and MEW lets you know.',
  '- To let a rule go, delete its page. MEW keeps its own copy for 30 days, so',
  '  you can bring it back.',
  '- Reword the lines above a block as you like; MEW reads only the block.',
].join('\n')

function renderBody(text: string, fence: string): string {
  return `${clearOfGate(text, NBSP)}\n\n\`\`\`json\n${clearOfGate(fence, JSON_SPACE)}\n\`\`\`\n`
}

/** Render a record to its page. */
export function renderRecord(r: MemRecord): RecordPage {
  let type: string
  let parts: { title: string; text: string; fence: string; tags: string[] }
  switch (r.rec) {
    case 'preference':
    case 'learned_rule':
      type = 'pref'
      parts = renderState(r)
      break
    case 'events':
    case 'weekly_summary':
      type = 'log'
      parts = renderLog(r)
      break
    case 'chat_digest': {
      type = 'week'
      const value = {
        _mew: { v: RECORD_V, rec: r.rec, day: r.day, ts: r.ts, by: r.by },
        lines: r.lines,
      }
      const listed = r.lines.map((l) => `- ${oneLine(l)}`)
      parts = {
        title: `chat — ${r.day}, distilled`,
        text: `# chat — ${r.day}, distilled${listed.length ? `\n\n${listed.join('\n')}` : ''}`,
        fence: JSON.stringify(value, null, 2),
        tags: ['mew', RECORD_TAG, r.rec],
      }
      break
    }
    case 'meta': {
      type = 'meta'
      const value = {
        _mew: { v: RECORD_V, rec: r.rec },
        format: r.format,
        brainId: r.brainId,
        migratedAt: r.migratedAt,
      }
      parts = {
        title: "MEW's memory",
        text: META_GUIDE,
        fence: JSON.stringify(value, null, 2),
        tags: ['mew', RECORD_TAG, r.rec],
      }
      break
    }
  }
  return {
    slug: recordSlug(r),
    type,
    title: clearOfGate(cap(oneLine(parts.title), 120), NBSP),
    tags: parts.tags,
    body: renderBody(parts.text, parts.fence),
    hash: hashValue(JSON.parse(parts.fence)),
  }
}

/** The exact put_page content: frontmatter, then the body. Every frontmatter
    value is JSON-quoted (a valid YAML double-quoted scalar): unquoted, js-yaml
    reads a title of 7:00 as the number 420 and gbrain's put_page fails. */
export function recordMarkdown(page: Pick<RecordPage, 'type' | 'title' | 'tags' | 'body'>): string {
  return [
    '---',
    `type: ${JSON.stringify(page.type)}`,
    `title: ${JSON.stringify(page.title)}`,
    `tags: [${page.tags.map((t) => JSON.stringify(t)).join(', ')}]`,
    '---',
    '',
    page.body,
  ].join('\n')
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
        const more = isObj(env.more) ? env.more : {}
        const event = {
          ...more,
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
      const more = isObj(env.more) ? env.more : {}
      const event = {
        ...more,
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
      return { rec: env.rec, period, by: env.by, events: value.events as MemoryEvent[] }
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
