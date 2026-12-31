/* The record writer (MEMORY S1's format; split out in S3 so first paint
   carries only the reader). Renders a record to its page, deterministically:
   the slug, the readable lines, the one ```json fence and its hash, with
   gbrain's content gate kept clear. The format itself is described in
   records.ts. Pure: the caller hands in the device id and every time. */

import { PAGE_OF, isStateRef, isoWeekKey, stateKeyOf, type PageRef } from '../../domain/memorySync'
import type { MemoryEvent, MemoryKind } from '../../domain/types'
import { fmtTime } from '../../domain/time'
import {
  META_SLUG,
  RECORD_TAG,
  RECORD_V,
  readFence,
  ruleDims,
  slugify,
  type LogRecord,
  type MemRecord,
  type RecKind,
  type RecordStatus,
  type RecordPage,
  type StateRec,
  type StateRecord,
} from './records'

export { isoWeekKey }

/* ── slugs ─────────────────────────────────────────────────────────── */

/** Which page a memory kind lives on (domain/memorySync owns the map). */
export function recOf(kind: MemoryKind): RecKind {
  return PAGE_OF[kind]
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

/** The page a PageRef names, for this device. */
export function slugOfRef(ref: PageRef, by: string): string {
  if (isStateRef(ref)) return stateSlug(ref.rec, ref.key)
  return ref.rec === 'events' ? dayLogSlug(ref.day, by) : weekLogSlug(ref.week, by)
}

/* ── building records from local rows ──────────────────────────────── */

/** The identity of a rulebook row, or null for any other kind (or a row with
    no payload to key it by). */
export const stateKey = stateKeyOf

/** The rulebook page a row renders to: preference → active, forgotten_pref →
    retired, learned_rule → active, dismissed_rule → dismissed. Null for any
    other kind. */
export function stateRecord(ev: MemoryEvent, by: string): StateRecord | null {
  const key = stateKey(ev)
  if (key === null) return null
  const status: RecordStatus =
    ev.kind === 'forgotten_pref' ? 'retired' : ev.kind === 'dismissed_rule' ? 'dismissed' : 'active'
  return { rec: PAGE_OF[ev.kind] as StateRec, status, key, ts: ev.ts, by, event: ev }
}

/** A retire with no row behind it. */
export function retiredRecord(rec: StateRec, key: string, ts: number, by: string): StateRecord {
  return { rec, status: 'retired', key, ts, by, event: null }
}

/** The page a single row belongs on, holding just that row. */
export function recordOf(ev: MemoryEvent, by: string): MemRecord | null {
  const rec = PAGE_OF[ev.kind]
  if (rec === 'preference' || rec === 'learned_rule') return stateRecord(ev, by)
  if (rec === 'weekly_summary') return { rec, period: isoWeekKey(ev.dayKey), by, events: [ev] }
  return { rec: 'events', period: ev.dayKey, by, events: [ev] }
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
    case 'nudge_mute':
      return `nudge${e.nudgeType ? ` ${e.nudgeType}` : ''}: muted`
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
  const marks = [...(r.marks ?? [])].sort(
    (a, b) =>
      a.id.localeCompare(b.id) ||
      a.revision - b.revision ||
      a.by.localeCompare(b.by) ||
      a.state.localeCompare(b.state)
  )
  const markRows = marks.map((mark) => `    ${JSON.stringify(sorted(mark))}`)
  const fence = `{\n  "_mew": ${JSON.stringify(env)},\n  "events": [${
    rows.length ? `\n${rows.join(',\n')}\n  ` : ''
  }]${markRows.length ? `,\n  "marks": [\n${markRows.join(',\n')}\n  ]` : ''}\n}`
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
