/* ICS import — consume an exported calendar (.ics) as external events through
   the same merge pipeline as live sync. Built against real Google exports:
   folded lines, TZID datetimes across zones, weekly/daily RRULEs with
   BYDAY/UNTIL/COUNT/INTERVAL, EXDATE, and RECURRENCE-ID instance overrides.
   All-day events (VALUE=DATE, or a local midnight→midnight span) arrive as
   all-day entries (#27); monthly/yearly rules are skipped (counted, reported). */

import { addDaysKey, dayKey, fromDayKey, minOfDay } from '../../domain/time'
import { allDaySpan, midnightSpan, MORNING_PIECE, timedDays } from './allDay'
import type { RemoteEvent } from './types'

/* ── line unfolding + property parsing ───────────────────────────── */

interface Prop {
  name: string
  params: Record<string, string>
  value: string
}

function unfold(text: string): string[] {
  const raw = text.split(/\r?\n/)
  const out: string[] = []
  for (const line of raw) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && out.length) {
      out[out.length - 1] += line.slice(1)
    } else if (line.length) {
      out.push(line)
    }
  }
  return out
}

function parseProp(line: string): Prop | null {
  const colon = line.indexOf(':')
  if (colon < 0) return null
  const head = line.slice(0, colon)
  const value = line.slice(colon + 1)
  const [name, ...paramParts] = head.split(';')
  const params: Record<string, string> = {}
  for (const p of paramParts) {
    const eq = p.indexOf('=')
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '')
  }
  return { name: name.toUpperCase(), params, value }
}

/* ── zoned datetime → epoch (no TZ database: derive the zone's offset
      at that instant via Intl, then correct) ───────────────────────── */

interface DtParts {
  y: number
  mo: number
  d: number
  h: number
  mi: number
  s: number
}

function parseDtValue(v: string): { parts: DtParts; utc: boolean; dateOnly: boolean } | null {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/)
  if (!m) return null
  return {
    parts: {
      y: +m[1],
      mo: +m[2],
      d: +m[3],
      h: m[4] != null ? +m[4] : 0,
      mi: m[5] != null ? +m[5] : 0,
      s: m[6] != null ? +m[6] : 0,
    },
    utc: m[7] === 'Z',
    dateOnly: m[4] == null,
  }
}

const offsetCache = new Map<string, number>()

/** Minutes east of UTC for `tzid` at the given UTC instant. */
function zoneOffsetMin(tzid: string, utcMs: number): number {
  const key = `${tzid}|${Math.floor(utcMs / 900000)}` // 15-min buckets
  const hit = offsetCache.get(key)
  if (hit != null) return hit
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tzid,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
  const p: Record<string, number> = {}
  for (const part of dtf.formatToParts(utcMs)) {
    if (part.type !== 'literal') p[part.type] = +part.value
  }
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)
  const off = Math.round((asUtc - Math.floor(utcMs / 60000) * 60000) / 60000)
  offsetCache.set(key, off)
  return off
}

/** Epoch ms for wall-clock `parts` in `tzid` (undefined tzid = device-local). */
export function partsToEpoch(parts: DtParts, tzid: string | undefined, utc: boolean): number {
  if (utc) return Date.UTC(parts.y, parts.mo - 1, parts.d, parts.h, parts.mi, parts.s)
  if (!tzid) return new Date(parts.y, parts.mo - 1, parts.d, parts.h, parts.mi, parts.s).getTime()
  const guess = Date.UTC(parts.y, parts.mo - 1, parts.d, parts.h, parts.mi, parts.s)
  try {
    let off = zoneOffsetMin(tzid, guess)
    let epoch = guess - off * 60000
    // re-derive once in case the first guess straddled a DST transition
    off = zoneOffsetMin(tzid, epoch)
    epoch = guess - off * 60000
    return epoch
  } catch {
    return new Date(parts.y, parts.mo - 1, parts.d, parts.h, parts.mi, parts.s).getTime()
  }
}

function propToEpoch(p: Prop): { epoch: number; dateOnly: boolean } | null {
  if (p.params.VALUE === 'DATE') {
    const dv = parseDtValue(p.value)
    return dv ? { epoch: partsToEpoch(dv.parts, undefined, false), dateOnly: true } : null
  }
  const dv = parseDtValue(p.value)
  if (!dv) return null
  return {
    epoch: partsToEpoch(dv.parts, dv.dateOnly ? undefined : p.params.TZID, dv.utc),
    dateOnly: dv.dateOnly,
  }
}

/* ── VEVENT model ─────────────────────────────────────────────────── */

interface VEvent {
  uid: string
  summary: string
  start: number
  end: number
  dateOnly: boolean
  /** date-only events: the calendar days covered (DTEND is exclusive), ≥ 1 */
  spanDays: number
  cancelled: boolean
  declined: boolean
  optional: boolean
  rrule: Record<string, string> | null
  exdates: number[]
  recurrenceId: number | null
  /* for RRULE expansion we re-derive each occurrence's wall-clock time */
  startProp: Prop
  durationMs: number
}

export interface IcsParseResult {
  calName: string | null
  events: VEvent[]
  skippedRules: number
}

/** Whole calendar days from one DATE's parts to another's — UTC date math, so
    a DST shift in between can never round a day away. */
function daysBetween(a: DtParts, b: DtParts): number {
  return Math.round((Date.UTC(b.y, b.mo - 1, b.d) - Date.UTC(a.y, a.mo - 1, a.d)) / 86400000)
}

export function parseIcs(text: string, ownerEmail?: string): IcsParseResult {
  const lines = unfold(text)
  let calName: string | null = null
  const events: VEvent[] = []
  let skippedRules = 0
  let cur: Prop[] | null = null

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      cur = []
      continue
    }
    if (line === 'END:VEVENT') {
      if (cur) {
        const get = (n: string) => cur!.find((p) => p.name === n)
        const uid = get('UID')?.value ?? ''
        const startP = get('DTSTART')
        const endP = get('DTEND')
        const start = startP ? propToEpoch(startP) : null
        if (!startP || !start) {
          cur = null
          continue
        }
        const end = endP ? propToEpoch(endP) : null
        /* an all-day event covers whole DATES: DTEND's date is exclusive, and a
           missing (or non-later) DTEND means the start day alone (RFC 5545) */
        const endDate = endP ? parseDtValue(endP.value) : null
        const startDate = parseDtValue(startP.value)
        const spanDays =
          start.dateOnly && startDate && endDate
            ? Math.max(1, daysBetween(startDate.parts, endDate.parts))
            : 1
        const endEpoch = start.dateOnly
          ? start.epoch + spanDays * 86400000 // nominal: date-only days are read from keys
          : end && !end.dateOnly
            ? end.epoch
            : start.epoch + 30 * 60000
        const rruleP = get('RRULE')
        let rrule: Record<string, string> | null = null
        if (rruleP) {
          rrule = {}
          for (const part of rruleP.value.split(';')) {
            const eq = part.indexOf('=')
            if (eq > 0) rrule[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1)
          }
          if (rrule.FREQ !== 'WEEKLY' && rrule.FREQ !== 'DAILY') {
            skippedRules++
            cur = null
            continue
          }
        }
        const exdates: number[] = []
        for (const p of cur) {
          if (p.name !== 'EXDATE') continue
          for (const v of p.value.split(',')) {
            const dv = parseDtValue(v.trim())
            if (dv) exdates.push(partsToEpoch(dv.parts, p.params.TZID, dv.utc))
          }
        }
        const recP = get('RECURRENCE-ID')
        const rec = recP ? propToEpoch(recP) : null
        /* the user's own RSVP decides how hard the block is:
           declined → not their event; tentative/needs-action or shows-as-free → optional */
        const owner = ownerEmail?.toLowerCase()
        const myAttendee = owner
          ? cur.find((p) => p.name === 'ATTENDEE' && p.value.toLowerCase().includes(owner))
          : undefined
        const partstat = myAttendee?.params.PARTSTAT?.toUpperCase()
        const declined = partstat === 'DECLINED'
        const optional =
          get('TRANSP')?.value === 'TRANSPARENT' ||
          partstat === 'TENTATIVE' ||
          partstat === 'NEEDS-ACTION'
        events.push({
          uid,
          summary:
            get('SUMMARY')
              ?.value.replace(/\\([,;nN])/g, (_, c) => (c === ',' || c === ';' ? c : '\n'))
              .replace(/\\\\/g, '\\') ?? '(untitled)',
          start: start.epoch,
          end: endEpoch,
          dateOnly: start.dateOnly,
          spanDays,
          cancelled: get('STATUS')?.value === 'CANCELLED',
          declined,
          optional,
          rrule,
          exdates,
          recurrenceId: rec ? rec.epoch : null,
          startProp: startP,
          durationMs: Math.max(endEpoch - start.epoch, 5 * 60000),
        })
      }
      cur = null
      continue
    }
    if (cur) {
      const p = parseProp(line)
      if (p) cur.push(p)
      continue
    }
    if (line.startsWith('X-WR-CALNAME:')) calName = line.slice('X-WR-CALNAME:'.length).trim()
  }

  return { calName, events, skippedRules }
}

/* ── RRULE expansion within a window ──────────────────────────────── */

const BYDAY: Record<string, number> = { MO: 0, TU: 1, WE: 2, TH: 3, FR: 4, SA: 5, SU: 6 }
/** How far before a date's UTC midnight any zone's midnight of that date can
    fall (UTC+14 is the earliest zone on Earth). */
const EARLIEST_MIDNIGHT_MS = 14 * 3600000

function expandRule(ev: VEvent, windowStartMs: number, windowEndMs: number): number[] {
  const r = ev.rrule!
  const interval = Math.max(1, +(r.INTERVAL ?? 1) || 1)
  const count = r.COUNT ? +r.COUNT : null
  const tzid = ev.startProp.params.TZID
  const base = parseDtValue(ev.startProp.value)!
  const baseParts = base.parts
  const baseUtcFlag = base.utc
  /* a wall-clock date + time in the series' own zone (its TZID, UTC for a Z
     start, the device for a floating or date-only start) → the instant */
  const inZone = (parts: DtParts) => partsToEpoch(parts, tzid, baseUtcFlag)

  let untilMs = Infinity
  if (r.UNTIL) {
    const dv = parseDtValue(r.UNTIL)
    if (dv) {
      /* a date-only UNTIL names a DAY, inclusive: the series runs through its
         end in the series' own zone (RFC 5545) — read as UTC midnight it cut
         the last occurrence anywhere west of UTC */
      untilMs = dv.dateOnly
        ? inZone({ ...dv.parts, h: 23, mi: 59, s: 59 })
        : dv.utc
          ? partsToEpoch(dv.parts, undefined, true)
          : inZone(dv.parts)
    }
  }

  const days =
    r.FREQ === 'WEEKLY'
      ? r.BYDAY
        ? r.BYDAY.split(',')
            .map((d) => BYDAY[d.trim()])
            .filter((d) => d != null)
        : null
      : null

  /* the walk steps CALENDAR dates from the series' own start date: its
     weekdays (BYDAY, the start weekday, INTERVAL weeks from the start's week)
     belong to its zone, never the device's — a Kiritimati Monday is a UTC
     Sunday. UTC date arithmetic is only a DST-free calendar here, so a step is
     exactly one date (24h steps repeated a date on a fall-back night). */
  const dateAt = (i: number) => new Date(Date.UTC(baseParts.y, baseParts.mo - 1, baseParts.d + i))
  const baseDow = (dateAt(0).getUTCDay() + 6) % 7
  const wanted = days && days.length ? days : [baseDow]

  const out: number[] = []
  let occIndex = 0
  const hardStop = 800 // bounded walk (~2.2 years of days)
  for (let i = 0; i < hardStop; i++) {
    const date = dateAt(i)
    /* past the window once even the earliest zone's midnight (UTC+14) of this
       date is — a cheap bound, no zone lookup per walked day */
    if (date.getTime() - EARLIEST_MIDNIGHT_MS > windowEndMs && (count == null || occIndex >= count))
      break
    const ymd = { y: date.getUTCFullYear(), mo: date.getUTCMonth() + 1, d: date.getUTCDate() }
    const dow = (date.getUTCDay() + 6) % 7

    let hit: boolean
    if (r.FREQ === 'DAILY') {
      hit = i % interval === 0
    } else {
      const weeksFromStart = Math.floor((i + baseDow) / 7)
      hit = wanted.includes(dow) && weeksFromStart % interval === 0
    }
    if (!hit) continue

    /* occurrence keeps the series' wall-clock time in its own zone (DST-safe) */
    const occEpoch = inZone({ ...baseParts, ...ymd })
    if (occEpoch < ev.start - 60000) continue
    if (occEpoch > untilMs) break
    occIndex++
    if (count != null && occIndex > count) break
    if (occEpoch >= windowStartMs && occEpoch <= windowEndMs) out.push(occEpoch)
    if (occEpoch > windowEndMs && count == null) break
  }
  return out
}

/* ── to RemoteEvents (the live-sync wire shape) ───────────────────── */

export interface IcsImport {
  calName: string | null
  events: RemoteEvent[]
  skippedRules: number
}

export function icsToRemoteEvents(
  text: string,
  calId: string,
  windowStart: Date,
  windowEnd: Date,
  ownerEmail?: string
): IcsImport {
  const parsed = parseIcs(text, ownerEmail ?? undefined)
  const ws = windowStart.getTime()
  const we = windowEnd.getTime()
  const out: RemoteEvent[] = []

  /* overrides: uid + original occurrence epoch → replacement event */
  const overrides = new Map<string, VEvent>()
  for (const ev of parsed.events) {
    if (ev.recurrenceId != null) overrides.set(`${ev.uid}|${ev.recurrenceId}`, ev)
  }

  const push = (ev: VEvent, startMs: number, idSuffix: string) => {
    if (ev.cancelled || ev.declined) return
    const s = new Date(startMs)
    const sKey = dayKey(s)
    /* task 99: the UID is the meeting's identity across calendars, as a
       Google event's iCalUID is (the merge's same-meeting rule reads it) */
    const head = {
      eventId: `${ev.uid}${idSuffix}`,
      calId,
      title: ev.summary,
      ...(ev.uid ? { iCalUID: ev.uid } : {}),
    }
    const tail = ev.optional ? { optional: true } : {}
    if (ev.dateOnly) {
      /* whole dates: the covered days come from keys, never from a ms duration
         a DST night would shorten — the window test uses local midnights */
      const lastKey = addDaysKey(sKey, ev.spanDays - 1)
      const endMs = fromDayKey(addDaysKey(lastKey, 1)).getTime()
      if (endMs <= ws || startMs >= we) return
      out.push({ ...head, ...allDaySpan(sKey, lastKey), ...tail })
      return
    }
    const endMs = startMs + ev.durationMs
    if (endMs <= ws || startMs >= we) return
    const e = new Date(endMs)
    const midnight = midnightSpan(
      { dayKey: sKey, min: minOfDay(s) },
      { dayKey: dayKey(e), min: minOfDay(e) }
    )
    if (midnight) {
      out.push({ ...head, ...allDaySpan(midnight.firstKey, midnight.lastKey), ...tail })
      return
    }
    if (dayKey(e) === sKey) {
      out.push({
        ...head,
        dayKey: sKey,
        startMin: minOfDay(s),
        endMin: Math.max(minOfDay(e), minOfDay(s) + 5),
        ...tail,
      })
      return
    }
    /* overnight: its evening and the next morning; longer: its first day */
    for (const { morning, ...span } of timedDays(
      { dayKey: sKey, min: minOfDay(s) },
      { dayKey: dayKey(e), min: minOfDay(e) }
    ))
      out.push({
        ...head,
        ...(morning ? { eventId: `${head.eventId}${MORNING_PIECE}` } : {}),
        ...span,
        ...tail,
      })
  }

  for (const ev of parsed.events) {
    if (ev.recurrenceId != null) {
      push(ev, ev.start, `|${ev.recurrenceId}`) // the moved instance stands alone
      continue
    }
    if (!ev.rrule) {
      push(ev, ev.start, '')
      continue
    }
    for (const occ of expandRule(ev, ws, we)) {
      if (ev.exdates.some((x) => Math.abs(x - occ) < 60000)) continue
      if (overrides.has(`${ev.uid}|${occ}`)) continue // replaced by its override
      push(ev, occ, `|${occ}`)
    }
  }

  return {
    calName: parsed.calName,
    events: out,
    skippedRules: parsed.skippedRules,
  }
}
