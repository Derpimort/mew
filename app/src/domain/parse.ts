/* Deterministic talk-to-schedule parser — the no-key floor under the model
   adapters (PRD §9: everything degrades gracefully). The Claude adapter
   produces the same ScheduleIntent through strict tool use. */

import type { Rrule, Weekday } from './recurrence'
import type { ScheduleIntent, Tag, TimeWindow, WhyAsk } from './types'
import {
  addDaysKey,
  dayKey,
  dayWord,
  fmtShortDate,
  fmtTime,
  fromDayKey,
  minOfDay,
  weekdayOffset,
} from './time'
import { parseClockRange } from './split'
import { clockMin, parseBudget, parseFlex, parsePlannerPref, parsePriorityList } from './planPrefs'
import { plainRule, TODO_VERB } from './plainRules'
import { inferTag } from './parseWords'
import { UNDO_MENU_ASK } from './dayOneAsks'
import { PART_SPAN } from './week'

/* PERF 8 (task 119): the root tag and the onboarding box's ask stay in the
   first load (parseWords.ts); the parser itself rides the keyless floor's
   chunk. Re-exported here, so a reader of the parser finds them where they were. */
export { asDayDump, inferTag, ownTag, workThing } from './parseWords'

/* the parts of the day a line names. The afternoon, and the morning's end,
   are the placement's (week.PART_SPAN). A morning said here starts at 9:00,
   where a block said for "the morning" is laid; a placement inside the
   morning may start earlier (PART_SPAN.morning starts at 0:00) */
const PARTS: Record<string, { start: number; end: number }> = {
  morning: { start: 9 * 60, end: PART_SPAN.morning.until },
  afternoon: { start: PART_SPAN.afternoon.from, end: PART_SPAN.afternoon.until },
  evening: { start: 18 * 60, end: 21 * 60 },
}

/* task 161: "every wednesday", "every mon and thu", "every day", "every
   weekday", "every other week", "every 2 weeks", "every second week", "each
   wednesday": the place repeats, and the words are never part of its title. Round 2: the series is offered before it
   is made ("repeat …" makes it), "for 4 weeks", "for 10 days" and "this week"
   bound it, "every" leading a title is the title's, and "every month" or
   "every year" leaves the title and the block is held once. */
const EVERY_WD =
  "(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)s?\\b(?!['\u2019]s)"
const EVERY_UNIT =
  "(day|morning|evening|night|afternoon|weekday|weekend|week|fortnight|month|year)s?\\b(?!['\u2019]s)"
const COUNT_WORDS = [
  'a',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
]
const WORD_VALUES: Record<string, number> = {
  a: 1,
  an: 1,
  'a couple of': 2,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
}
/** a title that points at a block instead of naming one */
const POINTER = /^(?:that|this|it|them|these|those|same)(?:\s+(?:one|ones|block|blocks))?$/i
/* round 3: "every second week" is every two weeks */
const ORDINALS = ['second', 'third', 'fourth', 'fifth', 'sixth']
const EVERY = new RegExp(
  `\\b(?:every|each)\\s+(?:(other|first|last|\\d+(?:st|nd|rd|th)?|${[...COUNT_WORDS.slice(2), ...ORDINALS].join('|')})\\s+)?(?:${EVERY_UNIT}|${EVERY_WD}(?:\\s*(?:,|and|&)\\s*${EVERY_WD})*)`,
  'i'
)
/* round 5: a bound MEW does not read yet keeps the series an offer */
const UNREAD_BOUND = /\b(?:until|till|through|thru)\b/i
const BOUND =
  /\s+(?:for\s+(\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(weeks?|days?|times?)|this\s+week)\b/i
const WD_NAMES: Record<string, string> = {
  mo: 'Monday',
  tu: 'Tuesday',
  we: 'Wednesday',
  th: 'Thursday',
  fr: 'Friday',
  sa: 'Saturday',
  su: 'Sunday',
}
const DOW_KEYS = ['su', 'mo', 'tu', 'we', 'th', 'fr', 'sa']
interface Every {
  /** absent: a repeat MEW does not make ("every month"), held once */
  rrule?: Rrule
  /** the words to lift from the title: the phrase, and its bound */
  words: RegExp[]
  dayOffset?: number
  /** "every Wednesday", as the chips say it */
  say: string
  bound?: { said: string; days?: number; count?: number; thisWeek?: true }
  /** round 5: "every <weekday(s)>", "every day" or
      "every weekday", with no count and no bound left unread: the owner typed
      the series, so it is made as typed */
  plain?: true
}
/** the series `rest` (the ask past its verb) names, read only past the
    title's first word; its first day is the soonest one it names */
function everyRepeat(rest: string, now: Date): Every | null {
  const m = rest.match(EVERY)
  if (!m || !/\w/.test(rest.slice(0, m.index))) return null
  const words = [new RegExp(EVERY.source, 'i')]
  const w = m[1]?.toLowerCase()
  /* round 4 (Y4): after a count the day stays plural ("every two Wednesdays") */
  const many = !!w && (COUNT_WORDS.slice(2).includes(w) || +w > 1)
  const say = m[0]
    .replace(
      new RegExp(EVERY_WD, 'gi'),
      (d) => `${WD_NAMES[d.slice(0, 2).toLowerCase()]}${many ? 's' : ''}`
    )
    .replace(/\s*&\s*/g, ' and ')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/^each/, 'every')
    .replace(
      /(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/g,
      (d) => d[0].toUpperCase() + d.slice(1)
    )
    /* round 5 (Y1, ruled): "every second Wednesday" is every other one, said
       in those words so the reading shows */
    .replace(/^every second (?=[A-Z])/, 'every other ')
  const unit = m[2]?.toLowerCase()
  /* round 5 (Y1, ruled): an ordinal before a weekday names a place in the
     month ("every 1st Monday", "every last Friday"), and "first" or "last"
     names one before a unit too: each is held once, as "every month" is */
  const placeInMonth =
    w === 'first' ||
    w === 'last' ||
    (!unit && !!w && w !== 'second' && (/\d(?:st|nd|rd|th)$/.test(w) || ORDINALS.includes(w)))
  if (unit === 'month' || unit === 'year' || placeInMonth) return { words, say }
  const n =
    w == null
      ? 1
      : w === 'other'
        ? 2
        : ORDINALS.includes(w)
          ? ORDINALS.indexOf(w) + 2
          : Math.max(
              1,
              Math.min(52, COUNT_WORDS.includes(w) ? COUNT_WORDS.indexOf(w) : parseInt(w))
            )
  const b = rest.match(BOUND)
  const k = b?.[1]
    ? /^\d+$/.test(b[1])
      ? +b[1]
      : Math.max(1, COUNT_WORDS.indexOf(b[1].toLowerCase()))
    : 0
  const bound: Every['bound'] = b
    ? {
        said: b[0].trim().toLowerCase(),
        ...(!b[2]
          ? { thisWeek: true as const }
          : /^time/i.test(b[2])
            ? { count: k }
            : { days: /^week/i.test(b[2]) ? 7 * k : k }),
      }
    : undefined
  const plain =
    !w &&
    /^every/i.test(m[0]) &&
    (!unit || unit === 'day' || unit === 'weekday') &&
    !UNREAD_BOUND.test(rest)
  const out = (rrule: Rrule, dayOffset?: number): Every => ({
    rrule,
    words: b ? [...words, new RegExp(BOUND.source, 'i')] : words,
    say,
    ...(dayOffset != null ? { dayOffset } : {}),
    ...(bound ? { bound } : {}),
    ...(plain ? { plain: true as const } : {}),
  })
  const dow = now.getDay()
  if (unit === 'week' || unit === 'fortnight')
    return out({ freq: 'WEEKLY', interval: unit === 'fortnight' ? 2 : n })
  if (unit === 'weekday')
    return out(
      { freq: 'WEEKLY', interval: 1, byday: ['MO', 'TU', 'WE', 'TH', 'FR'] },
      dow === 0 ? 1 : dow === 6 ? 2 : 0
    )
  if (unit === 'weekend')
    return out({ freq: 'WEEKLY', interval: 1, byday: ['SA', 'SU'] }, dow === 0 ? 0 : 6 - dow)
  if (unit) return out({ freq: 'DAILY', interval: n })
  const days = [...m[0].matchAll(new RegExp(EVERY_WD, 'gi'))].map((d) => d[1].toLowerCase())
  const byday = days.map((d) => d.slice(0, 2).toUpperCase() as Weekday)
  const dayOffset = Math.min(...days.map((d) => weekdayOffset(d.slice(0, 3), now) ?? 7))
  return out({ freq: 'WEEKLY', interval: n, byday }, dayOffset)
}

/** What a read repeat puts on its place: the series with its bound, and,
    unless the verb was "repeat", either the chip that holds its first day
    alone (a plain series, made as typed) or the offer that makes it (one
    chip) or holds that day (the other); "every month" is held once */
function repeatOf(
  e: Every,
  title: string,
  clause: string,
  dayOffset: number | undefined,
  time: number | null | undefined,
  verb: string | undefined,
  now: Date
) {
  if (!e.rrule) return { repeatOnce: true as const }
  const today = dayKey(now)
  const first = addDaysKey(today, dayOffset ?? 0)
  const b = e.bound
  const rrule: Rrule = {
    ...e.rrule,
    ...(b?.count
      ? { count: b.count }
      : b?.days
        ? { until: addDaysKey(first, b.days - 1) }
        : b?.thisWeek
          ? { until: addDaysKey(today, (7 - now.getDay()) % 7) }
          : {}),
  }
  if (verb === 'repeat') return { rrule }
  /* a weekly series' one day is named by its weekday, beside "every Wednesday" */
  const w = rrule.byday?.length ? null : dayWord(first, today)
  const day = w === 'today' || w === 'tomorrow' ? w : WD_NAMES[DOW_KEYS[fromDayKey(first).getDay()]]
  /* round 5: a plain series is made as typed, and
     one chip holds the other reading: that day alone, the rest taken back */
  if (e.plain)
    return {
      rrule,
      oneDay: {
        label: `just ${day}`,
        body: `If you meant one day, one tap keeps ${title} ${w === 'today' || w === 'tomorrow' ? w : `on ${day}`} alone and takes the rest of the series back.`,
      },
    }
  let once = clause
  for (const x of e.words) once = once.replace(x, ' ')
  once = once
    .replace(/^\s*(?:block|schedule|add|hold|plan)\b/i, '')
    .replace(/\s+/g, ' ')
    .trim()
  return {
    rrule,
    offer: {
      prompt: `One tap makes ${title} repeat ${e.say}${time != null ? ` at ${fmtTime(time)}` : ''}${b ? ` ${b.said}` : ''}, or holds just ${day}.`,
      series: {
        label: e.say,
        reply: `repeat ${clause.replace(/^\s*(?:block|schedule|add|hold|plan)\b/i, '').trim()}`,
        family: 'series' as const,
      },
      once: {
        label: `just ${day}`,
        family: 'series' as const,
        reply: `add ${once} ${w === 'today' || w === 'tomorrow' ? w : `on ${day.toLowerCase()}`}`,
      },
    },
  }
}

function parseDayOffset(
  text: string,
  now: Date
): { offset: number; matched: string; aWeekOn?: boolean } | null {
  const lower = text.toLowerCase()
  if (/\btoday\b/.test(lower)) return { offset: 0, matched: 'today' }
  if (/\btomorrow\b/.test(lower)) return { offset: 1, matched: 'tomorrow' }
  const m = lower.match(
    /\b(next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b/
  )
  const off = m ? weekdayOffset(m[2], now) : null
  /* "next friday" said on a Friday is the one a week on, never today (task
     73); on any other day it is the coming one */
  if (off === 0 && m![1]) return { offset: 7, matched: m![2], aWeekOn: true }
  return off == null ? null : { offset: off, matched: m![2] }
}

/** #62: the day a remove is pinned to, read ONLY from a day PHRASE — a bare
    today / tomorrow, "on <weekday>", "<weekday>'s", or "this <weekday>" past the
    phrase's first word. A pin is a hard filter, so a weekday word that belongs
    to a TITLE ("the Friday demo", "Sun salutation", "remove this Friday demo")
    must never become one; nor does "next <weekday>" (this week's or the one
    after is the owner's call). Unpinned is always safe: a time that repeats
    across days asks with day chips, and those chips speak "on <weekday>". */
const REMOVE_DOW =
  '(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)'

function removeDayPin(text: string, now: Date): number | null {
  const lower = text.toLowerCase()
  if (/\btoday\b/.test(lower)) return 0
  if (/\btomorrow\b/.test(lower)) return 1
  const m =
    lower.match(new RegExp(`\\bon\\s+${REMOVE_DOW}\\b`)) ??
    // a possessive after "next" names next week's day, which never pins (#72 review)
    lower.match(new RegExp(`(?<!\\bnext\\s+)\\b${REMOVE_DOW}['’]s\\b`)) ??
    lower.match(new RegExp(`\\S\\s+this\\s+${REMOVE_DOW}\\b`))
  return m ? weekdayOffset(m[1], now) : null
}

/** #72: the day phrases a remove reads as a DAY are not part of the title —
    "this <weekday>" past the phrase's first word and a possessive "<weekday>'s"
    (both pin, above), plus "next <weekday>" (a day, left unpinned). Lift each
    out whole — a possessive with its qualifier ("next thursday's") — so "the
    lunch this thursday" asks for "lunch", never "lunch this". Only a WEEKDAY
    makes the phrase: "this morning" or "next week" stays in the query. A weekday
    word outside those phrases ("the friday demo", "Sun salutation") is untouched
    here — it stays the title's, exactly as before. */
function stripRemoveDayPhrases(text: string): string {
  return (
    text
      .replace(new RegExp(`(?:\\b(?:this|next)\\s+)?\\b${REMOVE_DOW}['’]s\\b`, 'gi'), ' ')
      .replace(new RegExp(`(\\S)\\s+(?:this|next)\\s+${REMOVE_DOW}\\b`, 'gi'), '$1 ')
      /* #160: "on <weekday>" too, which removeDayPin has always PINNED but this
         did not lift — remove got away with it because its own path runs
         stripTimeWords afterwards and that swallowed the phrase. Move has no such
         downstream strip, so the reader has to be complete rather than rely on a
         second pass one caller happens to have. Remove is unchanged in effect:
         the phrase leaves here instead of two steps later. */
      .replace(new RegExp(`(\\S)\\s+on\\s+${REMOVE_DOW}\\b`, 'gi'), '$1 ')
  )
}

/** task 88's browser walk, finding B, as ruled: the day a reopen names, read
    inside this week (Monday to Sunday), past days included, so the offset may
    be negative. The phrases are remove's (#62): today / tomorrow, "on
    <weekday>", "<weekday>'s", plus yesterday. A weekday at the front of a
    title ("the friday demo") stays the title's. */
function reopenDayPin(text: string, now: Date): number | null {
  const lower = text.toLowerCase()
  if (/\btoday\b/.test(lower)) return 0
  if (/\byesterday\b/.test(lower)) return -1
  if (/\btomorrow\b/.test(lower)) return 1
  const m =
    lower.match(new RegExp(`\\bon\\s+${REMOVE_DOW}\\b`)) ??
    lower.match(new RegExp(`(?<!\\bnext\\s+)\\b${REMOVE_DOW}['’]s\\b`))
  const ahead = m ? weekdayOffset(m[1], now) : null
  if (ahead == null) return null
  return ((now.getDay() + 6) % 7) + ahead > 6 ? ahead - 7 : ahead
}

/** #72 peer review: "next <weekday>" names a day MEW never pins (this week's or
    the one after is the owner's call), so it may never WIDEN a remove — with it,
    "all"/"every" is dropped and the ask takes the day-chip path, exactly as
    "remove the lunch next thursday" does. A bulk remove only ever sweeps a day
    the owner pinned, or every day when they named none. */
function namesUnpinnedDay(text: string): boolean {
  return new RegExp(`\\bnext\\s+${REMOVE_DOW}\\b`, 'i').test(text)
}

function parseTime(text: string): number | null {
  const m = text.toLowerCase().match(/\bat\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/)
  if (!m) return null
  let h = Number(m[1])
  const min = m[2] ? Number(m[2]) : 0
  if (m[3] === 'pm' && h < 12) h += 12
  if (m[3] === 'am' && h === 12) h = 0
  return h * 60 + min
}

/** A move/edit DESTINATION time — "at 9" (via parseTime) plus a bare "4pm",
    "4:30pm", or 24h "16:00", so "move it to 4pm" lands at 16:00 without an
    "at". A bare hour with no am/pm stays out (2 is 2am or 2pm — ambiguous). */
function parseDestTime(text: string): number | null {
  const viaAt = parseTime(text)
  if (viaAt != null) return viaAt
  const ap = text.toLowerCase().match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/)
  if (ap) {
    let h = Number(ap[1])
    const min = ap[2] ? Number(ap[2]) : 0
    if (ap[3] === 'pm' && h < 12) h += 12
    if (ap[3] === 'am' && h === 12) h = 0
    return h * 60 + min
  }
  const hhmm = text.match(/\b(\d{1,2}):(\d{2})\b/)
  return hhmm ? Number(hhmm[1]) * 60 + Number(hhmm[2]) : null
}

/** Pull a TARGET block's start time out of a query phrase (#334) — "release at
    19:45", "the 19:45 release", "the 4pm standup" — and return it as a canonical
    H:MM string plus the phrase with the time removed (so the leftover is the
    title). This is the name+time handle edit/move/complete target by; the
    executor's own clock parser (prefs.parseTimeValue) reads the canonical value,
    the single authority. Distinct from a DESTINATION time (parseDestTime), which
    a move reads from the other side of "to". */
function extractTargetAt(text: string): { at?: string; rest: string } {
  const bare = text.match(/\b(\d{1,2}):(\d{2})\b/)
  const atMin =
    parseTime(text) ?? parseDestTime(text) ?? (bare ? Number(bare[1]) * 60 + Number(bare[2]) : null)
  if (atMin == null) return { rest: text }
  const at = `${Math.floor(atMin / 60)}:${String(atMin % 60).padStart(2, '0')}`
  const rest = text
    .replace(/\bat\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/i, ' ') // "at 19:45" / "at 9am"
    .replace(/\b\d{1,2}:\d{2}\b/g, ' ') // bare "19:45"
    .replace(/\b\d{1,2}\s*(?:am|pm)\b/i, ' ') // bare "4pm"
  return { at, rest }
}

/* "in the background" / "bg task" / "while I work" — holds the clock, not the user */
const BG_CUE = /\b(?:in the background|background|bg task|while i work)\b/i
/* #117: the evening, said the way people say it. With no clock time it's the
   evening WINDOW (from the classic day's end, inside the plannable hours), not
   the fixed 18:00 "evening" part, and the phrase never stays in the title */
const EVENING_CUE = /\b(?:tonight|this\s+evening|after\s+dinner)(?:['’]s)?\b/i // "tonight's reading" too

/* "due by 1pm" / "due 13:00" / "must finish by 1" — a hard deadline, distinct
   from the block's end. Bare hours ≤ 7 read as afternoon (a 1pm world). */
const DUE_CUE =
  /\b(?:due(?:\s+(?:by|at))?|(?:must\s+(?:be\s+)?)?(?:finish(?:ed)?|done)\s+by)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i

function parseDue(text: string): number | null {
  const m = text.match(DUE_CUE)
  if (!m) return null
  let h = Number(m[1])
  const min = m[2] ? Number(m[2]) : 0
  if (m[3]?.toLowerCase() === 'pm' && h < 12) h += 12
  if (m[3]?.toLowerCase() === 'am' && h === 12) h = 0
  if (!m[3] && h >= 1 && h <= 7) h += 12 // "due 1" means 13:00, not dawn
  return h * 60 + min
}

function stripAttentionWords(s: string): string {
  return s.replace(BG_CUE, ' ').replace(DUE_CUE, ' ')
}

const WORD_DURATION = new RegExp(
  `\\b(${Object.keys(WORD_VALUES).join('|')})\\s+(hours?|hrs?|minutes?|mins?)\\b`,
  'i'
)
function parseDuration(text: string): number | null {
  const h = text.match(/\b(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?\b/i)
  if (h) return Math.round(Number(h[1]) * 60)
  const m = text.match(/\b(\d+)\s*m(?:ins?|inutes?)?\b/i)
  if (m) return Number(m[1])
  /* a length in words: "half an hour", "two hours" (review of #292 at b0a4772);
     "the one hour challenge" is a name (at 0acf6fe) */
  if (/\bhalf\s+an\s+hour\b/i.test(text)) return 30
  const words = text.match(WORD_DURATION)
  if (
    words &&
    !(words[1].toLowerCase() === 'one' && /\bthe\s+$/i.test(text.slice(0, words.index)))
  ) {
    const amount = WORD_VALUES[words[1].toLowerCase()]
    return /^h/i.test(words[2]) ? amount * 60 : amount
  }
  return null
}

/* The times an owner states for a block, read once: a clock range ("14:00 to
   15:00", "from 2 to 3pm", "14-15"), a length said with "for" ("at 14:00 for
   1h"), and a date ("june 12", "12th of june": its next one). A bare range hour from 1 to 7 is the
   afternoon, the way a due time reads, and a bare end at or before its start
   is half a day on ("11-1"). A range past midnight runs into the next day
   (`next`: its minutes there); an end before the start by over half a day is
   asked about (`flip`). Each phrase read leaves `rest`, so the title is what
   is left. */
const CLOCK = '(\\d{1,2})(?::(\\d\\d))?\\s*(am|pm)?'
const SPAN_RE = new RegExp(
  `\\b(from\\s+)?${CLOCK}\\s*(-|–|—|to|until|till)\\s*${CLOCK}(?![\\d:hm]|\\s*(?:h|hrs?|hours?|m|mins?|minutes?)\\b)`,
  'i'
)
const MON =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?'
const DATE_RE = new RegExp(
  `(?<![\\d:])\\b(?:on\\s+)?(?:the\\s+)?(?:(${MON})\\s+(\\d{1,2})(?:st|nd|rd|th)?|(\\d{1,2})(?:(?:st|nd|rd|th)?\\s+of\\s+|(?:st|nd|rd|th)\\s+|\\s+(?!may\\b)|\\s+(?<=\\bon\\s+\\d+\\s+))(${MON}))\\b`,
  'i'
)
interface Stated {
  rest: string
  offset?: number
  start?: number
  dur?: number
  next?: number
  flip?: [number, number]
  verbless?: boolean
  /** "at 4:30" with no am/pm and an hour from 1 to 7: a guess, as "at 4" is */
  halfDay?: boolean
}
function readStated(text: string, now: Date): Stated {
  const out: Stated = { rest: text }
  const d = text.match(DATE_RE)
  if (d) {
    const mon =
      'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf((d[1] ?? d[4]).slice(0, 3).toLowerCase()) / 3
    const day = +(d[2] ?? d[3])
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    let at = new Date(now.getFullYear(), mon, day)
    if (at < today) at = new Date(now.getFullYear() + 1, mon, day)
    if (at.getDate() === day) {
      out.offset = Math.round((at.getTime() - today.getTime()) / 864e5)
      out.rest = text.replace(d[0], ' ')
    }
  }
  const r = out.rest.match(SPAN_RE)
  if (r) {
    const [, , h1, m1, a1, , h2, m2, a2] = r.map((x) => x?.toLowerCase())
    const bare = !a1 && !a2 && !m1 && !m2 && +h1 < 13 && +h2 < 13
    const at = (h: number, m: number, ap?: string) =>
      h > (ap ? 12 : 23) || m > 59
        ? NaN
        : (ap ? (h % 12) + (ap === 'pm' ? 12 : 0) : bare && h > 0 && h < 8 ? h + 12 : h) * 60 + m
    let s = at(+h1, +(m1 ?? 0), a1 ?? a2)
    let e = at(+h2, +(m2 ?? 0), a2)
    if (!a1 && a2 && s >= e) s = at(+h1, +(m1 ?? 0), a2 === 'pm' ? 'am' : 'pm')
    /* a bare end hour is the half of the day after its start: "10am to 2"
       and "11:30 to 1" end in the afternoon, "7 to 1" at 1:00 tomorrow */
    if (!a2 && !m2 && +h2 < 13 && e <= s && e + 720 > s) e += 720
    if (e > 1440) e -= 1440
    if (s >= 0 && e >= 0) {
      /* said without a verb, a range of plain numbers counts only when it
         leads ("14-15 paperwork", where "pages 10-12" stays the title), and
         a range after "to" is where something goes ("shift the deck to 3-4") */
      const before = out.rest.slice(0, r.index)
      out.verbless = !a1 && !a2 && !m1 && !m2 && !r[1] ? !before.trim() : !/\bto\s*$/i.test(before)
      out.rest = out.rest.replace(r[0], ' ')
      if (e > s) [out.start, out.dur] = [s, e - s]
      else if (e + 1440 - s <= 720) [out.start, out.dur, out.next] = [s, 1440 - s, e]
      else out.flip = [s, e]
    }
  }
  /* one clock time said without "at" ("block 2pm today", "paperwork 14:00
     tomorrow"), ahead of any "for <title>" and apart from due, after and
     the like, which keep their own meaning */
  const one =
    out.start == null &&
    !out.flip &&
    out.rest
      .split(/\bfor\b/i)[0]
      .match(
        /(?<!\b(?:due|by|before|after|until|till|to|from|around)\s+(?:at\s+)?)\b(?:at\s+)?(\d{1,2})(?::(\d\d)\s*(am|pm)?|\s*(am|pm))\b/i
      )
  if (one) {
    const [, h, m = '0', a1, a2] = one.map((x) => x?.toLowerCase())
    const ap = a1 ?? a2
    if (+h <= (ap ? 12 : 23) && +m < 60) {
      out.start = (ap ? (+h % 12) + (ap === 'pm' ? 12 : 0) : +h) * 60 + +m
      out.rest = out.rest.replace(one[0], ' ')
      /* a zero-padded hour ("07:30") is said as meant */
      if (!ap && h.length === 1 && +h >= 1 && +h <= 7 && /^at\b/i.test(one[0])) out.halfDay = true
    }
  }
  const f = out.rest.match(
    new RegExp(
      `\\bfor\\s+(\\d+(?:\\.\\d+)?\\s*(?:h|hrs?|hours?|m|mins?|minutes?)|half\\s+an\\s+hour|${WORD_DURATION.source})\\b`,
      'i'
    )
  )
  if (f) {
    out.dur ??= parseDuration(f[1]) ?? undefined
    out.rest = out.rest.replace(f[0], ' ')
  }
  return out
}

function parsePart(text: string): { start: number; end: number; matched: string } | null {
  const m = text.toLowerCase().match(/\b(morning|afternoon|evening)\b/)
  return m ? { ...PARTS[m[1]], matched: m[1] } : null
}

function cleanTitle(raw: string): string {
  return raw
    .replace(/\b(the|a|an)\s+/i, (s, _g, offset) => (offset === 0 ? '' : s))
    .replace(/\s+/g, ' ')
    .trim()
}

const QUOTED = /"([^"]+)"|“([^”]+)”/
const maskQuoted = (text: string) =>
  text.replace(new RegExp(QUOTED.source, 'g'), (quoted) => ' '.repeat(quoted.length))

/** The item in a capture said as one, or null (#348): an intent for the inbox,
    said in chat. The phrasing is stripped so the item is the thing itself
    ("call the bank"), not "remind me to call the bank". Three lead-ins only:
    "remember to X" (a TODO in disguise, never a rule), "remind me to/about X",
    and "add/put/jot X on my list/inbox/todos". The list TAIL is required, so
    "add lunch at 1" (a timed plan) stays the plan path. The grammar and the
    option preview (a capture leaves the week as it is) read captures here. */
export function captureLeadIn(text: string): string | null {
  const t = text.trim()
  const todoM = t.match(/^remember\s+(?:that\s+)?to\s+(.+)$/i)
  if (todoM) return todoM[1]
  const remindM = t.match(/^remind\s+me\s+(?:to|about)\s+(.+)$/i)
  if (remindM) return remindM[1]
  const listAddM = t.match(
    /^(?:add|put|jot(?:\s+down)?|save)\s+(.+?)\s+(?:on|to|in|into)\s+(?:my\s+|the\s+)?(?:list|inbox|to-?dos?|tasks?|backlog)\b/i
  )
  return listAddM ? listAddM[1] : null
}

/** Strip scheduling words so they never leak into block titles. */
function stripTimeWords(s: string, keepOpeningPart = false): string {
  /* a length takes its "of" with it: "an hour of piano" is piano; "at your
     usual time" is the rule's time, never the title */
  return s
    .replace(/\b(?:at\s+)?(?:your|my|the)\s+usual\s+time\b/gi, ' ')
    .replace(
      /\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|morning|afternoon|evening)\b/gi,
      (word, _group, offset) =>
        keepOpeningPart &&
        /^(?:morning|afternoon|evening)$/i.test(word) &&
        !s.slice(0, offset).trim() &&
        stripTails(stripTimeWords(s.slice(offset + word.length))).trim()
          ? word
          : ' '
    )
    .replace(/\bat\s+\d{1,2}(?::\d{2})?(?!\d)(?:\s*[ap]\.?m\b\.?)?/gi, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*h(?:ours?|rs?)?\b(?:\s+of\b)?/gi, ' ')
    .replace(/\b\d+\s*m(?:ins?|inutes?)?\b(?:\s+of\b)?/gi, ' ')
    .replace(
      new RegExp(`\\b(?:for\\s+)?${WORD_DURATION.source}(?:\\s+of\\b)?`, 'gi'),
      (match, word, _unit, offset, whole) => {
        const before = whole.slice(0, offset)
        return (word.toLowerCase() === 'one' && /\bthe\s+$/i.test(before)) ||
          (word.toLowerCase() === 'an' && /\bhalf\s+$/i.test(before))
          ? match
          : ' '
      }
    )
    .replace(/\b(?:for\s+)?(?:half\s+an|an|(?<!\bthe\s+)one)\s+hour\b(?:\s+of\b)?/gi, ' ')
    .replace(/\bon\s*$/i, ' ')
}

/** The evening cue, and the "next" or "this" before a weekday or a part of
    the day, are day words in a block's title ("block review next friday") */
const unEvening = (s: string) =>
  s
    .replace(new RegExp(EVENING_CUE.source, 'gi'), ' ')
    .replace(/\b(?:next|this)\s+(?=(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\b)/gi, ' ')
    .replace(/\b(?:in\s+the|this)\s+(?=(?:morning|afternoon|evening)\b)/gi, ' ')

/** What a clause says of its day, clock time, part of the day and length,
    read by the plan grammar's own readers, and the words they leave: the
    title a block from it would carry */
function specOf(text: string, now: Date) {
  const st = readStated(text, now)
  return {
    day: st.offset ?? parseDayOffset(text, now)?.offset,
    clock: st.start ?? parseTime(text) ?? undefined,
    part: parsePart(text) ?? (EVENING_CUE.test(text) ? PARTS.evening : null),
    len: st.dur ?? parseDuration(text) ?? undefined,
    words: cleanTitle(
      stripTails(stripTimeWords(stripAttentionWords(unEvening(st.rest)))).replace(/^\s*for\s+/i, '')
    ),
  }
}

/** A part joins the clause before it when the parser reads a day, a time or
    a length in it, it leaves no title words, and the clause before says none
    of the same kind ("…, tomorrow", "…, for 45 mins"; "block focus 9-11, 1-3"
    stays two). The plan grammar and the lead-in's comma test both ask this,
    so neither joins what the parser cannot read (review of #292 at b0a4772). */
function joinsSpec(before: string, part: string, now: Date): boolean {
  const b = specOf(part, now)
  if (b.words || (b.day == null && b.clock == null && b.part == null && b.len == null)) return false
  const a = specOf(before, now)
  return !(
    (b.day != null && a.day != null) ||
    (b.clock != null && a.clock != null) ||
    (b.len != null && a.len != null)
  )
}

/** Each part joined to the clause before it when it only says when or how long */
const joinSpecs = (parts: string[], now: Date): string[] =>
  parts
    .map((s) => s.trim())
    .filter(Boolean)
    .reduce<string[]>(
      (out, part) =>
        out.length && joinsSpec(out[out.length - 1], part, now)
          ? [...out.slice(0, -1), `${out[out.length - 1]} ${part}`]
          : [...out, part],
      []
    )

/** Split a multi-clause command on commas / " and " (but not inside short titles).
    A part that only says a time, a day or a length ("…, tomorrow", "…, 2
    hours") belongs to the clause before it (review of #292 at b68569f). */
function clauses(text: string, now: Date): string[] {
  return joinSpecs(text.split(/,| and (?=(?:block|keep|move|add|schedule|free|hold)\b)/i), now)
}

/* "gym is always at 7am" → a structured rule. Deliberate shapes only;
   anything else lands as kind:'fact' with the words kept verbatim. */
function parsePref(raw: string): NonNullable<ScheduleIntent['pref']> {
  const text = raw.trim().replace(/\.+$/, '')
  const stated = text
  /* PLANNER slice 2: a weekly budget or a flexible shape, said out loud */
  const planner = parsePlannerPref(text)
  if (planner) return planner
  const timeM = text.match(
    /^(.*?)\s+(?:is|are|starts?|happens?)\s+always\s+(?:at\s+)?(\d{1,2}(?::(\d{2}))?)\s*(am|pm)?$/i
  )
  if (timeM) {
    let h = Number(timeM[2].split(':')[0])
    const min = timeM[2].includes(':') ? Number(timeM[2].split(':')[1]) : 0
    if (timeM[4]?.toLowerCase() === 'pm' && h < 12) h += 12
    if (timeM[4]?.toLowerCase() === 'am' && h === 12) h = 0
    return {
      kind: 'time-default',
      match: timeM[1].replace(/^(the|my)\s+/i, '').trim(),
      value: `starts ${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`,
      stated,
    }
  }
  const durM = text.match(
    /^(.*?)\s+(?:always\s+|really\s+)?takes\s+(\d+(?:\.\d+)?)\s*(m|min|mins|minutes|h|hr|hours?)\b/i
  )
  if (durM) {
    const n = Number(durM[2])
    const mins = /^h/i.test(durM[3]) ? Math.round(n * 60) : Math.round(n)
    return {
      kind: 'duration-default',
      match: durM[1].replace(/^(the|my)\s+/i, '').trim(),
      value: `${mins}m`,
      stated,
    }
  }
  const flexM =
    text.match(/^(.*?)\s+(never|always)\s+(?:moves?|can move|flexes)$/i) ??
    text.match(/^(.*?)\s+(?:always\s+)?(stays)\s+(?:put|where\s+it\s+is|fixed)$/i)
  if (flexM) {
    /* PLANNER slice 2: the rule says what MEW does ("stays where it is");
       older rules that say "never moves" read the same (prefs.flexOverride) */
    return {
      kind: 'flexibility',
      match: flexM[1].replace(/^(the|my)\s+/i, '').trim(),
      value: flexM[2].toLowerCase() === 'always' ? 'can always move' : 'stays where it is',
      stated,
    }
  }
  const ordM = text.match(/^(.*?)\s+(?:always\s+)?(?:comes?\s+|goes?\s+)?(before|after)\s+(.+)$/i)
  if (ordM) {
    return {
      kind: 'ordering',
      match: ordM[1].replace(/^(the|my)\s+/i, '').trim(),
      value: `${ordM[2].toLowerCase()} ${ordM[3].trim()}`,
      stated,
    }
  }
  /* #321 — energy-fit's two standing rules. "batch my admin" / "keep admin
     quick (and dusted)" clusters low-focus work; canonical ordering rule read
     by prefs.batchAdminRule. */
  if (/\badmin\b/i.test(text) && /\b(batch|batched|batching|quick|dusted)\b/i.test(text)) {
    return { kind: 'ordering', match: 'admin', value: 'batch', stated }
  }
  /* "I do deep work anytime" / "don't gate my mornings" frees deep work from
     any window; canonical flexibility rule read by prefs.deepWorkAnytime. */
  const deepAnytime =
    (/\bdeep\s+work\b/i.test(text) && /\bany\s?time\b/i.test(text)) ||
    (/\bdon'?t\s+gate\b/i.test(text) && /\bmornings?\b/i.test(text)) ||
    (/\bmornings?\b/i.test(text) && /\b(?:aren'?t|not|un-?)\s*gated\b/i.test(text))
  if (deepAnytime) {
    return { kind: 'flexibility', match: 'deep work', value: 'anytime', stated }
  }
  const subject = cleanTitle(text.split(/\s+(?:is|are|means|=)\s+/i)[0]).slice(0, 40)
  return { kind: 'fact', match: subject || 'note', value: text, stated }
}

/* PLANNER slice 2: priorities and the planner's standing shapes, by talk.
   "priorities: fitness, paperwork, work" sets the ranked list; "what are my
   priorities?" shows it; "put paperwork first" / "make paperwork priority 2"
   moves one entry; "forget paperwork" (or "take paperwork off my
   priorities") lets a rule go; "at least 21h of personal time a week" and
   "lunch between 11:00 and 13:30 for 45-60 min" are standing rules on their
   own, without "remember". */
const RANK_WORDS: Record<string, number | 'last'> = {
  first: 1,
  top: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  last: 'last',
  bottom: 'last',
}
const rankWord = (w: string): number | 'last' | null =>
  RANK_WORDS[w.toLowerCase()] ?? (/^\d+/.test(w) ? Math.max(1, parseInt(w, 10)) : null)
const ruleSubject = (raw: string): string =>
  raw
    .trim()
    .replace(/^(?:my|the)\s+/i, '')
    .trim()
const ASK_VERB = /^(?:block|schedule|add|plan|put|find|move|hold|book|make|set|keep|free)\b/i
/* task 161's series chip verb: a line led by "repeat" reads as it did
   before task 86 (a series MEW makes, or the inbox), never as a rule */
const REPEAT_LEAD = /^repeat\b/i
/* task 86 (g): a note kept in the owner's words is named by all of them, so
   two notes alike in their first words stay two notes, and the to-do tap on
   one lets that one go (a fact's name is its words before "is", cut to 40) */
function noteOf(raw: string): NonNullable<ScheduleIntent['pref']> {
  const said = raw.trim().replace(/\.+$/, '')
  return { kind: 'fact', match: said, value: said, stated: said }
}
/* task 86 (g): the words that make a line read as a standing rule */
const RULE_SHAPED =
  /\b(?:every|always|each\s+(?:week|day|morning|evening|night|month)|(?:\d+|once|twice|one|two|three|four|five|six|seven)\s*(?:times?|x)?\s+(?:a|per|each)\s+week|comes?\s+(?:before|after)|priority|priorities)\b|^i\s+(?:stop|start)\b/i

const SPENT_CHIP_LABELS = new Set([
  'keep it in my brain',
  'keep it on this device',
  'make it a to-do',
  'use this day',
  'at your minimums',
  'meals only',
  'keep what i had',
  'send them too',
  'end it where it was',
  'bring them in',
  'let them go',
  'keep both',
  'keep it here',
  'just today',
  'leave as-is',
  'keep the day as it is',
  'keep them',
  'keep it as planned',
  'keep them as they are',
  'keep things as they are',
  'not now',
  // Chips stored before family ids keep their original roll label.
  'roll to tomorrow',
])
const SPENT_SERIES_LABEL =
  /^(?:every (?:other )?|just )(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/

/** "today" / "tomorrow" / "tonight" / a weekday → days from today */
function dayWordOffset(word: string, now: Date): number | null {
  const w = word.toLowerCase()
  if (/^(?:today|tonight|my\s+day|the\s+day)$/.test(w)) return 0
  if (w === 'tomorrow') return 1
  return /^[a-z]{3,}$/.test(w) ? weekdayOffset(w, now) : null
}

type Places = NonNullable<ScheduleIntent['places']>

/** The tasks of a braindump list, one place each, with the length or time
    each was given, so every task the owner named lands. Commas, new lines
    and "then" split the list; " and " splits only when each side carries its
    own time or length ("gym 1h and paperwork 30m"), so "call mom and dad"
    and "lunch and learn 12:00" stay one task each. `serial` (task 90): in a
    list with commas, the last part's one " and " is the list's own
    ("paperwork, fitness and team sync"). `evening`: a task with no time of
    its own goes in the evening window ("tonight: partner time"). */
function listPlaces(list: string, opts: { serial?: boolean; evening?: boolean } = {}): Places {
  const timed = (x: string) => parseDuration(x) != null || parseDestTime(x) != null
  const parts = list.split(/\s*[,;\n]\s*|\s+then\s+/i)
  const items = parts.flatMap((part, i) => {
    const sides = part.split(/\s+and\s+/i)
    const serial =
      opts.serial === true && parts.length > 1 && i === parts.length - 1 && sides.length === 2
    return serial || sides.every(timed) ? sides : [part]
  })
  return items.flatMap((item) => {
    const title = cleanTitle(
      stripTimeWords(item).replace(/\b\d{1,2}(?::\d\d)?\s*(?:am|pm)\b|\b\d{1,2}:\d\d\b/gi, ' ')
    )
    if (!title) return []
    const time = parseDestTime(item)
    const dur = parseDuration(item)
    return [
      {
        title,
        tag: inferTag(title),
        ...(time != null ? { startMin: time } : opts.evening ? { window: 'evening' as const } : {}),
        ...(dur != null ? { durationMin: dur } : {}),
        protected: true,
      },
    ]
  })
}

/** "I need to do …": the one opener that says the words after it are tasks.
    Looser ones ("I've got to …", "I must …") open sign-offs as often as lists
    ("I've got to run, thanks!"), so they read as before (review round 1) */
const NEED_TO = /^i\s+need\s+to\s+do\s+([\s\S]+)$/i

/** a part of a list that is chat, not a task: a question, a greeting, a
    thanks or a sign-off ("tomorrow: sounds good, thanks!"). Narrower than the
    line's own check (parseCommandInner), since a task may start "do …" */
const CHAT_PART =
  /\?|^(?:hi|hey|hello|yo|thanks?|thank\s+you|thx|ok(?:ay)?|cool|nice|great|good|bye|goodbye|cheers|sure|sorry|please|sounds\s+good|got\s+it|will\s+do|see\s+(?:you|ya)|talk\s+to\s+you|speak\s+soon|catch\s+you|later|lol|haha)\b/i
/** a part that is a sentence, news or a reply ("tomorrow — I'm out all day",
    "today: I think so"): it starts with who it is about */
const SENTENCE_PART = /^(?:i|we|you|he|she|they|it['’]s|that['’]s|there['’]s)\b/i
/** words that are chat or a sentence, never a block's name: a list's part,
    and the name a completion or a block said with no verb leads with */
const chatWords = (s: string) => CHAT_PART.test(s) || SENTENCE_PART.test(s)
const chatPart = (p: Places[number]) => chatWords(p.title)
/** conversation is conversation — greetings, acks, questions never become
    tasks: the whole line's check (parseCommandInner), which a block said with
    no verb reads too, since its clause is placed before that check runs */
const CHAT_LINE =
  /^(hi|hey|hello|yo|thanks?|thank you|ok(ay)?|cool|nice|great|good( morning| afternoon| evening| night)?|how|what|when|where|why|who|can you|could you|are you|is |do |does )/i

/** the day a list ends with ("…, team sync tomorrow", "… on friday") */
const DAY_TAIL =
  /^([\s\S]+?)\s+(?:on\s+)?(today|tonight|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/i

/** the words of a standing rule ("lunch is 45 minutes, any time between
    11:00 and 13:30", "fitness 40 min, three times a week", "paperwork comes
    after partner time"): a list that says one is the rule's, never tasks.
    "times", since "time" alone names a task ("tonight: partner time") */
const RULE_WORDS =
  /\b(?:is|are|every|always|each|between|before|after|times|weeks?|weekly|daily|per|priorit(?:y|ies))\b/i

/** Task 90: a list said without "plan my day:" is that braindump, on the day
    the line ends with, today when it names none: two or more tasks, the
    route "plan my day: …" takes. `lengthEach`: each task gives its own
    length (a bare list); otherwise the lead-in already said these are tasks
    ("I need to do …"), and the last " and " is the list's own. Null for one
    task; for a list whose tasks name a day of their own (the line then names
    two days); for a list in a rule's words; and for a list with a part that
    is chat. Each of those reads as the grammar read it before. */
function listOnDay(text: string, now: Date, opts: { lengthEach: boolean }): ScheduleIntent | null {
  const tail = text.match(DAY_TAIL)
  const list = tail ? tail[1] : text
  const dayOffset = tail ? dayWordOffset(tail[2], now) : 0
  if (dayOffset == null || parseDayOffset(list, now) || EVENING_CUE.test(list)) return null
  if (RULE_WORDS.test(list)) return null
  const places = listPlaces(list, {
    serial: !opts.lengthEach,
    evening: /^tonight$/i.test(tail?.[2] ?? ''),
  })
  if (places.length < 2 || places.some(chatPart)) return null
  if (opts.lengthEach && !places.every((p) => p.durationMin != null)) return null
  return { kind: 'proposeDay', proposeDay: { dayOffset, apply: true }, places }
}

/** Task 90: the lists typed in chat, read in one place, after the grammar
    and after the check that keeps a question or a greeting as chat (review
    round 1). First a list led by its day ("tomorrow: paperwork 1h, fitness
    40 min", "tonight: partner time"): the braindump "plan my day: …" takes,
    on that day. A line whose list starts with its own verb ("tomorrow: block
    gym 1h") reads as that verb says. Then "I need to do …", then a bare list
    with a length on each task. Each leaves a list in a rule's words to the
    rule's readers, and a list with a part that is chat as it was. */
function listRead(text: string, now: Date): ScheduleIntent | null {
  const t = text.replace(/[.!]+$/, '')
  const led = t.match(/^(today|tonight|tomorrow|[a-z]+day)(?:\s*:|\s+[—–-])\s*([\s\S]+)$/i)
  const ledOffset = led ? dayWordOffset(led[1], now) : null
  if (led && ledOffset != null) {
    if (ASK_VERB.test(led[2]) || RULE_WORDS.test(led[2])) return null
    const places = listPlaces(led[2], { evening: /^tonight$/i.test(led[1]) })
    return places.length && !places.some(chatPart)
      ? { kind: 'proposeDay', proposeDay: { dayOffset: ledOffset, apply: true }, places }
      : null
  }
  const needM = t.match(NEED_TO)
  return listOnDay(needM ? needM[1] : t, now, { lengthEach: !needM })
}

/* "how is personal time this week?" names its subject; these name the week
   itself, and stay with the week's own readers */
const NOT_A_BUDGET =
  /^(?:it|things|everything|the\s+week|my\s+week|week|today|my\s+day|the\s+day)$/i

/* task 107: "what are my rules" · "show my rules" · "what do you know
   about my week" ask for the standing rules, grouped */
const RULES_ASK =
  /^(?:(?:what(?:'s|’s|\s+is|\s+are)|show(?:\s+me)?|list|tell\s+me|remind\s+me\s+of)\s+(?:all\s+)?my\s+(?:standing\s+)?rules|(?:my\s+)?(?:standing\s+)?rules|what\s+do\s+you\s+know\s+about\s+my\s+week)\??$/i

/* task 107: what a "why" may name instead of a block: the day, the week,
   everything (each has its own readers, or none) */
const NOT_A_BLOCK =
  /^(?:everything|anything|something|nothing|all(?:\s+of\s+(?:it|this|them))?|things|stuff|today|tonight|tomorrow|(?:the|my|this)\s+(?:day|week|calendar|schedule|plan))$/i
const WHY_WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

/** task 107: the place a "why" names after the block: "there", "at 21:15
    on friday", "to 15:30 tomorrow". Null when the words name no place. */
function whyPlace(words: string): Omit<WhyAsk, 'query' | 'moved'> | null {
  const w = words.trim().toLowerCase()
  if (/^(?:there|here|where\s+it\s+is)$/.test(w)) return {}
  const out: Omit<WhyAsk, 'query' | 'moved'> = {}
  const at = w.match(/(?:^|\s)(?:at|to|for)\s+(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?|noon)(?=\s|$)/)
  const atMin = at ? clockMin(at[1]) : null
  if (atMin != null) out.startMin = atMin
  const day = w.match(
    /(?:^|\s)(today|tonight|tomorrow|(?:on\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)day)(?=\s|$)/
  )
  if (day) {
    const d = day[1].replace(/^on\s+/, '')
    if (d === 'tomorrow') out.dayOffset = 1
    else if (d === 'today' || d === 'tonight') out.dayOffset = 0
    else out.weekday = WHY_WEEKDAYS.indexOf(d.slice(0, 3))
  }
  /* every word is the place's: a time, a day, and the words that join them */
  const rest = w
    .replace(/(?:^|\s)(?:at|to|for)\s+(?:\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?|noon)(?=\s|$)/, ' ')
    .replace(
      /(?:^|\s)(?:on\s+)?(?:today|tonight|tomorrow|(?:mon|tues|wednes|thurs|fri|satur|sun)day)(?=\s|$)/,
      ' '
    )
    .replace(/\b(?:there|here|again)\b/g, ' ')
    .trim()
  return Object.keys(out).length && !rest ? out : null
}

/** task 107: "why is paperwork there?" · "why is budget review at 21:15 on
    friday?" · "why did you move gaming?" · "why was lunch moved to 15:30
    tomorrow" · "why did the report move?": the block named, the place
    named, and whether the ask is about a move. A "why" about anything but a
    block of the week reads as it does without this. */
function parseWhyAsk(t: string): WhyAsk | null {
  const q = t.replace(/\s*\?+$/, '')
  let moved = false
  let said: string | null = null
  let placeNeeded = false
  const youM = q.match(
    /^why\s+(?:did|have|would)\s+you\s+(move|moved|put|place|placed|schedule|scheduled|add|added|plan|planned|book|booked)\s+(.+)$/i
  )
  const didM = q.match(
    /^why\s+(?:did|does|has)\s+(.+?)\s+(?:move|get\s+moved|been\s+moved)(?:\s+(.+))?$/i
  )
  const wasM = q.match(
    /^why\s+(?:was|were|is|are|has|have)\s+(.+?)\s+(?:been\s+)?moved(?:\s+(.+))?$/i
  )
  const isM = q.match(/^why\s+(?:is|are|’s|'s)\s+(.+)$/i)
  if (youM) {
    moved = /^move/i.test(youM[1])
    said = youM[2]
  } else if (didM) {
    moved = true
    said = didM[2] ? `${didM[1]} ${didM[2]}` : didM[1]
  } else if (wasM) {
    moved = true
    said = wasM[2] ? `${wasM[1]} ${wasM[2]}` : wasM[1]
  } else if (isM) {
    said = isM[1]
    placeNeeded = true
  }
  if (!said) return null
  /* the block's name, then the place: the first split whose tail is a place */
  const words = said.trim().split(/\s+/)
  let name = said.trim()
  let place: Omit<WhyAsk, 'query' | 'moved'> | null = null
  for (let i = 1; i < words.length; i++) {
    const p = whyPlace(words.slice(i).join(' '))
    if (p) {
      name = words.slice(0, i).join(' ')
      place = p
      break
    }
  }
  if (placeNeeded && !place) return null
  const query = name
    .replace(/^(?:my|the|your)\s+(?=\S+\s*\S)/i, '')
    .replace(/\s+(?:block|session|slot|one)$/i, '')
    .trim()
  if (!query || NOT_A_BLOCK.test(query)) return null
  return { query, ...(moved ? { moved: true } : {}), ...place }
}

function parsePlannerAsk(text: string, now: Date): ScheduleIntent | null {
  const t = text.trim().replace(/[.!]+$/, '')
  /* task 101 item 5: "does my week fit?" · "is my week too full?" · "fit
     check for the week" ask about the week as a week */
  if (
    /^(?:does|will|can)\s+(?:my|this|the)\s+week\s+(?:fit|work|hold(?:\s+it\s+all|\s+everything)?)(?:\s+(?:it\s+)?all|\s+everything)?\??$/i.test(
      t
    ) ||
    /^(?:is|will)\s+(?:my|this|the)\s+week\s+(?:be\s+)?(?:too\s+full|overbooked|over\s*full)\??$/i.test(
      t
    ) ||
    /^fit\s+check\s+(?:for\s+)?(?:my|this|the)\s+week\??$/i.test(t)
  )
    return { kind: 'fit', fit: { dayOffset: 0, week: true } }
  /* PLANNER slice 3: "does today fit?" · "will thursday fit?" · "fit check" */
  const fitM =
    t.match(
      /^(?:does|will|can)\s+(today|tonight|tomorrow|my\s+day|the\s+day|[a-z]+day)\s+(?:fit|work|hold(?:\s+it\s+all|\s+everything)?)(?:\s+(?:it\s+)?all|\s+everything)?\??$/i
    ) ??
    t.match(
      /^(?:is|will)\s+(today|tomorrow|[a-z]+day)\s+(?:too\s+full|overbooked|over\s*full)\??$/i
    ) ??
    t.match(/^fit\s+check(?:\s+(?:for\s+)?(today|tomorrow|[a-z]+day))?\??$/i) ??
    /* task 93: "what fits today?" · "how much free time do I have today?" ·
       "do I have time for a 2 hour session today?" */
    t.match(/^what\s+(?:still\s+)?fits\s+(today|tonight|tomorrow|[a-z]+day)\??$/i) ??
    t.match(
      /^how\s+much\s+(?:free\s+)?time\s+do\s+i\s+have(?:\s+left)?\s+(today|tonight|tomorrow|[a-z]+day)\??$/i
    ) ??
    t.match(
      /^do\s+i\s+have\s+(?:the\s+)?time\s+for\s+.+?\s+(today|tonight|tomorrow|[a-z]+day)\??$/i
    )
  if (fitM) {
    const dayOffset = dayWordOffset(fitM[1] ?? 'today', now)
    if (dayOffset != null) return { kind: 'fit', fit: { dayOffset } }
  }
  /* PLANNER slice 6: "plan my day" · "shape tomorrow" · "set up thursday"
     set the day; "propose today" (a chip's reply: "propose today again")
     offers it */
  const dayM = t
    /* task 93: "help me plan my day" is "plan my day" */
    .replace(/^(?:(?:can|could|will)\s+you\s+)?help\s+me\s+(?:to\s+)?(?=plan\b)/i, '')
    .match(
      /^(plan(?:\s+out)?|shape|set\s+up|lay\s+out|propose)\s+(?:my\s+|the\s+)?(today|tonight|tomorrow|day|[a-z]+day)(?:\s+again)?\??$/i
    )
  if (dayM) {
    const dayOffset = dayWordOffset(/^day$/i.test(dayM[2]) ? 'today' : dayM[2], now)
    if (dayOffset != null)
      return { kind: 'proposeDay', proposeDay: { dayOffset, apply: !/^propose$/i.test(dayM[1]) } }
  }
  /* task 93: "what should I do today?" asks for the day's shape: offered */
  const whatM = t.match(/^what\s+should\s+i\s+(?:do|work\s+on)\s+(today|tomorrow|[a-z]+day)\??$/i)
  const whatOffset = whatM ? dayWordOffset(whatM[1], now) : null
  if (whatOffset != null)
    return { kind: 'proposeDay', proposeDay: { dayOffset: whatOffset, apply: false } }
  /* "plan my day: paperwork 1h, call the bank, gym" sets the day, and the
     braindump after the colon goes in on it: one place per task, each with
     the length or time it was given, so every task the owner named lands */
  const dumpM = t.match(
    /^(?:plan(?:\s+out)?|shape|set\s+up|lay\s+out)\s+(?:my\s+|the\s+)?(today|tonight|tomorrow|day|[a-z]+day)\s*[:—–-]\s*([\s\S]+)$/i
  )
  if (dumpM) {
    const dayOffset = dayWordOffset(/^day$/i.test(dumpM[1]) ? 'today' : dumpM[1], now)
    const places = listPlaces(dumpM[2], { evening: /^tonight$/i.test(dumpM[1]) })
    if (dayOffset != null && places.length)
      return { kind: 'proposeDay', proposeDay: { dayOffset, apply: true }, places }
  }
  /* "how is personal time this week?" · "how am I doing on paperwork?" ·
     "how are my budgets?" */
  if (
    /^how(?:'s|\s+is|\s+are)\s+(?:my\s+)?budgets?(?:\s+(?:going|looking|doing))?(?:\s+this\s+week)?\??$/i.test(
      t
    )
  )
    return { kind: 'budgets', budgets: {} }
  const budgetM =
    t.match(
      /^how(?:'s|\s+is|\s+are)\s+(.+?)(?:\s+(?:going|looking|doing|coming\s+along))?\s+this\s+week\??$/i
    ) ?? t.match(/^how\s+am\s+i\s+doing\s+(?:on|with)\s+(.+?)(?:\s+this\s+week)?\??$/i)
  if (budgetM) {
    const about = ruleSubject(budgetM[1])
    if (about && !NOT_A_BUDGET.test(about)) return { kind: 'budgets', budgets: { about } }
  }
  const order = parsePriorityList(t)
  if (order) return { kind: 'priorities', priorities: { op: 'set', order } }
  if (
    /^(?:what\s+(?:are|is)|what's|show(?:\s+me)?|list|tell\s+me|remind\s+me\s+of)\s+(?:my\s+|the\s+)?(?:top\s+)?priorit(?:y|ies)\??$/i.test(
      t
    ) ||
    /^(?:my\s+)?priorities\??$/i.test(t)
  )
    return { kind: 'priorities', priorities: { op: 'show' } }
  /* task 107: the rules by kind, and what placed a block */
  if (RULES_ASK.test(t)) return { kind: 'rules' }
  const why = parseWhyAsk(t)
  if (why) return { kind: 'why', why }
  /* a move names its rank in words ("first", "last") or as a number; a
     number counts only beside "priority", "place" or "on my priorities", so
     "put the review on 12th" stays a date. A bare word rank ("put dinner
     last") carries `named: false`, and the floor acts on it only for an entry
     already ranked; for anything else it offers to add it (review #255). */
  const WORD_ORD = '(first|second|third|fourth|fifth|last|top|bottom)'
  const NUM_ORD = '(\\d+(?:st|nd|rd|th)?)'
  const LIST = '(?:\\s+(?:on|in|of)\\s+my\\s+(?:priorities|priority\\s+list))'
  const RANK = '(?:\\s+(?:place|priority))'
  const LEAD = '(?:at\\s+the\\s+|at\\s+|to\\s+the\\s+|to\\s+)?'
  const wordM = t.match(
    new RegExp(`^(put|rank)\\s+(.+?)\\s+${LEAD}${WORD_ORD}(${RANK}?${LIST}?)$`, 'i')
  )
  const numM =
    t.match(new RegExp(`^(put|rank)\\s+(.+?)\\s+${LEAD}${NUM_ORD}${RANK}${LIST}?$`, 'i')) ??
    t.match(new RegExp(`^(put|rank)\\s+(.+?)\\s+${LEAD}${NUM_ORD}${LIST}$`, 'i'))
  const makeM = t.match(
    new RegExp(
      `^make\\s+(.+?)\\s+(?:my\\s+)?(?:${WORD_ORD}\\s+priority|priority\\s+(?:#|number\\s+)?(\\d+))$`,
      'i'
    )
  )
  const topM = t.match(/^move\s+(.+?)\s+to\s+the\s+(top|bottom)\s+of\s+my\s+priorities$/i)
  /* a priority said as a fact: "work is my top priority", "work matters
     most", "work comes first" (task 73) */
  const said =
    /^(?!(?:wh\w*|how|(?:every|some|no|any)(?:one|body|thing)|it|this|that|s?he|they|we|i|you|do|does|did|is|are|should|must|can|could|will|would)\b)/i
  /* task 86 (a): "fitness is my top priority, then paperwork, then work"
     ranks the whole list, as "priorities: fitness, paperwork, work" does */
  const chainM = said.test(t)
    ? t.match(
        /^(.+?)\s+(?:is|are)\s+my\s+(?:top|first|number\s+one)\s+priority\s*,\s*((?:and\s+)?then\s+[^,]+?(?:\s*,\s*(?:and\s+)?then\s+[^,]+?)*)$/i
      )
    : null
  if (chainM) {
    const rest = chainM[2].split(/\s*,\s*/).map((x) => x.replace(/^(?:and\s+)?then\s+/i, ''))
    const chain = parsePriorityList(`priorities: ${[chainM[1], ...rest].join(', ')}`)
    if (chain) return { kind: 'priorities', priorities: { op: 'set', order: chain }, plain: true }
  }
  const saidM = said.test(t)
    ? (t.match(/^(.+?)\s+(?:is|are)\s+my\s+(?:top|first|number\s+one)\s+priority$/i) ??
      t.match(/^(.+?)\s+(?:matters?\s+most|comes?\s+first)$/i))
    : null
  const move = saidM
    ? { match: saidM[1], rank: 'first', named: true }
    : wordM
      ? {
          match: wordM[2],
          rank: wordM[3],
          named: wordM[1].toLowerCase() === 'rank' || wordM[4] !== '',
        }
      : numM
        ? { match: numM[2], rank: numM[3], named: true }
        : makeM
          ? { match: makeM[1], rank: makeM[2] ?? makeM[3], named: true }
          : topM
            ? { match: topM[1], rank: topM[2], named: true }
            : null
  if (move) {
    const to = rankWord(move.rank ?? '')
    const match = ruleSubject(move.match)
    /* "put the dentist on the fifth" names a date: the words before the rank
       end on a preposition, so it stays what it was */
    const dated = /\s(?:on|on\s+the|by|for|in|at|to)$/i.test(match)
    if (to != null && match && !dated && !/^(?:it|that|this)$/i.test(match))
      return {
        kind: 'priorities',
        priorities: { op: 'move', match, to, ...(move.named ? {} : { named: false }) },
      }
  }
  const offM = t.match(/^(?:take|remove|drop)\s+(.+?)\s+(?:off|from|out\s+of)\s+my\s+priorities$/i)
  if (offM) return { kind: 'forget', forget: { kind: 'priority', match: ruleSubject(offM[1]) } }
  const forgetM = t.match(/^forget\s+(?:about\s+)?(.+)$/i)
  if (forgetM) {
    const rest = forgetM[1].trim()
    /* "forget it" / "forget that" with nothing to name: the floor asks which
       rule to let go, and keeps it out of the inbox (task 73) */
    if (/^(?:it|that|this|everything|all\s+(?:of\s+)?(?:it|that)|about\s+it)$/i.test(rest))
      return { kind: 'forget' }
    const asPriority = rest.match(
      /^(.+?)\s+(?:as\s+a\s+priority|priority|from\s+my\s+priorities)$/i
    )
    if (asPriority)
      return { kind: 'forget', forget: { kind: 'priority', match: ruleSubject(asPriority[1]) } }
    const asBudget = rest.match(/^(.+?)\s+budget$/i)
    if (asBudget)
      return { kind: 'forget', forget: { kind: 'budget', match: ruleSubject(asBudget[1]) } }
    /* "forget that gym is always at 7am": the rule as it was said */
    const said = parsePref(rest.replace(/^that\s+/i, ''))
    if (said.kind !== 'fact')
      return { kind: 'forget', forget: { kind: said.kind, match: said.match } }
    return { kind: 'forget', forget: { match: ruleSubject(rest.replace(/\s+rule$/i, '')) } }
  }
  if (!ASK_VERB.test(t)) {
    const pref = parseBudget(t) ?? parseFlex(t, t, true)
    if (pref) return { kind: 'remember', pref }
    /* task 86: a rule said in plain talk writes its documented form's records */
    const plain = plainRule(t)
    if (plain) return { kind: 'remember', ...plain, plain: true }
    const weekly = weeklySaid(t, now)
    if (weekly) return weekly
  }
  return null
}

/* task 86 (e): a weekly time said as a standing fact, "team sync tuesdays
   10:00" or "team sync every tuesday at 10:00", is the documented weekly form
   "add team sync every tuesday at 10:00": the series itself. A bare weekday
   ("team sync tuesday 10:00") stays the one day it names. */
const WD_FULL = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)'
const WD_ANY = `(?:${WD_FULL.slice(3, -1)}|mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)`
const WD_LIST = (d: string) => `${d}(?:\\s*(?:,|and|&)\\s*${d})*`
const WEEKLY_SAID = new RegExp(
  `^(.+?)\\s+(?:(?:every|each)\\s+(${WD_LIST(WD_ANY)})|(?:on\\s+)?(${WD_LIST(`${WD_FULL}s`)}))\\s+(?:at\\s+)?(\\d{1,2}:\\d{2}\\s*(?:am|pm)?|\\d{1,2}\\s*(?:am|pm))$`,
  'i'
)
function weeklySaid(t: string, now: Date): ScheduleIntent | null {
  const m = t.match(WEEKLY_SAID)
  if (!m || REPEAT_LEAD.test(t) || /\d/.test(m[1]) || m[1].split(/\s+/).length > 5) return null
  const days = (m[2] ?? m[3]).replace(/(day)s\b/gi, '$1')
  const ask = parseCommandInner(`add ${m[1]} every ${days} at ${m[4]}`, now)
  const place = ask.kind === 'plan' && ask.places?.length === 1 ? ask.places[0] : null
  if (!place?.rrule) return null
  const standing = { ...place, standing: true as const }
  /* the owner said it weekly: no one-day reading to offer */
  delete standing.oneDay
  return { ...ask, places: [standing] }
}

/* ── conversational referents (#320) ──────────────────────────────────────
   A follow-up that names no block ("move it earlier", "make that 45", "the one
   after lunch") leans on the session's last-touched block, or points at the
   live week by position. parse.ts only NAMES the target as a sentinel string in
   `query`; week.resolveReferent turns a sentinel into a concrete block id
   against the live week — ONE resolver for the keyed and keyless paths alike,
   so the two never drift. Relative deltas ride the intent as signed minutes;
   the executor does the math after resolution, against the referent's current
   start/duration (today move/edit read the live block, parse.ts stays pure). */

/** Deictic sentinel: "it/that/this" with no other noun → the last-touched
    block. week.resolveReferent swaps it for the session's lastReferent id. */
export const REFERENT = '@referent'

/** Plural sentinel (task 88, review r1 on #345): "them", "these", "those"
    point to more than one block, so the reopen grammar asks which rather than
    reading a title. week.resolveReferent finds none for it, and the store
    answers with its own question. */
export const PLURAL_REFERENT = '@them'
const PLURAL_POINTER = /^(?:them|these|those)(?:\s+(?:ones|blocks))?$/i
function trimCourtesy(phrase: string): string {
  return phrase
    .trim()
    .replace(/^please\s+/i, '')
    .replace(/[?.!]+$/, '')
    .replace(/\s+(?:please|pls|thanks)$/i, '')
    .replace(/[?.!]+$/, '')
    .trim()
}

function pluralQuery(phrase: string): string | null {
  return PLURAL_POINTER.test(trimCourtesy(phrase)) ? PLURAL_REFERENT : null
}

/** Done-pick sentinel (task 88, review r1 on #345): "the one", "the block"
    and "the thing" describe, and a day or a time after them is the
    description ("reopen the one at 9", "the block on monday", "the 9am
    one"). The reopen picks among this week's done blocks by that day and
    time (the intent's `fromDayOffset` and `at`), or asks. */
export const DONE_PICK = '@done'
const DESCRIPTIVE_HEAD = /^(?:the|that|this)\s+(?:one|block|thing)$/i

const DEICTIC =
  /^(it|that|this|that one|this one|the one|the block|the thing|it again|the same( one)?|the last (one|thing)( i (added|made|placed|created|did))?|the (one|thing) i just (added|made|placed|created|did))$/i
const NEXT_ONE = /^(my |the )?next( (block|one|thing|task|up|meeting|event))?$/i
const AT_TIME =
  /^(?:the|my) (\d{1,2})(:(\d{2}))?\s*(am|pm)?( (block|one|meeting|thing|slot|event))?$/i
const AFTER_ONE =
  /^(the )?(one |block |task |thing |meeting |event )*(right )?after (the |my )?(.+)$/i
const BEFORE_ONE =
  /^(the )?(one |block |task |thing |meeting |event )*(right )?before (the |my )?(.+)$/i

/** Strip a trailing generic noun + stray punctuation off a positional anchor,
    so "after the standup block" anchors on "standup". */
function anchorText(raw: string): string {
  return raw
    .replace(/[?.!,]+$/, '')
    .replace(/\s+(block|one|thing|task|meeting|event)$/i, '')
    .trim()
}

/** A bare/pronoun/positional target phrase → a resolver sentinel, or null when
    the phrase names a real title (then the caller resolves it the ordinary
    way). Pure text → sentinel; no week is consulted here. */
export function referentQuery(phrase: string): string | null {
  const p = phrase
    .trim()
    .replace(/^please\s+/i, '')
    .replace(/[?.!]+$/, '')
    .trim()
  if (!p) return null
  if (DEICTIC.test(p)) return REFERENT
  if (NEXT_ONE.test(p)) return '@next'
  const at = p.match(AT_TIME)
  if (at) {
    let h = Number(at[1])
    const min = at[3] ? Number(at[3]) : 0
    const ap = at[4]?.toLowerCase()
    if (ap === 'pm' && h < 12) h += 12
    if (ap === 'am' && h === 12) h = 0
    if (!ap && h >= 1 && h <= 7) h += 12 // "the 3" reads pm in a 1pm world
    return `@at:${h * 60 + min}`
  }
  const af = p.match(AFTER_ONE)
  if (af) return `@after:${anchorText(af[5])}`
  const bf = p.match(BEFORE_ONE)
  if (bf) return `@before:${anchorText(bf[5])}`
  return null
}

/* batch (#75): wide changes, keyless.
   · a shift: "push everything after 3pm back an hour", "pull all work before
     noon 30 min earlier", "push all "deck" after 9:00 and before 12:00 on
     thursday later by 30 min"
   · a move to another day: "move all of today's work to tomorrow", "move all
     thursday's deck review blocks to friday", "move all my blocks to friday"
   Each needs a batch word: "everything", a tag, quoted title words, "blocks",
   "my", a start window, a day's possessive or "of". So "push all hands back an
   hour" and "move all hands to friday" stay single-block moves. A confirm chip
   re-asks in these words for every selector a batch can hold (both edges, quoted
   title words, a date past this week), ending " — yes, all N · TOKEN": the count
   and the list token the owner said yes to. */
const BATCH_TAGS: Tag[] = ['work', 'private', 'health', 'rest']
const BATCH_YES = /\s*[—–-]+\s*yes,?\s+all\s+(\d+)(?:\s*·\s*([a-z0-9]+))?\s*$/
const BATCH_CLOCK = String.raw`noon|\d{1,2}(?::\d{2})?\s*(?:am|pm)?`
const BATCH_WINDOW = String.raw`(?:\s+after\s+(${BATCH_CLOCK}))?(?:\s+(?:and\s+)?before\s+(${BATCH_CLOCK}))?`
const BATCH_SHIFT = new RegExp(
  String.raw`^(?:push|move|shift|bring|pull)\s+(everything|all(?:\s+my)?(?:\s+(work|private|health|rest))?(?:\s+"([^"]*)")?(?:\s+(blocks))?)` +
    BATCH_WINDOW +
    String.raw`(?:\s+(today|tomorrow|on\s+(?:[a-z]+|\d{4}-\d{2}-\d{2})))?\s+(.+)$`
)
/* a shift's tail, read strictly: an amount and a direction ("back an hour",
   "30 min earlier", "later by 60 min"), then optionally the day. Any other word
   left over ("after lunch", "this afternoon") means the ask isn't one MEW can
   line up exactly, so it asks rather than guess the whole day */
const SHIFT_AMOUNT = String.raw`(?:\d+(?:\.\d+)?\s*(?:h|hr|hrs|hours?|m|mins?|minutes?)?|an\s+hour|half\s+an\s+hour)`
const SHIFT_DIR = String.raw`(?:later|back|backwards?|forward|out|delayed?|earlier|sooner|up)`
const BATCH_SHIFT_TAIL = new RegExp(
  String.raw`^(?:${SHIFT_DIR}\s+(?:by\s+)?${SHIFT_AMOUNT}|${SHIFT_AMOUNT}\s+${SHIFT_DIR})(?:\s+(today|tomorrow|on\s+(?:[a-z]+|\d{4}-\d{2}-\d{2})))?$`
)
const BATCH_MOVE = new RegExp(
  String.raw`^move\s+all\s+(of\s+)?(?:(today's|tomorrow's|[a-z]+day's|\d{4}-\d{2}-\d{2}'s)\s+)?(.+?)` +
    BATCH_WINDOW +
    String.raw`\s+to\s+(today|tomorrow|(?:on\s+)?[a-z]+day|(?:on\s+)?\d{4}-\d{2}-\d{2})$`
)

const BATCH_TAG = new RegExp(
  String.raw`^(?:tag|retag|mark)\s+all\s+(of\s+)?(?:(today's|tomorrow's|[a-z]+day's|\d{4}-\d{2}-\d{2}'s)\s+)?(.+?)` +
    BATCH_WINDOW +
    String.raw`\s+as\s+(work|private|health|rest)$`
)

/* "between 2 and 5pm" is the two-edge window "after 2pm and before 5pm" (#75
   slice 2): a bare first hour takes the second's half of the day when it comes
   earlier on the clock ("between 2 and 5pm"), and the other half when it can't
   ("between 11 and 1pm" is 11am to 1pm) */
const BETWEEN = new RegExp(String.raw`\bbetween\s+(${BATCH_CLOCK})\s+and\s+(${BATCH_CLOCK})\b`)
function betweenAsEdges(text: string): string {
  return text.replace(BETWEEN, (_m, a: string, b: string) => {
    const from = a.trim()
    const to = b.trim()
    const half = to.match(/(am|pm)$/)?.[1]
    const bareFrom = from.match(/^(\d{1,2})(?::\d{2})?$/)
    const toHour = Number(to.match(/^(\d{1,2})/)?.[1] ?? NaN)
    const fromHour = bareFrom ? Number(bareFrom[1]) : NaN
    let first = from
    if (half && bareFrom && fromHour >= 1 && fromHour <= 12) {
      const same = fromHour % 12 <= toHour % 12
      first = `${from}${same ? half : half === 'pm' ? 'am' : 'pm'}`
    }
    /* the clock's optional am/pm can swallow the space after it: give it back */
    return `after ${first} and before ${to}${b.slice(b.trimEnd().length)}`
  })
}

/** "3pm" · "3:30pm" · "15:00" · "noon" → minutes; a bare "3" is ambiguous → null */
function batchClock(s: string): number | null {
  const t = s.trim().toLowerCase()
  if (t === 'noon') return 12 * 60
  const m = t.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/)
  if (!m) return null
  const h = Number(m[1])
  const min = m[2] ? Number(m[2]) : 0
  if (min > 59) return null
  if (m[3]) {
    if (h < 1 || h > 12) return null
    return ((h % 12) + (m[3] === 'pm' ? 12 : 0)) * 60 + min
  }
  if (m[2] || h >= 13) return h <= 23 ? h * 60 + min : null
  return null
}

function parseBatch(text: string, now: Date): ScheduleIntent | null {
  let lower = text.trim().toLowerCase()
  let confirmCount: number | undefined
  let confirmToken: string | undefined
  const yes = lower.match(BATCH_YES)
  if (yes && yes.index != null) {
    confirmCount = Number(yes[1])
    confirmToken = yes[2]
    lower = lower.slice(0, yes.index).trim()
  }
  /* task 93: "I'm running late, push everything by 30 minutes": what is
     still to come today goes later by that much */
  const late = lower.match(/^i['’]?m\s+running\s+(?:late|behind)\W+/)
  lower = betweenAsEdges(lower.slice(late?.[0].length ?? 0)).replace(
    /^(push\s+(?:everything|all(?:\s+my)?(?:\s+blocks)?))\s+by\s+/,
    '$1 back by '
  )
  const confirm = {
    ...(confirmCount != null ? { confirmCount } : {}),
    ...(confirmToken ? { confirmToken } : {}),
  }
  /* a day word, weekday or (for a day past this week) a date, as days from today */
  const dayOf = (phrase: string | undefined): number | undefined => {
    if (!phrase) return undefined
    const p = phrase.replace(/^on\s+/, '').replace(/'s$/, '')
    if (/^\d{4}-\d{2}-\d{2}$/.test(p)) {
      const today = dayKey(now)
      if (dayKey(fromDayKey(p)) !== p) return undefined
      const off = Math.round((fromDayKey(p).getTime() - fromDayKey(today).getTime()) / 86_400_000)
      return off >= 0 && off <= 13 ? off : undefined
    }
    const d = parseDayOffset(p, now)
    return d ? d.offset : undefined
  }
  /* a start window; a bare hour ("after 3") is 3am or 3pm: ask, rather than read
     a block called "everything after 3" */
  const windowOf = (after?: string, before?: string) => {
    const bare = [after, before].find((c) => c != null && /^\d{1,2}$/.test(c.trim()))
    if (bare)
      return {
        ask: {
          kind: 'chat' as const,
          reply: `after ${bare.trim()}am or ${bare.trim()}pm? say "after ${bare.trim()}pm" and I'll line them up.`,
        },
      }
    const afterMin = after != null ? batchClock(after) : undefined
    const beforeMin = before != null ? batchClock(before) : undefined
    if (afterMin === null || beforeMin === null) return null
    return {
      window: {
        ...(afterMin != null ? { afterMin } : {}),
        ...(beforeMin != null ? { beforeMin } : {}),
      },
    }
  }

  /* a shift: minutes later or earlier, the same day */
  const shiftM = lower.match(BATCH_SHIFT)
  const deltaMin = shiftM ? (parseTimeShift(shiftM[8])?.minutes ?? null) : null
  if (shiftM && deltaMin != null) {
    const [, who, tag, quoted, blocks, after, before, dayBefore, tail] = shiftM
    if (
      /^all(?: my)?$/.test(who) &&
      !tag &&
      quoted == null &&
      !blocks &&
      after == null &&
      before == null
    )
      return null
    const win = windowOf(after, before)
    if (!win) return null
    if (win.ask) return win.ask
    const strict = tail.match(BATCH_SHIFT_TAIL)
    if (!strict || (dayBefore && strict[1]))
      return {
        kind: 'chat',
        reply: `I can move them together with a start time and a day, like "push everything after 3pm back an hour tomorrow".`,
      }
    const day = dayBefore ?? strict[1]
    const dayOffset = dayOf(day)
    if (day && dayOffset == null) return null
    return {
      kind: 'batch',
      batch: {
        ...(dayOffset != null ? { dayOffset } : {}),
        /* the task's check: a shift that names nothing moves what is still
           to come today, whatever leads it (review round 1) */
        ...((late || (!tag && quoted == null && before == null)) && !dayOffset && !after
          ? { afterMin: minOfDay(now) }
          : {}),
        ...win.window,
        ...(tag ? { tag: tag as Tag } : {}),
        ...(quoted?.trim() ? { titleQuery: quoted.trim() } : {}),
        op: 'shift',
        deltaMin,
        ...confirm,
      },
    }
  }

  /* a move to another day, same clock: "move all [of] [day's] [my] <tag |
     "title words" | title words blocks | blocks> [window] to <day>" */
  /* the selection a move or a retag names: "[of] [day's] [my] <tag | "title words" |
     title words blocks | blocks> [window]" (#75 slice 1, shared by slice 2) */
  const readSelection = (
    of: string | undefined,
    fromDay: string | undefined,
    whatIn: string,
    after: string | undefined,
    before: string | undefined
  ):
    | { ask: ScheduleIntent }
    | {
        sel: {
          tag?: Tag
          titleQuery?: string
          dayOffset?: number
          afterMin?: number
          beforeMin?: number
        }
      }
    | null => {
    const fromOffset = dayOf(fromDay)
    if (fromDay && fromOffset == null) return null
    const mine = /^my\s+/.test(whatIn)
    const what = whatIn.replace(/^my\s+/, '').trim()
    const quoted = what.match(/^(?:(work|private|health|rest)\s+)?"([^"]*)"(?:\s+blocks?)?$/)
    const bare = what.replace(/\s+blocks?$/, '')
    const named: { tag?: Tag; titleQuery?: string } = quoted
      ? {
          ...(quoted[1] ? { tag: quoted[1] as Tag } : {}),
          ...(quoted[2].trim() ? { titleQuery: quoted[2].trim() } : {}),
        }
      : /^blocks?$/.test(what)
        ? {}
        : BATCH_TAGS.includes(bare as Tag)
          ? { tag: bare as Tag }
          : { titleQuery: bare }
    /* "move all hands to friday" is one block called All hands, not a batch */
    const signal =
      !!of ||
      !!fromDay ||
      mine ||
      after != null ||
      before != null ||
      !!quoted ||
      /^blocks?$/.test(what) ||
      bare !== what ||
      named.tag != null
    if (!signal || !what) return null
    const win = windowOf(after, before)
    if (!win) return null
    if (win.ask) return { ask: win.ask }
    return {
      sel: { ...(fromOffset != null ? { dayOffset: fromOffset } : {}), ...win.window, ...named },
    }
  }

  /* a move to another day, same clock: "move all [of] [day's] <selection> to <day>" */
  const moveM = lower.match(BATCH_MOVE)
  if (moveM) {
    const [, of, fromDay, whatIn, after, before, toDay] = moveM
    const toDayOffset = dayOf(toDay)
    if (toDayOffset == null) return null
    const read = readSelection(of, fromDay, whatIn, after, before)
    if (!read) return null
    if ('ask' in read) return read.ask
    return { kind: 'batch', batch: { ...read.sel, op: 'moveToDay', toDayOffset, ...confirm } }
  }

  /* a retag, in place (#75 slice 2): "tag all [of] [day's] <selection> as <tag>" */
  const tagM = lower.match(BATCH_TAG)
  if (tagM) {
    const [, of, fromDay, whatIn, after, before, toTag] = tagM
    const read = readSelection(of, fromDay, whatIn, after, before)
    if (!read) return null
    if ('ask' in read) return read.ask
    return {
      kind: 'batch',
      batch: { ...read.sel, op: 'setTag', toTag: toTag as Tag, ...confirm },
    }
  }
  return null
}

/** "undo", "undo that", "no, put it back", "take that back", "revert it" —
    the whole message, with an optional lead-in ("no", "oops", "actually") and a
    closing "please" (#118). */
const OOPS = String.raw`(?:no|oops|actually|wait|hmm)[,.!]*\s+`
const UNDO_ASK = new RegExp(
  String.raw`^(?:${OOPS})?(?:undo(?:\s+(?:that|it|this|the\s+last\s+(?:one|change|step)))?|put\s+(?:it|that|them)\s+back|take\s+(?:it|that)\s+back|revert\s+(?:that|it))(?:[,\s]+please)?[.!]*$`
)

/** A relative TIME shift for move — signed minutes, needing both an amount
    ("30 min", "an hour", "half an hour") and a direction (earlier/later, push
    back, move up). Returns null when either is missing, so a plain duration
    ("90m") or a directionless mention ("in an hour") never reads as a shift.
    A bare at/to number is a clock whatever leads; elsewhere a number with no
    move lead needs a unit. A bare amount after a move lead touches its direction
    or "by"; a number right after "the" names the target. With no move lead,
    "in <amount>" is a time from now. The result carries the amount's own text
    and index for the caller to strip. */
function parseTimeShift(text: string): { minutes: number; text: string; index: number } | null {
  const t = text
  const lower = t.toLowerCase()
  const earlier = /\b(earlier|sooner)\b/.test(lower) || /\bup\b/.test(lower)
  const later = /\b(later|back|backwards?|forward|out|delayed?)\b/.test(lower)
  if (!earlier && !later) return null
  const moveLead = /^(?:move|push|shift|bring|pull|nudge)\b/.test(lower)
  if (
    !moveLead &&
    /\bin\s+(?:\d+(?:\.\d+)?\s*(?:h(?:ours?|r)?|m(?:in(?:utes?)?)?)?|half an hour|an hour)\b/.test(
      lower
    )
  )
    return null
  const unit = t.match(/(?<![\w:])(\d+(?:\.\d+)?)\s*(h(?:ours?|rs?)?|m(?:in(?:utes?)?)?)\b/i)
  const bare =
    moveLead && !unit
      ? [...t.matchAll(/(?<![\w:])(\d+(?:\.\d+)?)(?=\s|$)/g)].filter(
          (m) => !/\bthe\s+$/i.test(t.slice(0, m.index))
        )
      : []
  const num =
    unit ??
    bare.find((m) =>
      /\b(?:earlier|sooner|later|back|backwards?|forward|out|delayed?|up|by)\s+$/i.test(
        t.slice(0, m.index)
      )
    ) ??
    bare.find((m) =>
      /^\s+(?:earlier|sooner|later|back|backwards?|forward|out|delayed?|up)\b/i.test(
        t.slice(m.index + m[0].length)
      )
    ) ??
    null
  if (num && !num[2] && num.index != null && /\b(?:at|to)\s+$/i.test(t.slice(0, num.index)))
    return null
  const words = num ? null : t.match(/\b(?:half an hour|an hour)\b/i)
  let amount: number | null = null
  if (num) {
    const unit = (num[2] ?? 'm').toLowerCase()
    amount = /^h/.test(unit) ? Math.round(parseFloat(num[1]) * 60) : Math.round(parseFloat(num[1]))
  } else if (words?.[0].toLowerCase() === 'half an hour') amount = 30
  else if (words) amount = 60
  const read = num ?? words
  if (amount == null || amount <= 0 || !read) return null
  const sign = earlier && !later ? -1 : 1
  return { minutes: sign * amount, text: read[0], index: read.index ?? 0 }
}

/** A relative or absolute DURATION edit aimed at a referent/positional target
    ("make it 45", "make that 90 min", "make it longer", "give it another 30",
    "extend it by an hour"). Returns null when the target names a real title —
    the caller then falls through to the ordinary named-edit grammar so
    "make the release 45" is byte-unchanged. */
/** A duration amount in minutes from a phrase — "45", "45 min", "1.5h", "an
    hour", "half an hour". null when no amount is stated (the caller defaults). */
function parseDurAmount(text: string): number | null {
  const t = text.trim().toLowerCase()
  const num = t.match(/^(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours)?\b/)
  if (num)
    return /^h/.test(num[2] ?? '')
      ? Math.round(parseFloat(num[1]) * 60)
      : Math.round(parseFloat(num[1]))
  if (/^half an hour\b/.test(t)) return 30
  if (/^an hour\b/.test(t)) return 60
  return null
}

/** A relative/absolute duration edit aimed at a referent/positional target
    ("make it 45", "make that 90 min", "make it longer", "give it another 30",
    "extend it by an hour"). Returns null when the target names a real title —
    the caller falls through to the named-edit grammar so "make the release 45"
    is byte-unchanged. */
function parseReferentEdit(text: string): ScheduleIntent | null {
  // relative: "make/give it [N] longer|shorter" (bare ⇒ ±15)
  let m = text.match(
    /^(?:make|set|give|keep)\s+(.+?)(?:\s+(.+?))?\s+(longer|shorter|bigger|smaller)$/i
  )
  if (m) {
    const q = referentQuery(m[1])
    if (q) {
      const amt = m[2] ? (parseDurAmount(m[2]) ?? 15) : 15
      const sign = /longer|bigger/i.test(m[3]) ? 1 : -1
      return { kind: 'edit', query: q, edit: { relDurationMin: sign * amt } }
    }
  }
  // relative: "give it another 30 (min)" / "give it another hour"
  m = text.match(/^give\s+(.+?)\s+another\s+(.+)$/i)
  if (m) {
    const q = referentQuery(m[1])
    const amt = parseDurAmount(m[2])
    if (q && amt != null) return { kind: 'edit', query: q, edit: { relDurationMin: amt } }
  }
  // relative: "extend it (by an hour)" / "shorten it (by 15)" — bare defaults 30
  m = text.match(/^(extend|lengthen|stretch|shorten|trim|shrink)\s+(.+?)(?:\s+by\s+(.+))?$/i)
  if (m) {
    const q = referentQuery(m[2])
    if (q) {
      const sign = /^(extend|lengthen|stretch)/i.test(m[1]) ? 1 : -1
      const amt = m[3] != null ? (parseDurAmount(m[3]) ?? 30) : 30
      return { kind: 'edit', query: q, edit: { relDurationMin: sign * amt } }
    }
  }
  // absolute: "make it 45 (min)" / "make that 90 minutes" (bare number ⇒ minutes)
  m = text.match(
    /^(?:make|set|resize|change)\s+(.+?)\s+(?:to\s+)?(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours)?$/i
  )
  if (m) {
    const q = referentQuery(m[1])
    if (q) {
      const dur = /^h/i.test(m[3] ?? '')
        ? Math.round(parseFloat(m[2]) * 60)
        : Math.round(parseFloat(m[2]))
      return { kind: 'edit', query: q, edit: { durationMin: dur } }
    }
  }
  return null
}

/** A NAMED-target resize (#335) — the duration-only nudge the referent grammar
    (parseReferentEdit) handles for "it/that" but that falls to a WRONG absolute
    edit when the target is named: "make the deck 30 min longer" would drop the
    "longer" and set 30. Here a named target + a longer/shorter suffix (or an
    explicit resize/stretch/shorten verb with "by") yields a RELATIVE resize, and
    "resize X to N" an absolute one. Returns null for a referent target
    (parseReferentEdit owns those) and for the plain "make X N min" absolute edit
    (durEdit owns that, unchanged), so nothing existing regresses. */
function parseResize(text: string): ScheduleIntent | null {
  const mk = (
    raw: string,
    resize: { durationMin?: number; relDurationMin?: number }
  ): ScheduleIntent | null => {
    if (referentQuery(raw)) return null // a referent resize stays an edit (parseReferentEdit)
    const { at, rest } = extractTargetAt(raw)
    const query = cleanTitle(stripTimeWords(rest))
    if (!query) return null
    return { kind: 'resize', query, ...(at ? { at } : {}), resize }
  }
  // "make/set/resize <target> [N unit] longer|shorter|bigger|smaller" (bare ⇒ ±15)
  let m = text.match(
    /^(?:make|set|resize)\s+(.+?)(?:\s+(\d+(?:\.\d+)?\s*(?:m|min|mins|minute|minutes|h|hr|hrs|hour|hours)?))?\s+(longer|shorter|bigger|smaller)$/i
  )
  if (m) {
    const amt = m[2] ? (parseDurAmount(m[2]) ?? 15) : 15
    const out = mk(m[1], { relDurationMin: (/longer|bigger/i.test(m[3]) ? 1 : -1) * amt })
    if (out) return out
  }
  // "extend/lengthen/stretch/shorten/trim/shrink <target> [by <N>]" (bare ⇒ ±30) —
  // NOT the absolute "shorten X to 30m" (that has "to", left to durEdit → edit)
  m = text.match(/^(extend|lengthen|stretch|shorten|trim|shrink)\s+(.+?)(?:\s+by\s+(.+))?$/i)
  if (m && !/\bto\s+\d/i.test(m[2])) {
    const sign = /^(?:extend|lengthen|stretch)/i.test(m[1]) ? 1 : -1
    const amt = m[3] != null ? (parseDurAmount(m[3]) ?? 30) : 30
    const out = mk(m[2], { relDurationMin: sign * amt })
    if (out) return out
  }
  // "give <target> another <N>"
  m = text.match(/^give\s+(.+?)\s+another\s+(.+)$/i)
  if (m) {
    const amt = parseDurAmount(m[2])
    if (amt != null) {
      const out = mk(m[1], { relDurationMin: amt })
      if (out) return out
    }
  }
  // "resize <target> to <N> [min]" — the explicit-verb absolute form
  m = text.match(
    /^resize\s+(.+?)\s+to\s+(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours)?$/i
  )
  if (m) {
    const dur = /^h/i.test(m[3] ?? '')
      ? Math.round(parseFloat(m[2]) * 60)
      : Math.round(parseFloat(m[2]))
    const out = mk(m[1], { durationMin: dur })
    if (out) return out
  }
  return null
}

/** A relative move with NO absolute time (#335): bare "earlier/later" (no amount
    ⇒ the executor's default shift), "to the next free slot", or "to the next
    day". The amount-carrying "30 min earlier" stays a move (parseTimeShift,
    above); an absolute destination ("to 3pm", "to friday") stays a move too
    (guarded here). Requires a leading move verb so stray chat never trips it. */
function parseRelmove(text: string, now: Date): ScheduleIntent | null {
  const lower = text.trim().toLowerCase()
  if (!/^(?:move|push|shift|bring|pull|nudge|bump)\b/.test(lower)) return null
  // an absolute destination (a clock time or a day word) means this is an
  // ordinary move, not a relative nudge — leave it to the move grammar
  if (
    parseDestTime(lower) != null ||
    /\bto\s+\d{1,2}(?::\d{2})?\s*$/.test(lower) ||
    parseDayOffset(lower, now) != null
  )
    return null
  const nextFree =
    /\bnext\s+(?:free\s+|open\s+|available\s+)?(?:slot|opening|time|window)\b/.test(lower) ||
    /\ba\s+new\s+slot\b/.test(lower)
  const nextDay = /\b(?:to\s+the\s+next\s+day|a\s+day\s+later|next\s+day)\b/.test(lower)
  const dir = /\b(?:earlier|sooner|forward)\b/.test(lower)
    ? 'earlier'
    : /\b(?:later|backwards?|back|out)\b/.test(lower)
      ? 'later'
      : null
  const direction: 'earlier' | 'later' | 'next_day' | 'next_free' | null = nextFree
    ? 'next_free'
    : nextDay
      ? 'next_day'
      : dir
  if (!direction) return null
  const body = text
    .trim()
    .replace(/^(?:move|push|shift|bring|pull|nudge|bump)\s+/i, '')
    .replace(
      /\bto\s+the\s+next\s+(?:free\s+|open\s+|available\s+)?(?:slot|opening|time|window|day)\b/gi,
      ' '
    )
    .replace(
      /\b(?:the\s+)?next\s+(?:free\s+|open\s+|available\s+)?(?:slot|opening|time|window|day)\b/gi,
      ' '
    )
    .replace(/\b(?:a\s+new\s+slot|a\s+day\s+later)\b/gi, ' ')
    .replace(/\b(?:earlier|sooner|later|backwards?|back|forward|out)\b/gi, ' ')
    .replace(/\bby\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const refQ = referentQuery(body)
  const { at, rest } = extractTargetAt(body)
  const query = refQ ?? cleanTitle(stripTimeWords(rest))
  if (!query) return null
  return { kind: 'relmove', query, ...(!refQ && at ? { at } : {}), relmove: { direction } }
}

/** Pull a recurring-edit scope word out of an edit/delete ask (#343) so the
    executor can apply it without re-asking, and strip the phrase so the ordinary
    edit/remove grammar parses the remainder cleanly (a trailing scope phrase must
    never pollute a title or a time). Bare "all" is left untouched — the remove
    grammar already reads it as the whole series. The phrases here are the ones
    the store's scope chips re-issue ("just this one", "this and following",
    "across the whole series") plus the natural words a user types ("from now on",
    "the whole series", "all of them"). */
export function extractSeriesScope(text: string): {
  scope?: 'this' | 'following' | 'series'
  text: string
} {
  const rules: [RegExp, 'this' | 'following' | 'series'][] = [
    [/\b(?:just|only)\s+this\s+one\b/i, 'this'],
    [/\bthis\s+one\s+only\b/i, 'this'],
    [/\bthis\s+occurrence(?:\s+only)?\b/i, 'this'],
    [/\bthis\s+and\s+(?:the\s+)?following\b/i, 'following'],
    [/\bthis\s+and\s+(?:the\s+)?(?:ones?|rest)\s+after\b/i, 'following'],
    [/\bfrom\s+(?:now|then|here)\s+on(?:ward|wards)?\b/i, 'following'],
    [/\bgoing\s+forward\b/i, 'following'],
    [/\bthe\s+rest\s+of\s+(?:the\s+|this\s+)?series\b/i, 'following'],
    [/\b(?:across|for)\s+the\s+(?:whole|entire)\s+series\b/i, 'series'],
    [/\bthe\s+(?:whole|entire)\s+series\b/i, 'series'],
    [/\ball\s+of\s+them\b/i, 'series'],
    [/\bevery\s+occurrence\b/i, 'series'],
  ]
  for (const [re, scope] of rules) {
    if (re.test(text)) {
      return {
        scope,
        text: text
          .replace(re, ' ')
          .replace(/\s{2,}/g, ' ')
          .trim(),
      }
    }
  }
  return { text }
}

/** The typed split ask (#73). The target's own time ("the 12:00 deck", "deck
    at 12:00") pins which of several same-named blocks; the around side is a
    clock range or another block, whose time pins which ("the 1pm call"). A
    trailing day phrase (today, tomorrow, on <weekday>) pins the day. "In two",
    "in half" and "into two 30 min blocks" request contiguous pieces instead.
    The rescue chip's exact ask ("…, keep 45m after") rides ahead of this grammar
    in the rules floor (rescue.ts parseSplitAsk) and never reaches here. */
const SPLIT_DAY =
  /\s+(?:on\s+)?(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)$/i

function parseSplit(text: string, now: Date): ScheduleIntent | null {
  const restApproved = /\s*,\s*then the rest(?=\s|$)/i.test(text)
  if (restApproved) text = text.replace(/\s*,\s*then the rest(?=\s|$)/i, '')
  let dayOffset: number | undefined
  const dayM = text.match(SPLIT_DAY)
  if (dayM && dayM.index != null) {
    const d = parseDayOffset(dayM[1], now)
    if (d) {
      dayOffset = d.offset
      text = text.slice(0, dayM.index).trim()
    }
  }
  const m = text.match(/^split\s+(.+?)\s+around\s+(.+?)\.?$/i)
  const timed = m
    ? null
    : text.match(/^split\s+(.+?)\s+into\s+two\s+(\d+)\s*(?:m|min(?:ute)?s?)\s+blocks?\.?$/i)
  const halves =
    m || timed ? null : text.match(/^split\s+(.+?)\s+(?:in\s+(?:two|half)|into\s+two)\.?$/i)
  const targetWords = m?.[1] ?? timed?.[1] ?? halves?.[1]
  if (!targetWords) return null
  let around = m?.[2].trim() ?? ''
  /* a split chip re-asking a rescue split carries its length: ", keep 45m after" */
  let tailMin: number | undefined
  const keepM = around.match(/\s*,\s*keep\s+(\d+)\s*m(?:in(?:ute)?s?)?\s+after$/i)
  if (keepM && keepM.index != null) {
    tailMin = Number(keepM[1])
    around = around.slice(0, keepM.index).trim()
  }
  const refQ = referentQuery(targetWords)
  const target = extractTargetAt(targetWords)
  const query = refQ ?? cleanTitle(stripTimeWords(target.rest))
  if (!query) return null
  const base = {
    kind: 'split' as const,
    query,
    ...(!refQ && target.at ? { at: target.at } : {}),
  }
  const day = {
    ...(dayOffset != null ? { dayOffset } : {}),
    ...(tailMin != null && tailMin > 0 ? { tailMin } : {}),
  }
  if (timed)
    return {
      ...base,
      split: {
        into: { headMin: Number(timed[2]) },
        ...(restApproved ? { restApproved: true } : {}),
        ...day,
      },
      orCapture: text,
    }
  if (halves) return { ...base, split: { into: 'halves', ...day }, orCapture: text }
  if (!around) return null
  const range = parseClockRange(around)
  if (range) {
    return { ...base, split: { gapStartMin: range.startMin, gapEndMin: range.endMin, ...day } }
  }
  const other = extractTargetAt(around)
  const aroundQuery = cleanTitle(stripTimeWords(other.rest))
  if (!aroundQuery) return null
  return {
    ...base,
    split: { aroundQuery, ...(other.at ? { aroundAt: other.at } : {}), ...day },
  }
}

/* a polite lead-in before the block verb (round of #287) */
const LEAD_IN =
  /^\s*(?:(?:hey|ok|okay)\b[,\s]+)?(?:(?:please|pls)\s+)?(?:(?:(?:may|can|could|would|will)\s+(?:i|you|we)|please|pls|i\s+(?:want|need)\s+to|i(?:['’]d|\s+would)\s+like\s+to|let['’]?s)\s+)?(?:(?:please|pls)\s+)?(?=(?:block|schedule|add|hold|plan)\b)/i
/** words that hold a place in a sentence and name nothing: never a title */
const FILLER = /^(?:something|some\s*time|me|it|this|that|anything|stuff)?$/i
/** the verb's own particle ("plan around the dentist", "add up my hours"):
    what follows it is what the ask is about, never the block's title */
const PARTICLE = /^(?:around|up|out|over|through|about|ahead|back|off)\b/i
const SCHEDULING_PREFIX_WORDS = new Set([
  ...COUNT_WORDS,
  'an',
  'the',
  'my',
  'this',
  'some',
  'couple',
  'few',
  'whole',
  'rest',
  'bit',
  'little',
  'of',
  'or',
  'so',
  'time',
  'half',
  'day',
  'hour',
  'hours',
  'hr',
  'hrs',
  'minute',
  'minutes',
  'min',
  'mins',
])
function schedulingOnly(prefix: string): boolean {
  const words = stripTimeWords(prefix).toLowerCase().trim()
  return (
    !words ||
    parseDuration(prefix) != null ||
    PARTICLE.test(prefix.trim()) ||
    words.split(/\s+/).every((word) => SCHEDULING_PREFIX_WORDS.has(word))
  )
}
/** a choice ("or") or a second clause after the ask: the sentence is a
    question, and reads as it did before */
const CHOICE = /\b(?:or|if|so|because|but|unless|since|while|when)\b/i
/** a comma starts a second clause when what follows it says more than a
    time, a day or a length the parser reads: ", 2 hours" and ", tomorrow"
    belong to the ask (review of #292 at b68569f and b0a4772) */
const secondClause = (ask: string, now: Date) => joinSpecs(ask.split(','), now).length > 1

/** What closes a block ask and names nothing (review of #292 at aab12ed):
    "please"/"thanks" at the end, and where it goes ("to my calendar"). "in my
    diary" stays a title's own words ("write in my diary", review of b68569f). */
function stripTails(s: string): string {
  return s
    .replace(
      /\s+(?:(?:to|on|onto|into)\s+(?:the|my)\s+(?:calendar|schedule|diary)|in\s+(?:the|my)\s+(?:calendar|schedule))\b/gi,
      ' '
    )
    .replace(/[\s,]+(?:please|pls|thanks|thank\s+you)[\s.!]*$/i, '')
    .trim()
}

/* Task 93 (the day-one sentences). A name a completion or a stated time
   leads with is a block's only when it reads as one: chat or a sentence
   (chatWords), a to-do led by what to do ("call the bank at 5", #406's
   TODO_VERB) and a rule's words ("is", "are") name none */
const SAYS_IS = /\b(?:is|are|am|was|were|be|been)\b/i
const DONE_WORD = String.raw`(?:done|finished|complete(?:d)?)`
/** what makes a "done" something other than done: praise ("well done", "good
    job"), a part ("half done", "almost finished"), a "not" or a "yet", a
    condition ("once paperwork is done") or a stretch ("finished for the
    day"). The completion's alone */
const NOT_DONE =
  /^(?:well|nicely|job|already|finally|over|for)\b|\b(?:not|never|almost|nearly|half|partly|mostly|still|yet|when|once|until|if|unless)\b/i

/** "done", "finished", "mark it done" (the block the conversation is about),
    "I finished paperwork", "paperwork is done", "paperwork done", "mark
    paperwork as done": a completion, as "done with paperwork" reads. Null
    for a question, and for a name that leads a sentence ("I am done with
    this job and …" reads as before) */
function plainCompletion(text: string): ScheduleIntent | null {
  if (/\?\s*$/.test(text)) return null
  const t = text
    .toLowerCase()
    .replace(/[.!\s]+$/, '')
    .trim()
  if (new RegExp(String.raw`^(?:all\s+)?${DONE_WORD}$`).test(t))
    return { kind: 'complete', query: REFERENT }
  const named =
    t.match(new RegExp(String.raw`^mark\s+(.+?)\s+(?:as\s+)?${DONE_WORD}$`))?.[1] ??
    t.match(/^i(?:\s+have|['’]ve)?\s+(?:just\s+)?(?:finished|completed)\s+(.+)$/)?.[1] ??
    /* "paperwork's done" is "paperwork is done" (review round 1, m3) */
    t.match(
      new RegExp(String.raw`^(.+?)(?:\s+(?:is|was)|['’]s)\s+(?:all\s+)?${DONE_WORD}$`)
    )?.[1] ??
    t.match(new RegExp(String.raw`^(.+?)\s+${DONE_WORD}$`))?.[1]
  if (!named) return null
  const phrase = named.replace(/^(that|it|this)['’]s$/, '$1')
  const refQ = referentQuery(phrase)
  if (refQ) return { kind: 'complete', query: refQ }
  if (
    chatWords(phrase) ||
    TODO_VERB.test(phrase) ||
    SAYS_IS.test(phrase) ||
    NOT_DONE.test(phrase) ||
    phrase.split(/\s+/).length > 5
  )
    return null
  const { at, rest } = extractTargetAt(phrase)
  const query = cleanTitle(rest)
  return query ? { kind: 'complete', query, ...(at ? { at } : {}) } : null
}

/** a day said on its own: "tomorrow", "on friday", "next monday" */
const DAY_SAID = String.raw`(?:on\s+)?(?:today|tomorrow|(?:next\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)day)`
/** "fitness at 6pm", "team sync tomorrow at 10", "I have a dentist
    appointment on friday at 10am", "personal time after dinner": a block said
    by its name and when, with no verb. The name is one to three words that
    read as one, outside a rule's words, and nothing follows the time but a
    day ("call the bank at 5 about the loan" stays the inbox's). "I have"
    leads a name with its article only ("I have to call mom at 5", "I have
    time at 3" read as before) */
const I_HAVE_A = /^\s*i\s+have\s+an?\s+/i
const VERBLESS = new RegExp(
  String.raw`^(i\s+have\s+an?\s+)?(.+?)(?:\s+${DAY_SAID})?\s+(?:at\s+\d{1,2}(?::\d\d)?\s*(?:am|pm)?|after\s+dinner|tonight|this\s+evening)(?:\s+${DAY_SAID})?$`,
  'i'
)
/* task 93: a move said the day-one way, to a day or a clock time, reads as
   "move X to Y": "push paperwork to tomorrow", "reschedule the dentist to next
   monday", "change it to 3pm", "make it 4pm", "no, I meant tomorrow", "I'll do
   fitness tomorrow instead". A clock needs its am or pm: after "make" or
   "change", "to 1:30" is a length (lineReads.ts reword) */
const TO_SAID = String.raw`(${DAY_SAID}|(?:at\s+)?\d{1,2}(?::\d\d)?\s*[ap]m)`
const MOVE_SAID = new RegExp(
  String.raw`^(?:${OOPS})?(?:(?:push|reschedule|change)\s+(.+?)\s+to|make\s+(it|that|this)|i\s+meant|i['’]?ll\s+do\s+(.+?))\s+${TO_SAID}(?:\s+instead)?$`
)
function asMove(lower: string): string {
  const m = lower.match(MOVE_SAID)
  return m && (m[3] == null || /instead$/.test(lower))
    ? `move ${m[1] ?? m[2] ?? m[3] ?? 'it'} to ${m[4]}`
    : lower
}
/** a name that says where the owner is ("home at 6", "busy tonight") */
const STATUS_WORD = /^(?:home|out|in|busy|free|off|away|back|late|around|here|online|offline)$/i
/** a name that ends in its own verb or a contracted "is" ("work starts at 9",
    "the gym opens at 6", "dinner's at 7"): a time a thing keeps, said as news */
const SAYS_WHEN = /['’]s$|\b(?:starts|ends|begins|opens|closes|leaves|arrives|lands|finishes)$/i
/** a line the whole-line chat check takes by a whole word ("thanks, …",
    "good morning, …", "is …"), or by a greeting said longer, then a pause
    ("hiya, …", "heyy, …"): a name that starts with a chat word's letters
    ("yoga", "hike", "cooldown") is a name. The line's own check keeps its
    reach ("goodnight", "hiya") */
function chatLed(line: string): boolean {
  const m = CHAT_LINE.exec(line)
  if (!m) return false
  const rest = line.slice(m[0].length)
  return /\s$/.test(m[0]) || !/^[a-z]/i.test(rest) || /^[a-z]*[,.!]/i.test(rest)
}
function verblessBlock(clause: string, line: string): boolean {
  /* a line that is chat is chat, whichever clause says a time ("thanks, see
     you at 5", "ok, lunch at 12:30") */
  if (/\?\s*$/.test(line) || chatLed(line.trim())) return false
  const m = clause
    .trim()
    .replace(/[.!]+$/, '')
    .match(VERBLESS)
  const name = m?.[2]
  /* a rule's words ("paperwork every day at 9") are the rule readers' */
  return (
    name != null &&
    name.split(/\s+/).length <= 3 &&
    /* numbers inside the words ("read chapters 2-3 tonight") are the inbox's */
    !/\d/.test(name) &&
    !chatWords(name) &&
    /* after "I have a", the name is a thing ("I have a call at 3") */
    (m?.[1] != null || !TODO_VERB.test(name)) &&
    !SAYS_IS.test(name) &&
    !SAYS_WHEN.test(name) &&
    !STATUS_WORD.test(name) &&
    !RULE_WORDS.test(name)
  )
}

export function parseCommand(text: string, now: Date): ScheduleIntent {
  const pluralReopen = trimCourtesy(text).toLowerCase()
  const pluralDay = reopenDayPin(pluralReopen, now)
  const pluralHead =
    pluralDay == null
      ? pluralReopen
      : stripRemoveDayPhrases(pluralReopen)
          .replace(/\b(?:today|yesterday|tomorrow)\b/g, ' ')
          .trim()
  if (pluralHead === 'reopen all of them' || pluralHead === 'reopen all them')
    return {
      kind: 'uncomplete',
      query: '@done-all',
      ...(pluralDay != null ? { fromDayOffset: pluralDay } : {}),
    }
  if (pluralHead === 'reopen both')
    return {
      kind: 'uncomplete',
      query: '@done-both',
      ...(pluralDay != null ? { fromDayOffset: pluralDay } : {}),
    }
  /* "2.30pm" is 2:30pm; "7:30 a.m." is 7:30am */
  const said = text
    /* "7:30p.m." and "7p.m." too: a digit gives no word boundary (aab12ed) */
    .replace(/(\d)\s*([ap])\.m\.?(?=[\s,;!?]|$)/gi, '$1$2m')
    .replace(/\b([ap])\.m\.?(?=[\s,;!?]|$)/gi, '$1m')
    .replace(/\b(\d{1,2})\.(\d\d)(\s*[ap]m)\b/gi, '$1:$2$3')
    /* "at 2.30" too: after "at", a dot is the minute mark (review of #292) */
    .replace(/\bat\s+(\d{1,2})\.([0-5]\d)\b(?!\.\d)/gi, 'at $1:$2')
  /* "may I block …", "could you schedule …?" read as the ask itself when what
     is left places a block with a real title and a time; anything else reads
     as it would with the lead-in in place */
  const lead = said.match(LEAD_IN)
  if (!lead?.[0].trim()) return parseSaid(said, now)
  const rest = said.slice(lead[0].length).replace(/\s*\?+\s*$/, '')
  const asked = stripTails(rest)
  if (CHOICE.test(asked) || secondClause(asked, now)) return parseSaid(said, now)
  const ask = parseSaid(rest, now)
  const real = (title: string) => {
    const t = title.replace(/[^\w\s]/g, '').trim()
    return !FILLER.test(t) && !PARTICLE.test(t)
  }
  if (
    ask.kind === 'plan' &&
    ask.places?.length &&
    ask.places.every((p) => p.startMin != null && real(p.title))
  )
    return ask
  /* the lead-in never becomes a title ("may I block" was one, 10e): then the
     ask reads as its verb form does ("block 14:00 to 15:00" is a capture) */
  const plain = parseSaid(said, now)
  return plain.kind === 'plan' &&
    plain.places?.some((p) =>
      /^(?:may|can|could|would|will|please|pls|i|let|hey|ok|okay)\b/i.test(p.title)
    )
    ? ask
    : plain
}

function parseSaid(text: string, now: Date): ScheduleIntent {
  /* #343: lift any recurring-edit scope word off the top so it can't pollute the
     grammar below, then attach it to an edit/remove result — the ONLY kinds a
     scope reaches (a scope word on anything else is ignored, harmlessly). */
  const { scope, text: scoped } = extractSeriesScope(text)
  const cmd = parseCommandInner(scoped, now)
  return scope &&
    (cmd.kind === 'edit' ||
      /* task 161: a move on a series takes the scope its words gave */
      cmd.kind === 'move' ||
      cmd.kind === 'remove' ||
      cmd.kind === 'resize' ||
      cmd.kind === 'split' ||
      cmd.kind === 'swap' ||
      /* #75 slice 3: a sweep takes the same answer, so the scope chips can
         re-issue a batch ask ("push all work after 5pm back 30 min just this one") */
      cmd.kind === 'batch')
    ? { ...cmd, seriesScope: scope }
    : cmd
}

/** Task 298: taking a block's mew off ("remove the mew from X", "take the
    mew off of X"), X in group 1. The reopen line reads it, and the remove
    line leaves exactly these words to it: one pattern, so the two keep the
    same verbs (review m2) */
const MEW_OFF = /^(?:remove|delete|drop|take)\s+(?:the\s+)?mews?\s+(?:from|off(?:\s+of)?)\s+(.+)$/

function parseCommandInner(text: string, now: Date): ScheduleIntent {
  const trimmed = text.trim()
  if (!trimmed) return { kind: 'chat', reply: '' }
  const lower = trimmed.toLowerCase()

  /* "undo that" (#118): the same undo the keyed model calls, never a thought
     for the inbox. Whole-message phrases only, so "put it back at 3" stays a
     move and "undo the laundry" stays whatever it was. */
  if (UNDO_ASK.test(lower)) return { kind: 'undo' }

  /* task 94, B1-B3: day-one asks that read or converse, with no capture.
     These ride ahead of every rule or placement reader on purpose. */
  if (/^(?:what(?:'s|’s| is) next|what now)[?.!]*$/.test(lower))
    return { kind: 'list', list: { day: 0, next: true } }
  if (/^am i free\s+at\s+/.test(lower)) {
    const at = parseTime(lower)
    const day = parseDayOffset(lower, now)
    if (at != null) {
      /* the floor's bare due-hour rule: 1–7 read as afternoon */
      const bare = lower.match(/\bat\s+(\d{1,2})(?::\d{2})?\s*(?:am|pm)?\b/)
      const afternoon =
        bare && !/(?:am|pm)\b/.test(bare[0]) && Number(bare[1]) >= 1 && Number(bare[1]) <= 7
      return {
        kind: 'list',
        list: { day: day?.offset ?? 0, at: at + (afternoon ? 12 * 60 : 0) },
      }
    }
  }
  if (UNDO_MENU_ASK.test(lower)) {
    if (/^(?:help|what can you do)[?.!]*$/.test(lower)) return { kind: 'chat', help: true }
    if (lower.startsWith('wrong day')) return { kind: 'chat', correction: 'day' }
    return { kind: 'chat', correction: 'wrong' }
  }
  if (/^show me how to keep a rule[?.!]*$/.test(lower)) return { kind: 'chat', helpRule: true }
  if (/^pick a day[?.!]*$/.test(lower)) return { kind: 'chat', pickDay: true }

  /* task 94, B6-B9: the other day-one acts and readouts */
  if (/^clear (?:my|this) afternoon(?: blocks)?[?.!]*$/.test(lower))
    return { kind: 'clear', scope: 'afternoon' }
  if (/^clear my morning[?.!]*$/.test(lower)) return { kind: 'clear', scope: 'morning' }
  if (/^clear my day[?.!]*$/.test(lower)) return { kind: 'clear', scope: 'today' }
  const swap = trimmed.match(/^swap\s+(.+?)\s+and\s+(.+?)[?.!]*$/i)
  if (swap) {
    const first = extractTargetAt(swap[1])
    const second = extractTargetAt(swap[2])
    const firstName = cleanTitle(stripTimeWords(first.rest))
    const secondName = cleanTitle(stripTimeWords(second.rest))
    if (firstName && secondName)
      return {
        kind: 'swap',
        swap: {
          first: firstName,
          second: secondName,
          ...(first.at ? { firstAt: first.at } : {}),
          ...(second.at ? { secondAt: second.at } : {}),
        },
        orCapture: text,
      }
  }
  if (/^(?:what did i get done today|how am i doing today)[?.!]*$/.test(lower))
    return { kind: 'list', list: { day: 0, progress: true } }
  if (/^stop suggesting that[?.!]*$/.test(lower)) return { kind: 'silence' }

  /* task 86: "make it a to-do: <words>", the one tap on a note or an order
     said bare: the words go to the inbox, and the record their line wrote
     goes. The words are read as that line was, by this same grammar, so the
     record named is exactly the one it wrote (round 2, n1); words that read
     as no such rule go to the inbox alone */
  const todoM = trimmed.match(/^make\s+(?:it|that|this)\s+a\s+to-?do:\s*(.+)$/i)
  if (todoM) {
    const line = parseCommand(todoM[1], now)
    const kept =
      line.kind === 'remember' &&
      line.pref &&
      !line.more?.length &&
      (line.note || (line.plain && line.pref.kind === 'ordering'))
        ? line.pref
        : null
    return {
      kind: 'capture',
      title: cleanTitle(kept?.stated ?? todoM[1]),
      ...(kept ? { letGo: kept } : {}),
    }
  }

  const plannerAsk = parsePlannerAsk(trimmed, now)
  if (plannerAsk) return plannerAsk

  /* "remember that gym is always at 7am" — a rule for the standing rulebook.
     "remember to <do the thing>" is a TODO in disguise — capture intent, not
     a rule; one-off noise in the rulebook is a failure. */
  const lead = captureLeadIn(trimmed)
  if (lead) return { kind: 'capture', title: cleanTitle(lead) }
  const remM = trimmed.match(/^remember\s+(?:that\s+)?(.+)$/i)
  if (remM) {
    /* task 86: "remember that I stop work at 16:45" is the work stop too */
    const plain = plainRule(remM[1], true)
    if (plain) return { kind: 'remember', ...plain, plain: true }
    return { kind: 'remember', pref: parsePref(remM[1]) }
  }

  /* "show insights" — a read-only ask: surface what the local memory already
     computed (#287). The adapter renders the reply from the shared presenter;
     the grammar only names the intent. Without this hook the bare word would
     fall through to capture and become a task called "insights". */
  if (/^(?:show\s+(?:me\s+)?(?:my\s+|the\s+)?)?insights[?.!\s]*$/.test(lower)) {
    return { kind: 'insights' }
  }

  /* "give my hour-plus work blocks room" (#322, worded by #90) — the "give them
     room?" chip's ask. The pre-#90 "give my deep-work blocks room" still reads the
     same, so a chip already in the chat history keeps working. The chip's ask,
     resizing the just-placed blocks of one kind up to how it really runs. A
     dedicated intent so both floors (keyless here, keyed via the give_room tool)
     answer the offer identically. Placed ahead of the grammar so it never falls
     through to capture as a task called "give my blocks". */
  const roomM = lower.match(/^give my (deep-work|hour-plus work|admin|health) blocks room[?.!\s]*$/)
  if (roomM) {
    const focusClass = roomM[1] === 'admin' ? 'admin' : roomM[1] === 'health' ? 'health' : 'deep'
    return { kind: 'giveRoom', focusClass }
  }

  /* "show me today" / "what's on this week" / "list my blocks" / "what do I
     have at 3?" — a read-only ask for the itemized calendar (#333): MEW's eyes.
     The same readout the list_blocks tool returns, rendered as a clean chat
     list. Placed ahead of the grammar so these never fall through to capture (a
     task called "what's on") or the clear broom; the day word picks the scope,
     defaulting to today. */
  if (
    /^(?:show|list|what(?:'s| is| do i have| have i got| do i have on)|whats)\b/.test(lower) &&
    /\b(on|today|tomorrow|this week|week|day|blocks?|schedule|calendar|agenda|plan(?:ned)?|have|going on|got)\b/.test(
      lower
    )
  ) {
    const day: number | 'week' = /\bweek\b/.test(lower)
      ? 'week'
      : /\btomorrow\b/.test(lower)
        ? 1
        : 0
    return { kind: 'list', list: { day } }
  }

  /* clear / start over: "cleanup my calendar so I can restart and plan" */
  if (
    /\b(clear|clean\s*up|cleanup|wipe|reset|start (over|fresh|again)|restart)\b/.test(lower) &&
    /\b(calendar|schedule|week|day|today|tomorrow|plan|everything|blocks?|all)\b/.test(lower)
  ) {
    const scope = /\btoday\b/.test(lower)
      ? ('today' as const)
      : /\btomorrow\b/.test(lower)
        ? ('tomorrow' as const)
        : /\b(this )?week\b/.test(lower)
          ? ('week' as const)
          : ('upcoming' as const)
    return { kind: 'clear', scope }
  }

  /* batch (#75) rides ahead of the single-block moves: "push everything after
     3pm back an hour" is a wide change, never a block called "everything" */
  const batchAsk = parseBatch(trimmed, now)
  if (batchAsk) return batchAsk

  /* relative move (#320): "move it 30 min earlier", "push it back an hour",
     "the deck 30 min later". A direction word + amount is the signal; gate off
     placement verbs so "block gym an hour later" stays a plan, not a move. */
  if (!/^(?:block|schedule|add|hold|plan|keep|free)\b/.test(lower)) {
    const shift = parseTimeShift(trimmed)
    if (shift != null) {
      const target = (
        trimmed.slice(0, shift.index) + ` ${trimmed.slice(shift.index + shift.text.length)}`
      )
        .replace(/^(?:move|push|shift|bring|pull|nudge)\s+/i, '')
        .replace(/\bby\s+/gi, ' ')
        .replace(
          /\b(half an hour|an hour|earlier|sooner|later|backwards?|back|forward|out|delayed?|up|minutes?|mins?|hours?)\b/gi,
          ' '
        )
        .replace(/\s+/g, ' ')
        .trim()
      const q = referentQuery(target) ?? (target ? cleanTitle(target) : REFERENT)
      return { kind: 'move', query: q, relStartMin: shift.minutes }
    }
    /* #335: a relative nudge WITHOUT an amount ("push it later", "to the next
       free slot", "to the next day") — the amount-carrying cases returned above. */
    const rel = parseRelmove(trimmed, now)
    if (rel) return rel
  }

  /* relative/absolute duration on a referent (#320): "make it 45", "make that
     90 min", "make it longer", "give it another 30". Named targets fall
     through to the durEdit grammar below (returns null here). */
  const refEdit = parseReferentEdit(trimmed)
  if (refEdit) return refEdit

  /* #335: a NAMED-target resize — "make the deck 30 min longer", "shorten the
     review by 15", "resize standup to 45". Runs after the referent edit (which
     owns "it/that") and before durEdit (which owns the plain "make X N min"
     absolute edit), so both of those stay byte-unchanged. */
  const resize = parseResize(trimmed)
  if (resize) return resize

  /* "start it at 2 [instead]" — an absolute retime of the referent (same day) */
  const startAt = lower.match(/^(?:start|begin)\s+(.+?)\s+(?:at|from)\s+(.+?)(?:\s+instead)?$/)
  if (startAt) {
    const q = referentQuery(startAt[1])
    const tm = startAt[2].trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/)
    if (q && tm) {
      let h = Number(tm[1])
      const min = tm[2] ? Number(tm[2]) : 0
      const ap = tm[3]?.toLowerCase()
      if (ap === 'pm' && h < 12) h += 12
      if (ap === 'am' && h === 12) h = 0
      if (!ap && h >= 1 && h <= 7) h += 12 // "at 2" reads pm in a 1pm world
      return { kind: 'move', query: q, toStartMin: h * 60 + min }
    }
  }

  /* rename: "rename the release to v1.2" · "rename the 19:45 release to X" (#334).
     A name+time handle ("at 19:45") pins which of several; the executor targets
     by title AND time. Keyless rename is new — the ambiguity chip reply uses it. */
  const renameM = lower.match(/^(?:rename|retitle)\s+(.+?)\s+to\s+(.+)$/)
  if (renameM) {
    const refQ = referentQuery(renameM[1])
    const { at, rest } = extractTargetAt(renameM[1])
    const title = cleanTitle(renameM[2].replace(/^["']|["']$/g, ''))
    if (title)
      return {
        kind: 'edit',
        query: refQ ?? cleanTitle(rest),
        edit: { title },
        ...(!refQ && at ? { at } : {}),
      }
  }

  /* edits: "make the release 45 mins" · "wake should be 6-6:30" · "shorten X to 30m" —
     a leading name+time ("make the release at 19:45 45 min") pins the target (#334) */
  const durEdit = lower.match(
    /^(?:make|set|change|shorten|extend|resize|update)\s+(.+?)\s+(?:to\s+)?(\d+(?:\.\d+)?)\s*(m|min|mins|minutes|h|hr|hours?)\b/
  )
  if (durEdit) {
    const n = Number(durEdit[2])
    const dur = /^h/.test(durEdit[3]) ? Math.round(n * 60) : Math.round(n)
    const refQ = referentQuery(durEdit[1])
    const { at, rest } = extractTargetAt(durEdit[1])
    return {
      kind: 'edit',
      query: refQ ?? cleanTitle(stripTimeWords(rest)),
      edit: { durationMin: dur },
      ...(!refQ && at ? { at } : {}),
    }
  }
  const rangeEdit = lower.match(
    /^(.+?)\s+(?:should be|is now|goes|runs)\s+(\d{1,2})(?::(\d{2}))?\s*(?:-|–|to)\s*(\d{1,2})(?::(\d{2}))?\b/
  )
  if (rangeEdit) {
    const s1 = Number(rangeEdit[2]) * 60 + (rangeEdit[3] ? Number(rangeEdit[3]) : 0)
    let e1 = Number(rangeEdit[4]) * 60 + (rangeEdit[5] ? Number(rangeEdit[5]) : 0)
    if (e1 <= s1) e1 += 12 * 60 // "10-1:30" style pm wrap
    const refQ = referentQuery(rangeEdit[1])
    const { at, rest } = extractTargetAt(rangeEdit[1])
    return {
      kind: 'edit',
      query: refQ ?? cleanTitle(rest),
      edit: { startMin: s1, endMin: e1 },
      ...(!refQ && at ? { at } : {}),
    }
  }

  /* targeted removal: "drop the prod release" · "remove both doc reviews" ·
     "remove the sleep block 22:30-5" (a start time pins which of several) */
  const dropM = lower.match(/^(?:drop|remove|delete|cancel|scrap|skip)\s+(.+)$/)
  /* task 298: "remove the mew from X" takes X's completion off, below */
  if (dropM && !/\bfree\b/.test(dropM[1]) && !MEW_OFF.test(lower)) {
    /* "drop it" / "delete that one" / "remove the one after lunch" — a referent
       removal carries no time/all pins; hand the sentinel straight through */
    const refQ = referentQuery(dropM[1])
    if (refQ) return { kind: 'remove', query: refQ }
    const all = /\b(?:both|all|every|each)\b/i.test(dropM[1]) && !namesUnpinnedDay(dropM[1])
    /* a start time pins which of several same-named blocks. Read it with the
       same keyless clock grammar used elsewhere ("at 9", "at 9:30", "9am") and
       a bare "22:30", then hand resolveRemoval a canonical HH:MM string so its
       own parser (prefs.parseTimeValue) is the single authority on the value. */
    const bare = dropM[1].match(/\b(\d{1,2}):(\d{2})\b/)
    const atMin = parseTime(dropM[1]) ?? (bare ? Number(bare[1]) * 60 + Number(bare[2]) : null)
    const at =
      atMin != null ? `${Math.floor(atMin / 60)}:${String(atMin % 60).padStart(2, '0')}` : undefined
    const q = cleanTitle(
      stripTimeWords(stripRemoveDayPhrases(dropM[1]))
        .replace(/\b\d{1,2}:\d{2}\b(?:\s*(?:-|–|to)\s*\d{1,2}(?::\d{2})?)?/g, ' ') // bare clock / range
        .replace(/^(?:both|all|every|each|the|my)\s+/i, '')
        .replace(/\s+(?:blocks?|events?|tasks?)\s*$/i, '')
    )
    /* #62: a day phrase pins which day ("remove the lunch on thursday at 12:00") —
       the time alone can hit the same title on several days */
    const dayOffset = removeDayPin(dropM[1], now)
    if (q)
      return {
        kind: 'remove',
        query: q,
        ...(at || all || dayOffset != null
          ? {
              remove: {
                ...(at ? { at } : {}),
                ...(all ? { all: true } : {}),
                ...(dayOffset != null ? { dayOffset } : {}),
              },
            }
          : {}),
      }
  }

  /* task 88: a completion taken back ("not done with the deck", "the deck is
     not done", "reopen the deck", "undo done on the deck", "mark the deck as
     not done"): the named done block opens again, with a receipt and "undo
     that". A name+time handle pins which, as for done (#334). Task 298:
     "uncheck the deck", "untick the deck", and taking its mew off ("remove
     the mew from the deck", "take the mew off of the deck": MEW_OFF) too */
  const undoneM =
    lower.match(
      /^(?:not\s+done\s+with|undo\s+(?:the\s+)?done\s+(?:on|for|with)|re-?open|un-?complete|unmark|un-?check|un-?tick)\s+(.+)$/
    ) ??
    lower.match(MEW_OFF) ??
    lower.match(/^(.+?)\s+(?:is|was)(?:\s+not|n't)\s+done(?:\s+yet)?$/) ??
    lower.match(/^mark\s+(.+?)\s+(?:as\s+)?(?:not\s+done|undone|open)$/)
  if (undoneM) {
    /* finding B: a day of this week pins which done block opens again. The
       pointer is read after each thing that comes off the line, the day
       (review r1 Y1) and then the time (push 4): "reopen it on monday at 9"
       is the block "it" points to, which knows its own day and time. Them,
       these and those point to more than one, so they ask which. Only it,
       that and this point (push 5): "the one at 9", "the block on monday"
       and "the 9am one" are descriptions, a DONE_PICK by their day and time */
    const day = reopenDayPin(undoneM[1], now)
    const named =
      day == null
        ? undoneM[1]
        : stripRemoveDayPhrases(undoneM[1]).replace(/\b(?:today|yesterday|tomorrow)\b/g, ' ')
    const { at, rest } = extractTargetAt(named)
    const whole = referentQuery(trimCourtesy(named))
    const atRef = whole?.match(/^@at:(\d+)$/)
    const head = rest
      .trim()
      .replace(/^please\s+/i, '')
      .replace(/[?.!]+$/, '')
      .trim()
    if (atRef || ((at || day != null) && DESCRIPTIVE_HEAD.test(head))) {
      const min = atRef ? Number(atRef[1]) : null
      const pinAt =
        min != null ? `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}` : at
      return {
        kind: 'uncomplete',
        query: DONE_PICK,
        ...(pinAt ? { at: pinAt } : {}),
        ...(day != null ? { fromDayOffset: day } : {}),
      }
    }
    const refQ = whole ?? referentQuery(rest) ?? pluralQuery(rest)
    const query = refQ ?? cleanTitle(rest)
    if (query)
      return {
        kind: 'uncomplete',
        query,
        ...(!refQ && at ? { at } : {}),
        ...(!refQ && day != null ? { fromDayOffset: day } : {}),
      }
  }

  /* completions: "done with the deck", "finished the walk", "done with it",
     "done with the release at 19:45" (a name+time handle pins which, #334) */
  const doneM = lower.match(/^(?:done(?:\s+with)?|finished?|completed?)\s+(.+)$/)
  if (doneM) {
    const refQ = referentQuery(doneM[1])
    const { at, rest } = extractTargetAt(doneM[1])
    return {
      kind: 'complete',
      query: refQ ?? cleanTitle(rest),
      ...(!refQ && at ? { at } : {}),
    }
  }
  /* task 93: "done", "I finished paperwork", "paperwork is done" */
  const plainDone = plainCompletion(trimmed)
  if (plainDone) return plainDone

  /* split (#73): "split the deck around the 1pm call" · "split the deck around
     13:00-13:45" · "split the 12:00 deck around 1-1:45pm on friday". */
  const splitAsk = parseSplit(trimmed, now)
  if (splitAsk) return splitAsk
  /* merge (#74): "merge my two deck blocks" · "join the writing blocks tomorrow" ·
     "combine both gym blocks on thursday" · "merge the deck at 9:00 with the next
     one". "merge" always means this; "join"/"combine" only with a merge word
     (blocks / together / into one), so "join the standup at 9" and "join both
     calls" stay chat. A time pins the run's first block, a day word its day. */
  const mergeM =
    lower.match(/^merge\s+(.+)$/) ??
    (/^(?:join|combine)\s+/.test(lower) && /\b(?:blocks|together|into\s+one)\b/.test(lower)
      ? lower.match(/^(?:join|combine)\s+(.+)$/)
      : null)
  if (mergeM) {
    const day = parseDayOffset(mergeM[1], now)
    const { at, rest } = extractTargetAt(mergeM[1])
    const query = cleanTitle(
      stripTimeWords(rest)
        .replace(/\b(?:with|and)\s+(?:the\s+)?(?:next|other)\s+one\b/g, ' ')
        .replace(/\bblocks?\s+of\b/g, ' ') // "two blocks of deck", never the "of" inside a title
        .replace(/\b(?:together|into\s+one|blocks?|my|the|both|two|all|these|those|on)\b/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    )
    if (query)
      return {
        kind: 'merge',
        query,
        ...(at ? { at } : {}),
        merge: day ? { dayOffset: day.offset } : {},
      }
  }

  /* duplicate / copy (#335): "duplicate the deck to friday [at 9]" · "copy the
     standup to tomorrow" · "clone the release at 19:45 to monday". The original
     stays put; a fresh twin lands at the destination (or the source's clock /
     next free slot when no time is given). The source-time handle ("at 19:45")
     pins which of several, distinct from the destination after "to". */
  const dupM = lower.match(/^(?:duplicate|copy|clone)\s+(.+?)(?:\s+to\s+(.+))?$/)
  if (dupM) {
    const refQ = referentQuery(dupM[1])
    const { at, rest } = extractTargetAt(dupM[1])
    const query = refQ ?? cleanTitle(stripTimeWords(rest))
    if (query) {
      const dest = dupM[2] ?? ''
      const day = dest ? parseDayOffset(dest, now) : null
      const time = dest ? (parseDestTime(dest) ?? parsePart(dest)?.start ?? undefined) : undefined
      return {
        kind: 'duplicate',
        query,
        ...(!refQ && at ? { at } : {}),
        duplicate: {
          ...(day ? { toDayOffset: day.offset } : {}),
          ...(time != null ? { toStartMin: time } : {}),
        },
      }
    }
  }

  /* move: "move the deck to thursday [at 9]" · "move the one after lunch to 4pm" ·
     "move the release at 19:45 to friday" — the target time pins which (#334),
     distinct from the destination time after "to". A bare 1–7 reads afternoon,
     as the file's due-time and positional-target rules already read it. */
  const moveM = asMove(lower)
    /* task 174: "to fridays" is the weekday a series moves to */
    .replace(/(\sto\s+(?:mon|tues|wednes|thurs|fri|satur|sun)day)s\b/, '$1')
    .match(/^move\s+(.+?)\s+to\s+(.+)$/)
  if (moveM) {
    const day = parseDayOffset(moveM[2], now)
    const withoutDay = day
      ? moveM[2]
          .replace(new RegExp(`\\b(?:(?:on|next|this)\\s+)?${day.matched}\\b`, 'i'), ' ')
          .trim()
      : moveM[2]
    const bareHour = withoutDay.match(/^(?:at\s+)?([1-9]|1\d|2[0-3])$/)
    const hour = bareHour ? Number(bareHour[1]) : 0
    const bareHourMin = bareHour ? hour * 60 + (hour <= 7 ? 12 * 60 : 0) : undefined
    const time = bareHourMin ?? parseDestTime(moveM[2]) ?? parsePart(moveM[2])?.start ?? undefined
    const refQ =
      referentQuery(moveM[1]) ??
      referentQuery(moveM[1].replace(/\b(?:back|up|forward)\s*$/i, '').trim())
    /* #160: the TARGET half reads its day with the SAME reader remove has used
       since #72 — removeDayPin to pin it, stripRemoveDayPhrases to lift it out
       of the title — rather than a second reader that could drift from it. So
       "move the gym on wednesday to 15:00" names Wednesday's gym, exactly as
       "remove the gym on wednesday" already did. The phrases both verbs read are
       the same set, which also means both EXCLUDE a weekday at the front of a
       title ("the friday demo"): that stays the title's, by #72's decision. */
    const fromDay = refQ ? null : removeDayPin(moveM[1], now)
    const targetText = refQ ? moveM[1] : stripRemoveDayPhrases(moveM[1])
    const { at, rest } = extractTargetAt(targetText)
    return {
      kind: 'move',
      query: refQ ?? cleanTitle(rest),
      toDayKey: day ? String(day.offset) : undefined, // offset; store resolves to key
      toStartMin: time,
      ...(bareHour ? { bareHour: true, ...(hour <= 7 ? { morningStartMin: hour * 60 } : {}) } : {}),
      ...(fromDay != null ? { fromDayOffset: fromDay } : {}),
      ...(!refQ && at ? { at } : {}),
    }
  }

  /* "put paperwork at 22:00 [today|tomorrow]": a move when a block answers to
     the name, and the inbox capture it always was when none does (the
     executor checks). The priority grammar reads ranks, never a clock time,
     so the two stay apart. */
  const putM = lower.match(
    /^put\s+(.+?)\s+at\s+(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)(?:\s+(today|tomorrow))?$/
  )
  if (putM && !referentQuery(putM[1])) {
    const time = parseDestTime(`at ${putM[2]}`)
    const title = cleanTitle(putM[1])
    if (time != null && title)
      return {
        kind: 'move',
        query: title,
        toStartMin: time,
        ...(putM[3] ? { toDayKey: putM[3] === 'tomorrow' ? '1' : '0' } : {}),
        orCapture: trimmed,
      }
  }

  const places: NonNullable<ScheduleIntent['places']> = []
  const frees: {
    dayOffset: number
    startMin: number
    endMin: number
    label: string
    part: TimeWindow
  }[] = []
  /* task 73: what a line says past its blocks, and the ask of the block before */
  const left: NonNullable<ScheduleIntent['left']> = []
  let ask = ''
  /* the day the block before was placed on, in words the parser reads back
     ("tomorrow", "friday", "jun 19"), so its ask lands there too */
  let askOn = ''
  /* a clause after a block that places nothing is named in the receipt;
     a time, a day or a length alone ("block focus 9-11, 1-3")
     is one tap away as the same ask, on the block's day unless it names its
     own */
  const leave = (clause: string) => {
    if (!places.length) return
    const sp = specOf(clause, now)
    const said = clause.trim()
    left.push({
      said,
      ...(!sp.words && (sp.day != null || sp.clock != null || sp.part != null || sp.len != null)
        ? { again: `${ask}${sp.day == null ? askOn : ''} ${said}` }
        : {}),
    })
  }

  for (const clause of clauses(trimmed, now)) {
    const cl = clause.toLowerCase()

    /* "keep friday afternoon free" / "keep friday free" */
    const freeM = cl.match(/^(?:keep|hold)\s+(.+?)\s+free$|^free\s+up\s+(.+)$/)
    if (freeM) {
      const span = freeM[1] ?? freeM[2]
      const day = parseDayOffset(span, now)
      /* "keep friday free" is its afternoon; "free up" names its part
         ("free up tomorrow morning"), and "free up 2 hours tomorrow" reads
         as before (task 93, review round 1) */
      const part =
        parsePart(span) ?? (freeM[1] != null ? { ...PARTS.afternoon, matched: 'afternoon' } : null)
      if (day && part) {
        frees.push({
          dayOffset: day.offset,
          startMin: part.start,
          endMin: part.end,
          label: clause,
          part: part.matched as TimeWindow,
        })
        continue
      }
    }

    /* "block thursday morning for the deck" · "block 2h for X [tomorrow] [at 9]" · "schedule X thursday at 9"
       — and verb-less asks whose cues make the intent unmistakable:
       "swap iphone 3h in the background due 1pm" (duration + background/due) */
    const schedulingClause = maskQuoted(clause)
    const schedulingCl = schedulingClause.toLowerCase()
    const st = readStated(clause, now)
    const schedulingSt = schedulingClause === clause ? st : readStated(schedulingClause, now)
    const verbM = st.rest
      .trim()
      .match(/^(block|schedule|add|hold|plan|repeat|fit\s+in)(?:\s+(.+))?$/i)
    const verb = verbM?.[1].toLowerCase()
    /* round 3: "repeat" is the series chip's verb, so a line that names no
       series ("repeat that") reads as it did before the verb */
    const blockM = verb === 'repeat' && !everyRepeat(verbM?.[2] ?? '', now)?.rrule ? null : verbM
    /* a stated range, or a time with its length ("1h at 2pm paperwork"), is
       a block too, said without the verb */
    const cueM =
      !blockM &&
      (((schedulingSt.start != null || schedulingSt.flip != null) && schedulingSt.verbless) ||
        ((schedulingSt.dur ?? parseDuration(schedulingCl)) != null &&
          (parseTime(schedulingCl) != null ||
            BG_CUE.test(schedulingCl) ||
            DUE_CUE.test(schedulingCl))) ||
        /* task 93: "fitness at 6pm", "personal time after dinner" */
        verblessBlock(clause, trimmed))
    if (blockM || cueM) {
      let rest = blockM ? (blockM[2] ?? '') : st.rest
      /* "I have a dentist appointment on friday at 10am" (task 93) */
      if (!blockM) rest = rest.replace(I_HAVE_A, '')
      let quotedTitle: string | null = null
      const quotedM = rest.match(QUOTED)
      const quoteAt = quotedM?.index ?? 0
      let outsideQuote = quotedM
        ? `${rest.slice(0, quoteAt)} ${rest.slice(quoteAt + quotedM[0].length)}`
        : rest
      const every = everyRepeat(maskQuoted(rest), now)
      if (every) {
        const cutRepeat = (text: string, word: RegExp) => {
          const match = maskQuoted(text).match(word)
          if (match?.index == null) return text
          return `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`
        }
        for (const w of every.words) {
          rest = cutRepeat(rest, w)
          outsideQuote = cutRepeat(outsideQuote, w)
        }
      }
      if (quotedM) {
        const cleanOutside = (text: string) =>
          cleanTitle(
            stripTails(stripTimeWords(stripAttentionWords(unEvening(text)), true)).replace(
              /^\s*for(?:\s+|$)/i,
              ''
            )
          )
        const outsideFor = outsideQuote.match(/^(.*?)\s+for(?:\s+|$)([\s\S]*)$/)
        const outsideTitle =
          outsideFor && schedulingOnly(outsideFor[1])
            ? cleanOutside(outsideFor[2])
            : cleanOutside(outsideQuote)
        if (!outsideTitle) {
          quotedTitle = quotedM[1] ?? quotedM[2] ?? ''
          rest = outsideQuote
        }
      }
      const stripTitleOutsideQuotes = (text: string, keepOpeningPart = false) => {
        const quotes: string[] = []
        const marked = text.replace(new RegExp(QUOTED.source, 'g'), (quote) => {
          quotes.push(quote)
          return `\uE000${quotes.length - 1}\uE001`
        })
        return stripTails(
          stripTimeWords(stripAttentionWords(unEvening(marked)), keepOpeningPart)
        ).replace(/\uE000(\d+)\uE001/g, (_mark, index) => quotes[+index])
      }
      let title: string
      const forM = rest.match(/^(.*?)\s+for\s+(.+)$/)
      const eveningM = schedulingClause.match(EVENING_CUE)
      if (quotedTitle !== null) {
        title = quotedTitle
      } else if (forM && blockM && schedulingOnly(forM[1])) {
        /* only a scheduling-only prefix makes "for" lead the title: "1h for X";
           "Training plan for new hires" keeps its own "for" */
        title = stripTitleOutsideQuotes(forM[2])
        rest = forM[1]
      } else {
        /* "schedule the deck thursday morning" — title is what's left after day/part/time words;
           an opening part with more title after it is the title's ("Morning run") */
        title = stripTitleOutsideQuotes(rest, true)
      }
      const dayP = schedulingSt.offset == null ? parseDayOffset(schedulingClause, now) : null
      const dayOffset = schedulingSt.offset ?? every?.dayOffset ?? dayP?.offset
      /* a bare "at 1" to "at 7" is the afternoon, as a range reads, and a
         guess, so the other half of the day is the one tap */
      /* … and a stated morning ("at 7 tomorrow morning", "at 7 a.m.") is the
         morning; "at 4:30" is a guess as "at 4" is (review of #292) */
      const quotedMorningWord = quotedM != null && /\bmorning\b/i.test(quotedM[0])
      const quotedBareAt =
        quotedMorningWord && schedulingSt.start == null
          ? schedulingClause.match(/\bat\s+([1-7])\b(?![:.]\d|\s*[ap]\.?m\b)/i)
          : null
      const quotedMorning =
        quotedMorningWord &&
        ((schedulingSt.halfDay === true &&
          schedulingSt.start != null &&
          schedulingSt.start >= 300) ||
          (quotedBareAt != null && +quotedBareAt[1] >= 5))
      const morning = /\bmorning\b/i.test(schedulingClause) || quotedMorning
      const bareAt =
        schedulingSt.start == null && !morning
          ? schedulingClause.match(/\bat\s+([1-7])\b(?![:.]\d|\s*[ap]\.?m\b)/i)
          : null
      const halfDay = bareAt != null || (schedulingSt.halfDay === true && !morning)
      const time =
        schedulingSt.start != null
          ? schedulingSt.start + (halfDay ? 720 : 0)
          : bareAt
            ? +bareAt[1] * 60 + 720
            : parseTime(schedulingClause)
      /* an evening cue with no clock time is the evening window (#117) */
      const evening = eveningM != null && time == null
      const part = evening ? null : parsePart(schedulingClause)
      /* task 93: "add paperwork this afternoon" is paperwork inside the
         afternoon at its usual length; "block thursday morning" holds it all */
      const inPart = part != null && time == null && /^(?:add|schedule|plan|fit)/.test(verb ?? '')
      const due = parseDue(schedulingClause)
      const background = BG_CUE.test(schedulingClause)
      const dur =
        schedulingSt.dur ?? parseDuration(maskQuoted(rest)) ?? parseDuration(schedulingClause)
      /* "block 14:00 to 15:00 for paperwork": with the range read, "for" leads */
      if (quotedTitle === null) title = cleanTitle(title.replace(/^\s*for\s+/i, ''))
      if (schedulingSt.flip) {
        const [a, b] = schedulingSt.flip.map(fmtTime)
        return {
          kind: 'chat',
          reply: `"${a} to ${b}" ends before it starts. Did you mean ${b}–${a}? "block ${b} to ${a}${title ? ` for ${title}` : ''}" puts it there.`,
        }
      }
      if (!title) {
        leave(clause)
        continue
      }
      /* round 4 (B1): a pointer ("that", "it", "the
         same") names no block, so a series asks which one repeats */
      if (every?.rrule && POINTER.test(title)) {
        const when = `${every.say}${time != null ? ` at ${fmtTime(time)}` : ''}`
        return {
          kind: 'chat',
          reply: `Which block repeats ${when}? Name it, as in "repeat gym ${when}", which sets up the series at once.`,
        }
      }
      places.push({
        title,
        tag: inferTag(title),
        /* unstated stays open (#293): a day the user never named must be
           distinguishable from an explicit "today" — the plan-mode route only
           fires on truly un-pinned items. Every consumer defaults absent to 0
           (runIntent `?? 0`), so classic placement is byte-unchanged. */
        dayOffset,
        startMin: time ?? (inPart ? undefined : part?.start),
        endMin: time != null || part == null || inPart ? undefined : part.end,
        durationMin: dur ?? (part && time == null && !inPart ? part.end - part.start : undefined), // unstated stays open for duration prefs; place() still defaults 60
        protected: true,
        ...(background ? { attention: 'background' as const } : {}),
        ...(due != null ? { due } : {}),
        ...(evening
          ? { window: 'evening' as const }
          : inPart
            ? { window: part.matched as TimeWindow }
            : {}),
        ...(evening && /after\s+dinner/i.test(eveningM![0]) ? { afterDinner: true } : {}),
        ...(dayP?.aWeekOn ? { aWeekOn: true } : {}),
        ...(halfDay ? { halfDay: true } : {}),
        ...(schedulingSt.offset != null ? { dated: true } : {}),
        /* "add" always makes a new block (task 73) */
        ...(verb === 'add' ? { fresh: true } : {}),
        ...(every ? repeatOf(every, title, clause, dayOffset, time, verb, now) : {}),
      })
      /* the second span is a block of its own: "add" always makes one */
      ask = `add ${title}`
      const today = dayKey(now)
      const key = addDaysKey(today, dayOffset ?? 0)
      askOn = dayOffset == null ? '' : ` ${dayWord(key, today) ?? fmtShortDate(key).toLowerCase()}`
      /* past midnight: the rest of the range on the next day */
      if (schedulingSt.next)
        places.push({
          title,
          tag: inferTag(title),
          dayOffset: (dayOffset ?? 0) + 1,
          startMin: 0,
          durationMin: schedulingSt.next,
          protected: true,
          continues: true,
        })
      continue
    }

    /* a trailing modifier clause — "…, must finish by 3pm" / "…, in the
       background" — carries no block of its own; it shapes the one before */
    if (places.length) {
      const due = parseDue(cl)
      const bg = BG_CUE.test(cl)
      const residue = cleanTitle(stripTimeWords(stripAttentionWords(clause)))
      if ((due != null || bg) && !residue) {
        const last = places[places.length - 1]
        if (due != null) last.due = due
        if (bg) last.attention = 'background'
        continue
      }
    }
    leave(clause)
  }

  if (places.length || frees.length) {
    return {
      kind: 'plan',
      places,
      frees: frees.map((f) => ({
        dayKey: String(f.dayOffset), // offset; store resolves
        startMin: f.startMin,
        endMin: f.endMin,
        label: f.label,
        part: f.part,
      })),
      ...(left.length ? { left } : {}),
    }
  }

  /* conversation is conversation (CHAT_LINE) */
  if (CHAT_LINE.test(trimmed) || /\?$/.test(trimmed)) {
    return { kind: 'chat' }
  }

  /* known chip-label shapes are conversation with or without the chip in chat;
     the typed-line router answers spent ones. An ordinary series or move has
     already returned above by the time these fallbacks run */
  const spentLabel = trimmed.toLowerCase().replace(/[.!?]+$/, '')
  if (SPENT_CHIP_LABELS.has(spentLabel) || SPENT_SERIES_LABEL.test(spentLabel))
    return { kind: 'chat' }

  /* task 86 (g): a line that reads as a standing rule is kept as one: the
     kind it fits, or in the owner's words, never a to-do */
  if (RULE_SHAPED.test(trimmed) && !REPEAT_LEAD.test(trimmed)) {
    const pref = parsePref(trimmed)
    return pref.kind === 'fact'
      ? { kind: 'remember', pref: noteOf(trimmed), note: true }
      : { kind: 'remember', pref, plain: true }
  }

  /* task 90: the lists typed in chat ("tomorrow: paperwork 1h, fitness 40
     min", "I need to do …", a bare list with lengths) are the braindump "plan
     my day: …" takes (listRead). They are read here, after the grammar above
     and after a question or a greeting, so a line that places a block or
     asks something ("can you add gym at 6pm, 2 hours if possible", "tomorrow:
     what do I have?") reads as before */
  const dump = listRead(trimmed, now)
  if (dump) return dump

  /* bare intention → capture ("call the bank") */
  if (/^[a-z]/i.test(trimmed) && trimmed.split(' ').length <= 8) {
    return { kind: 'capture', title: cleanTitle(trimmed) }
  }

  return { kind: 'chat' }
}
