/* Task 144: what the keyless floor reads in a line before the grammar, and
   the two reads after it, from the browser check of #292 (each sentence
   typed on Wednesday 2026-12-30 at 08:30). It rides the keyless floor's
   chunk with the grammar (PERF 8, task 119). */

import { normTitle } from '../../domain/insights'
import { parseCommand as ruleParse } from '../../domain/parse'
import { inferTag } from '../../domain/parseWords'
import { addDaysKey, dayKey, dayWord, fmtShortDate, fmtTime } from '../../domain/time'
import { DEFAULT_PLANNABLE_HOURS, type Block, type ScheduleIntent } from '../../domain/types'
import { CHOICES_POSTED } from './choicesPosted'
import type { ToolExecutor, WeekContext } from './types'

/** a tool result that posted its chips: the chips ARE the reply */
const quiet = (out: string) => (out.startsWith(CHOICES_POSTED) ? '' : out)

type Place = NonNullable<ScheduleIntent['places']>[number]

/** "gym at 18:00", "focus tomorrow at 13:00", "dentist jun 19 at 11:00": a
    place as an ask that reads back to the same block */
function whenSaid(p: Place, now: Date): string {
  const today = dayKey(now)
  const key = addDaysKey(today, p.dayOffset ?? 0)
  const day =
    p.dayOffset == null ? '' : ` ${dayWord(key, today) ?? fmtShortDate(key).toLowerCase()}`
  return `${p.title}${day} at ${fmtTime(p.startMin!)}`
}

const VERB = /^\s*(?:add|block|schedule|hold|plan)\s+/i
const CLOCK = String.raw`\d{1,2}(?:[:.]\d\d)?(?:\s*[ap]\.?m\b\.?)?`

/** "add gym at 6 or 7": both times are chips and nothing is placed until the
    tap, as a lead-in's choice goes to the owner */
function timeChoice(line: string, now: Date, exec: ToolExecutor): string | null {
  const m = VERB.test(line)
    ? line.match(
        new RegExp(String.raw`^(.*?\bat\s+)(${CLOCK})\s+or\s+(?:at\s+)?(${CLOCK})(.*)$`, 'i')
      )
    : null
  const both = m ? [m[2], m[3]].map((t) => ruleParse(`${m[1]}${t}${m[4]}`, now).places?.[0]) : []
  if (!both.every((p) => p?.startMin != null) || both.length < 2) return null
  const said = both.map((p) => whenSaid(p!, now))
  return quiet(
    exec.offerChoices({
      prompt: `Which time suits ${both[0]!.title}, ${fmtTime(both[0]!.startMin!)} or ${fmtTime(both[1]!.startMin!)}? One tap places it.`,
      options: said.map((s) => ({ label: s, reply: `add ${s}` })),
    })
  )
}

const IF_FREE = /\s+if\s+(?:i'?m|i\s+am|it'?s|it\s+is|that'?s|that\s+is)\s+(?:free|open|clear)\b/i

/** "add gym at 6 if I'm free": the condition is read, never titled. A free
    span is placed and said to be free; a held one is named, with the nearest
    free time and the asked time one tap away each, and nothing placed */
function ifFree(
  line: string,
  now: Date,
  exec: ToolExecutor,
  ctx: WeekContext,
  run: (intent: ScheduleIntent, text: string) => string | Promise<string>
): string | Promise<string> | null {
  if (!VERB.test(line) || !IF_FREE.test(line)) return null
  const rest = line.replace(IF_FREE, '')
  const intent = knownSplit(ruleParse(rest, now), ctx)
  const p = intent.kind === 'plan' && intent.places?.length === 1 ? intent.places[0] : null
  if (p?.startMin == null) return run(intent, rest)
  const start = p.startMin
  const len = p.durationMin ?? 60
  const today = dayKey(now)
  const key = addDaysKey(today, p.dayOffset ?? 0)
  const nowMin = now.getHours() * 60 + now.getMinutes()
  const held = (t: number) =>
    (ctx.blocks ?? []).filter(
      (b) =>
        b.status === 'open' &&
        b.dayKey === key &&
        b.attention !== 'background' &&
        b.startMin < t + len &&
        t < b.endMin
    )
  const by = held(start)
  if (!by.length) {
    const out = run(intent, rest)
    return typeof out === 'string' && out ? `You're free then. ${out}` : out
  }
  /* the nearest free start, the later side first on a tie, still ahead today */
  let near: number | undefined
  for (let k = 1; near == null && k < 96; k++)
    near = [start + 15 * k, start - 15 * k].find(
      (t) => t >= 0 && t + len <= 1440 && (key !== today || t >= nowMin) && !held(t).length
    )
  const day = p.dayOffset == null ? ' today' : ''
  const span = (t: number) => `${fmtTime(t)}–${fmtTime(t + len)}`
  const at = (t: number) => {
    const s = whenSaid({ ...p, startMin: t }, now)
    return { label: s, reply: `add ${s}` }
  }
  return quiet(
    exec.offerChoices({
      prompt: `${[...new Set(by.map((b) => b.title))].join(' and ')} holds ${span(start)}${day}, so ${p.title} waits for your word${near != null ? `: ${span(near)} is the nearest free time` : ''}.`,
      options: [
        ...(near != null ? [at(near)] : []),
        { ...at(start), label: `${at(start).label} anyway` },
      ],
    })
  )
}

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')

/* a resize's verbs, as the grammar's length edit reads them: after one,
   "to" names a length ("shorten focus to 1:30h"), unless "from" opened a range */
const RESIZE = /^\s*(?:make|set|change|shorten|extend|resize|update)\b/i

/* a pair of times after a resize verb: "from 9h to 11h", "from 9h30 to
   11h", "from 9:30 to 11:30", "from 2h to 1h30" */
const PAIR = /\bfrom\s+(\d{1,2})(?:h(\d\d)?|:(\d\d))\s+to\s+(\d{1,2})(?:h(\d\d)?|:(\d\d))(?![\w:])/i

/** After "at", "from", "by", "until", "till" or "to", "11h30", "14:30h" and
    "14:30 hrs" are clocks. After a resize verb (the table in #326's body):
    - "to" names a length ("shorten focus to 1h30"), unless its hour is 13 to
      23: "change focus to 14h30" and "to 14h" move Focus there.
    - A pair "from A to B" that runs forward is the time range, in any form
      ("from 9h to 11h", "from 9h30 to 11h30", "from 9:30 to 11:30"), and
      gives Focus that span, whichever resize verb opens it.
    - A pair that runs back names the new length ("set focus from 2h to 1h30").
    - After extend or shorten, a forward pair in hours that starts before the
      owner's day start names lengths too ("extend focus from 1h to 2h" makes
      Focus 2h long). From the day's start on, it is the span.
    Elsewhere "1h30", "1h30m" and "1:30h" read as minutes, and "on the 3rd"
    as the next 3rd's date (this month's or the next), in words the grammar
    reads */
function reword(line: string, now: Date, dayStart: number): string {
  const resize = RESIZE.test(line)
  const pair = resize ? PAIR.exec(line) : null
  const minOf = (h: string, m?: string) => +h * 60 + Number(m ?? 0)
  const lengths =
    !!pair &&
    /^\s*(?:extend|shorten)\b/i.test(line) &&
    pair[3] == null &&
    pair[6] == null &&
    minOf(pair[1], pair[2]) < dayStart
  const span =
    !!pair &&
    !lengths &&
    +pair[1] <= 23 &&
    +pair[4] <= 23 &&
    minOf(pair[4], pair[5] ?? pair[6]) > minOf(pair[1], pair[2] ?? pair[3])
  const spanned =
    span && pair
      ? line.replace(
          pair[0],
          `from ${pair[1]}:${pair[2] ?? pair[3] ?? '00'} to ${pair[4]}:${pair[5] ?? pair[6] ?? '00'}`
        )
      : line
  /* after a resize verb, "from" and "to" stay as typed unless the pair is a
     span or the hour is 13 to 23, so a length after them stays a length */
  const clock = (all: string, word: string, h: string, m: string) =>
    !resize || span || !/^(?:from|to)$/i.test(word) || +h >= 13 ? `${word} ${h}:${m}` : all
  const clocked = spanned
    .replace(/\b(at|from|by|until|till|to)\s+(\d{1,2})h(\d\d)\b/gi, clock)
    .replace(/\b(at|from|by|until|till|to)\s+(\d{1,2}):(\d\d)\s*h(?:ours?|rs?)?\b/gi, clock)
    .replace(/\bto\s+(1[3-9]|2[0-3])h\b/gi, (all, h: string) =>
      resize && !span ? `to ${h}:00` : all
    )
  /* "change focus to 14h30" names the time it goes to: a move; "change focus
     from 9h to 11h" names its new span, as "focus goes 9:00 to 11:00" */
  const moved = span
    ? clocked.replace(
        /^\s*(?:make|set|change|update|shorten|extend|resize)\s+(.+?)\s+from\s+(\d{1,2}:\d\d)\s+to\s+(\d{1,2}:\d\d)\b/i,
        '$1 goes $2 to $3'
      )
    : /\bto\s+(?:1[3-9]|2[0-3]):\d\d\b/i.test(clocked)
      ? clocked.replace(/^(\s*)(?:make|set|change|update)\b/i, '$1move')
      : resize
        ? /* the length it had, then the one it gets: the new one */
          clocked.replace(
            /\s+from\s+(?:\d+(?:\.\d+)?\s*(?:m|min|mins|minutes|h|hr|hrs|hours?)|\d+h\d\d)\s+(?=to\s+\d)/i,
            ' '
          )
        : clocked
  return moved
    .replace(
      /\b(\d+)(?:h(\d\d)m?|:(\d\d)\s*h(?:ours?|rs?)?)\b/gi,
      (_, h: string, m1?: string, m2?: string) => `${+h * 60 + Number(m1 ?? m2)} min`
    )
    .replace(/\bon\s+the\s+(\d{1,2})(?:st|nd|rd|th)\b(?!\s+of\b)/i, (all, n: string) => {
      const at = new Date(now.getFullYear(), now.getMonth() + (+n < now.getDate() ? 1 : 0), +n)
      return at.getDate() === +n ? `on ${MONTHS[at.getMonth()]} ${+n}` : all
    })
}

/* task 174: after make, set, change or update, "to 9h30", "to 9:30" or
   "to 9h" with an hour up to 12 is a length or the time the block starts */
const TWO = /^\s*(?:make|set|change|update)\s+(.+?)\s+to\s+((\d{1,2})(?:h(\d\d)?|:(\d\d)))\s*$/i

const hm = (min: number) => `${Math.floor(min / 60)}h${min % 60 ? ` ${min % 60}m` : ''}`

/** The block a resize names: the soonest open one of that name from today
    on, when the week holds one such block or one series (`one`), and
    whether it holds any (`any`) */
function named(ctx: WeekContext, query: string, at?: string): { one?: Block; any: boolean } {
  const pool = (ctx.blocks ?? [])
    .filter(
      (b) =>
        b.status === 'open' &&
        b.dayKey >= ctx.todayKey &&
        normTitle(b.title) === normTitle(query) &&
        (at == null || fmtTime(b.startMin) === at)
    )
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey) || a.startMin - b.startMin)
  const id = pool[0]?.recurringBlockId
  return {
    one:
      pool.length === 1 || (id && pool.every((b) => b.recurringBlockId === id))
        ? pool[0]
        : undefined,
    any: pool.length > 0,
  }
}

/** `why` before what the reading did */
const saying = (why: string, out: string | Promise<string>) =>
  typeof out === 'string'
    ? `${why} ${quiet(out)}`.trim()
    : out.then((o) => `${why} ${quiet(o)}`.trim())

/** Task 174 (B): "update standup to 9h30" is 9h 30m long or from 9:30.
    Where the block leaves one reading, MEW acts on it and says why: a length
    under its present span, or a time outside the owner's hours, is a length;
    a length past midnight is a time. Where both are possible, the week stays
    as it is and both are chips (offer-then-confirm). */
function twoReadings(
  last: string,
  now: Date,
  exec: ToolExecutor,
  ctx: WeekContext,
  hours: { startMin: number; endMin: number },
  run: (intent: ScheduleIntent, text: string) => string | Promise<string>
): string | Promise<string> | null {
  const m = last.match(TWO)
  const mm = Number(m?.[4] ?? m?.[5] ?? 0)
  if (!m || +m[3] > 12 || mm > 59 || /\bfrom\s+\d/i.test(m[1])) return null
  const min = +m[3] * 60 + mm
  const len = ruleParse(`make ${m[1]} ${min} min`, now)
  if (len.kind !== 'edit' || len.edit?.durationMin !== min || !len.query) return null
  const { one: b, any } = named(ctx, len.query, len.at)
  if (!any) return null
  const pin = len.at ? ` at ${len.at}` : b ? ` at ${fmtTime(b.startMin)}` : ''
  const asLength = `make ${len.query}${pin} ${min} min`
  const asTime = `move ${len.query}${pin} to ${fmtTime(min)}`
  const span = b ? b.endMin - b.startMin : 0
  const lengthFits = min >= 5 && (!b || b.startMin + min <= 24 * 60)
  const timeFits = min >= hours.startMin && min < hours.endMin && min + span <= 24 * 60
  const said = `"${m[2]}" reads as`
  if (lengthFits && !timeFits)
    return saying(
      `${said} a length here: ${fmtTime(min)} is outside your hours (${fmtTime(hours.startMin)}–${fmtTime(hours.endMin)}).`,
      run(ruleParse(asLength, now), asLength)
    )
  if (lengthFits && b && min < span)
    return saying(
      `${said} a length here, shorter than the ${hm(span)} ${b.title.split('—')[0].trim()} runs now.`,
      run(ruleParse(asLength, now), asLength)
    )
  if (b && !lengthFits && timeFits)
    return saying(
      `${said} a time here: ${hm(min)} from ${fmtTime(b.startMin)} runs past midnight.`,
      run(ruleParse(asTime, now), asTime)
    )
  if (!lengthFits || !timeFits) return null
  return quiet(
    exec.offerChoices({
      prompt: `${said} two things for ${b ? b.title.split('—')[0].trim() : len.query}: ${hm(min)} long, or from ${fmtTime(min)}. One tap sets it.`,
      options: [
        { label: `${hm(min)} long`, reply: asLength },
        { label: `from ${fmtTime(min)}`, reply: asTime },
      ],
    })
  )
}

/** Task 174 (C'): "change focus from 9h to 11h" is the range (task 144).
    Focus at 9:00 already says the range: no chip. A range wholly outside
    the owner's hours ("make focus from 1h to 2h": 1:00–2:00) leaves the
    length: MEW acts on it and says why, as twoReadings does; one that runs
    into them ("from 7h to 9h" from 8:00) is an early start, the range. Focus 9h long now says
    the length as much as the range: the week stays as it is and both are
    chips. Otherwise the range, and one chip holds the length where 11h fits
    the day from where Focus starts. */
function pairLength(
  last: string,
  now: Date,
  exec: ToolExecutor,
  ctx: WeekContext,
  hours: { startMin: number; endMin: number },
  run: (intent: ScheduleIntent, text: string) => string | Promise<string>
): string | Promise<string> | null {
  const p = RESIZE.test(last) ? PAIR.exec(last) : null
  if (!p || p[3] != null || p[6] != null || +p[4] > 12) return null
  const from = +p[1] * 60 + Number(p[2] ?? 0)
  const to = +p[4] * 60 + Number(p[5] ?? 0)
  const line = reword(last, now, hours.startMin)
  const intent = ruleParse(line, now)
  if (intent.kind !== 'edit' || intent.edit?.startMin !== from || intent.edit?.endMin !== to)
    return null
  const b = intent.query ? named(ctx, intent.query, intent.at).one : undefined
  if (!b || b.startMin === from || b.startMin + to > 24 * 60) return null
  const name = b.title.split('—')[0].trim()
  const at = (m: number) => (m === 24 * 60 ? '24:00' : fmtTime(m))
  const range = {
    label: `${fmtTime(from)}–${fmtTime(to)}`,
    reply: `${intent.query} at ${fmtTime(b.startMin)} should be ${fmtTime(from)}-${fmtTime(to)}`,
  }
  const said = `"${p[0].replace(/^from\s+/i, '')}" reads as`
  const asLength = `make ${intent.query} at ${fmtTime(b.startMin)} ${to} min`
  if (to <= hours.startMin || from >= hours.endMin)
    return saying(
      `${said} a length here: ${range.label} is outside your hours (${fmtTime(hours.startMin)}–${fmtTime(hours.endMin)}).`,
      run(ruleParse(asLength, now), asLength)
    )
  if (b.endMin - b.startMin === from)
    return quiet(
      exec.offerChoices({
        prompt: `${said} two things for ${name}: ${range.label}, or ${hm(to)} long. One tap sets it.`,
        options: [range, { label: `${hm(to)} long`, reply: asLength }],
      })
    )
  const offer = (out: string) => {
    if (out.includes(range.label))
      exec.offerChoices({
        prompt: `If you meant ${hm(to)} long, one tap makes ${name} ${hm(to)} from ${fmtTime(b.startMin)}.`,
        options: [
          {
            label: `${hm(to)} long`,
            reply: `${intent.query} at ${fmtTime(from)} should be ${fmtTime(b.startMin)}-${at(b.startMin + to)}`,
          },
        ],
      })
    return out
  }
  const out = run(intent, line)
  return typeof out === 'string' ? offer(out) : out.then(offer)
}

/** task 73: "paperwork and partner time" is two blocks when both sides are
    titles the owner has used (finished, or named in a rule); a phrase like
    "research and development" stays one. The floor read this in runIntent
    until task 144 brought its line reads here. */
function knownSplit(intent: ScheduleIntent, ctx: WeekContext): ScheduleIntent {
  const known = (t: string) =>
    ctx.knownTitles?.includes(normTitle(t)) ||
    ctx.prefs?.some((r) => normTitle(r.match) === normTitle(t))
  return intent.kind !== 'plan'
    ? intent
    : {
        ...intent,
        places: (intent.places ?? []).flatMap((p) => {
          const two = p.title.match(/^(.+?)\s+and\s+(.+)$/i)
          return two && known(two[1]) && known(two[2])
            ? [two[1], two[2]].map((title, i) => ({
                ...p,
                title,
                tag: inferTag(title),
                ...(i ? { startMin: undefined } : {}),
              }))
            : [p]
        }),
      }
}

/** The floor's one read before the grammar acts: a choice or a condition is
    the reply (`reply`); otherwise `intent` is the line as the grammar reads
    it, in words it reads */
export function readLine(
  last: string,
  now: Date,
  exec: ToolExecutor,
  ctx: WeekContext,
  run: (intent: ScheduleIntent, text: string) => string | Promise<string>
): { reply?: string | Promise<string>; intent?: ScheduleIntent } {
  /* the owner's hours, from the context's "8:00–22:30" */
  const hrs = ctx.plannableHours?.match(/^(\d{1,2}):(\d\d)\D+(\d{1,2}):(\d\d)/)
  const hours = hrs
    ? { startMin: +hrs[1] * 60 + +hrs[2], endMin: +hrs[3] * 60 + +hrs[4] }
    : DEFAULT_PLANNABLE_HOURS
  const line = reword(last, now, hours.startMin)
  const reply =
    twoReadings(last, now, exec, ctx, hours, run) ??
    pairLength(last, now, exec, ctx, hours, run) ??
    timeChoice(line, now, exec) ??
    ifFree(line, now, exec, ctx, run)
  return reply != null
    ? { reply }
    : { intent: knownSplit(ruleParse(asCommaLine(line, now), now), ctx) }
}

/** "add fitness at 7am and paperwork at 3pm", "block focus 9-11 then 1-3":
    where the grammar folds a joiner ("and", "then", "and then", ";") into a
    title, the line reads again in its comma form. A side with its own words
    and its own when is a block of its own (the verb carried to it), and a
    time alone is the rest-of-line chip. One plan: one receipt,
    one undo. A when is a time or a day: a length alone ("block 2h for review
    with legal and finance today at 15") keeps the line whole. */
function asCommaLine(line: string, now: Date): string {
  const verb = line.match(VERB)
  const first = verb ? ruleParse(line, now) : null
  if (!first?.places?.some((p) => /\s(?:and|then)\s|;/i.test(p.title))) return line
  for (const m of line.matchAll(/\s*;\s*|\s+(?:and\s+then|then|and)\s+/gi)) {
    const a = line.slice(0, m.index)
    const b = line.slice(m.index + m[0].length)
    /* "between 11 and 13:30" is one window */
    if (/\bbetween\s+\S+$/i.test(a)) continue
    const own = (q: Place | undefined) => !!q && (q.startMin != null || q.dayOffset != null)
    if (!own(ruleParse(a, now).places?.[0])) continue
    if (own(ruleParse(`${verb![0]}${b}`, now).places?.[0])) return `${a}, ${verb![0]}${b}`
    if (ruleParse(`${a}, ${b}`, now).left?.some((l) => l.again)) return `${a}, ${b}`
  }
  return line
}

/** "move standup and lunch to tomorrow": each title the week holds moves, the
    second inside the first one's undo step, in one reply; a title the week
    has yet to hold is named. A block whose own title has the "and" moves
    whole, as before. */
function moveEach(intent: ScheduleIntent, exec: ToolExecutor, ctx: WeekContext): string | null {
  const two = intent.kind === 'move' ? intent.query?.match(/^(.+?)\s+and\s+(.+)$/i) : null
  const onWeek = (t: string) =>
    !!ctx.blocks?.some((b) => b.status === 'open' && normTitle(b.title) === normTitle(t))
  if (!two || onWeek(two[0]) || !(onWeek(two[1]) || onWeek(two[2]))) return null
  let moved = false
  return [two[1], two[2]]
    .map((query) => {
      if (!onWeek(query))
        return `"${query}" is a name the week has yet to hold, so it stays as you said it.`
      const out = quiet(
        exec.move({
          query,
          toDayOffset:
            intent.toDayKey != null && /^\d+$/.test(intent.toDayKey)
              ? Number(intent.toDayKey)
              : undefined,
          toStartMin: intent.toStartMin,
          ...(intent.bareHour ? { bareHour: true } : {}),
          morningStartMin: intent.morningStartMin,
          relStartMin: intent.relStartMin,
          at: intent.at,
          fromDayOffset: intent.fromDayOffset,
          joined: moved,
        })
      )
      moved = true
      return out
    })
    .filter(Boolean)
    .join(' ')
}

/** The floor's fallback lines end here (task 86, h): what Settings offers
    today, true on the web and on the desktop, where a plan connects too. */
export const CONNECT_TAIL =
  "(Connect a model in Settings, with your own key or, on the desktop, your Claude or ChatGPT plan, and I'll understand more.)"

/** The tail, spaced, for a turn with no model set. With one set that failed
    (task 313) the store's own line says why, and the tip would ask the owner
    to connect the model they connected. */
export const connectTail = (ctx: WeekContext): string => (ctx.modelFailed ? '' : ` ${CONNECT_TAIL}`)

/** A question the floor leaves with the owner ("can you add gym at 6pm, then
    remind me to stretch") names the block it read in it, one tap
    away */
function namedIn(line: string, now: Date, exec: ToolExecutor, ctx: WeekContext): string | null {
  const head = ruleParse(line.split(/,|;|\s+then\s+/i)[0], now)
  const p = head.kind === 'plan' && head.places?.length === 1 ? head.places[0] : null
  if (p?.startMin == null) return null
  const said = whenSaid(p, now)
  return quiet(
    exec.offerChoices({
      prompt: `I read "${said}" in that, and it is one tap away. For the rest, try "block thursday morning for the deck", "move the deck to friday", or "done with the walk".${connectTail(ctx)}`,
      options: [{ label: said, reply: `add ${said}` }],
    })
  )
}

/** The floor's reads after the grammar: a question it leaves with the owner
    (plain chat with no reply of its own) names the block it read, and a move
    of two titles moves each */
export function after(
  intent: ScheduleIntent,
  line: string,
  now: Date,
  exec: ToolExecutor,
  ctx: WeekContext
): string | null {
  return intent.kind === 'chat' && !intent.reply
    ? namedIn(line, now, exec, ctx)
    : moveEach(intent, exec, ctx)
}
