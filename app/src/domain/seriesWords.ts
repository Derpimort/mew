/* Task 132: what a series' receipts say, and where a series lands on another
   standing thing. The lazy planner chunk carries this (dayProposal re-exports
   it), so the words cost the first paint nothing; while the chunk is out the
   store says a count. Pure. */

import { ghostOf, noChangePreview, previewOf, type GhostBlock } from './preview'
import {
  dayInWords,
  dayWord,
  fmtDowLong,
  fmtShortDate,
  fmtShortDateFrom,
  fmtTime,
  spell,
} from './time'
import { isAllDay, isBackground, isFixedTime, overlaps, resolveRemoval } from './week'
import type { Block, ChatChoice, PlannableHours, PrefPayload } from './types'

const nameOf = (b: Block) => b.title.split('—')[0].trim()
const dayOf = (k: string, todayKey: string) => (k === todayKey ? 'today' : fmtDowLong(k))
/** "Jun 15", or "Jun 15, 2026" when the span it belongs to crosses a year */
const dated = (k: string, year: boolean) =>
  year ? `${fmtShortDate(k)}, ${k.slice(0, 4)}` : fmtShortDate(k)
/** "Monday Jan 4" */
const dayDate = (k: string) => `${fmtDowLong(k)} ${fmtShortDate(k)}`
/** a few days by name and date ("Monday Jan 4 and Thursday Jan 7"); more by count */
const someDays = (ks: string[], many: string) =>
  ks.length <= 3 ? listOf(ks.map(dayDate)) : `${ks.length} ${many}`

/** "a", "a and b", "a, b and c", "a, b and 2 more" */
function listOf(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? ''
  if (parts.length > 3) return `${parts.slice(0, 2).join(', ')} and ${parts.length - 2} more`
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

/** The names in a removal receipt: a series once, with how many and through
    when ("gym, the whole series: 53 blocks through Jun 14"); a one-off by its
    day and time. */
export function removedNames(removed: Block[], todayKey: string): string {
  const groups = new Map<string, Block[]>()
  for (const b of removed)
    if (b.recurringBlockId)
      groups.set(b.recurringBlockId, [...(groups.get(b.recurringBlockId) ?? []), b])
  const said = new Set<string>()
  const parts: string[] = []
  for (const b of removed) {
    const group = b.recurringBlockId ? groups.get(b.recurringBlockId)! : [b]
    if (group.length > 1) {
      if (said.has(b.recurringBlockId!)) continue
      said.add(b.recurringBlockId!)
      const last = group.reduce((k, x) => (x.dayKey > k ? x.dayKey : k), b.dayKey)
      /* the year when the last one is in another year (tasks 138, 142) */
      parts.push(
        `${nameOf(b)}, the whole series: ${group.length} blocks through ${fmtShortDateFrom(last, todayKey)}`
      )
    } else parts.push(`${nameOf(b)} (${dayOf(b.dayKey, todayKey)} ${fmtTime(b.startMin)})`)
  }
  return parts.join(', ')
}

/** "18:00" when every block keeps one start, else "its times" */
const keptTime = (kept: Block[]) =>
  kept.length && kept.every((b) => b.startMin === kept[0].startMin)
    ? fmtTime(kept[0].startMin)
    : 'its times'

/** Task 161: a typed move on a series, in the scope its words gave: "Moved —
    gym to 20:00 across the whole series: 52 blocks through Jun 10, 2027." or
    "Moved — gym to 20:00 from Thursday on: 51 blocks through …; the earlier
    ones keep 18:00." `earlier` is what the series holds before the move's day. */
export function scopeMoveLine(
  target: Block,
  moved: Block[],
  toMin: number,
  scope: 'following' | 'series',
  earlier: Block[],
  todayKey: string
): string {
  const last = moved.reduce((k, b) => (b.dayKey > k ? b.dayKey : k), target.dayKey)
  const n = `${moved.length} block${moved.length === 1 ? '' : 's'} through ${fmtShortDateFrom(last, todayKey)}`
  const head = `Moved — ${nameOf(target)} to ${fmtTime(toMin)}`
  if (scope === 'series') return `${head} across the whole series: ${n}.`
  const keep = earlier.length ? `; the earlier ones keep ${keptTime(earlier)}` : ''
  return `${head} from ${dayOf(target.dayKey, todayKey)} on: ${n}${keep}.`
}

/** Task 174: a series' weekday moved in the scope its words gave: "Moved —
    gym to Fridays from Friday on: 11 blocks through Aug 28; the earlier ones
    stay on Thursdays." or "Moved — gym to Fridays across the whole series:
    12 blocks through Aug 28." A new time too: "to Fridays at 19:00". `was` is
    the day the one asked about stood on, `landed` the day it lands on. */
export function seriesDayLine(
  target: Block,
  moved: Block[],
  was: string,
  landed: string,
  toMin: number | undefined,
  scope: 'following' | 'series',
  earlier: Block[],
  todayKey: string
): string {
  const last = moved.reduce((k, b) => (b.dayKey > k ? b.dayKey : k), landed)
  const n = `${moved.length} block${moved.length === 1 ? '' : 's'} through ${fmtShortDateFrom(last, todayKey)}`
  const head = `Moved — ${nameOf(target)} to ${fmtDowLong(landed)}s${toMin != null ? ` at ${fmtTime(toMin)}` : ''}`
  if (scope === 'series') return `${head} across the whole series: ${n}.`
  const keep = earlier.length ? `; the earlier ones stay on ${fmtDowLong(was)}s` : ''
  return `${head} from ${dayOf(landed, todayKey)} on: ${n}${keep}.`
}

/** Task 174: the other reading of a series' new weekday, just this one: the
    chip's line, and what its tap says. */
export function seriesDayOne(
  landed: Block,
  was: string,
  todayKey: string
): { body: string; line: string } {
  const name = nameOf(landed)
  const day = dayOf(landed.dayKey, todayKey)
  const back = `${fmtDowLong(was)}s`
  return {
    body: `If you meant just this one, one tap keeps ${name} on ${day} alone and puts the others back on ${back}.`,
    line: `Just this one — ${name} stays on ${day} at ${fmtTime(landed.startMin)}; the rest of the series is back on ${back}.`,
  }
}

/** Task 161: one day of a series moved; the rest says where it stays. */
export function restKeepsLine(rest: Block[]): string {
  return rest.length ? ` The rest of the series keeps ${keptTime(rest)}.` : ''
}

/** A series from one day on: "Removed — gym from Monday on: 53 blocks through
    Jun 14, 2027; the earlier ones stay." The year when the last one is in
    another year (task 138). */
export function followingLine(target: Block, tail: Block[], todayKey: string): string {
  const last = tail.reduce((k, b) => (b.dayKey > k ? b.dayKey : k), target.dayKey)
  return `Removed — ${nameOf(target)} from ${dayOf(target.dayKey, todayKey)} on: ${tail.length} block${tail.length === 1 ? '' : 's'} through ${fmtShortDateFrom(last, todayKey)}; the earlier ones stay.`
}

/** The which-block ask's "both" (task 138): the blocks its preview named, in
    the ask's order, while each is still open where the ask saw it; the line
    to say when any of them has changed since. */
export function namedStill(blocks: Block[], ghosts: GhostBlock[]): Block[] | string {
  const named = ghosts.flatMap((g) =>
    blocks.filter(
      (b) =>
        b.id === g.blockId &&
        b.status === 'open' &&
        b.dayKey === g.dayKey &&
        b.startMin === g.startMin &&
        b.endMin === g.endMin
    )
  )
  return named.length && named.length === ghosts.length
    ? named
    : 'Those blocks have changed since the ask, so everything stays as it is.'
}

/** "across the whole series" with a day or a time named that holds a one-off
    and no series member: the one-off stays, and the line says how to take
    it, and the series when one by that name exists, as the typed ask would
    read it (task 132, rounds 1 and 2) */
export function oneOffLine(
  base: string,
  b: Block,
  blocks: Block[],
  query: string,
  todayKey: string
): string {
  const series = resolveRemoval(blocks, query, { all: true }, todayKey).remove.some(
    (x) => x.recurringBlockId
  )
  const day = fmtDowLong(b.dayKey)
  const when = ` on ${dayWord(b.dayKey, todayKey) ? day.toLowerCase() : day} at ${fmtTime(b.startMin)}`
  const one = `"remove ${base}${when}" takes that one`
  return `The ${base}${when} is a one-off, so everything stays as it is: ${series ? `"remove ${base} across the whole series" takes the series, and ${one}` : `${one}`}.`
}

/** A run that made a series paces only the days it covers (today and the week
    on screen); its breathers and its offers read as one clause each. */
export function breatherNotes(tucked: string[], offered: string[], todayKey: string): string[] {
  const days = (ks: string[]) => listOf(ks.map((k) => dayOf(k, todayKey)))
  const which = days(offered)
  return [
    ...(tucked.length ? [`tucked a short breather into ${days(tucked)}`] : []),
    ...(offered.length
      ? [
          `${which.charAt(0).toUpperCase()}${which.slice(1)} ${offered.length > 1 ? 'run' : 'runs'} unbroken — want me to make room for a short breather?`,
        ]
      : []),
  ]
}

/** Where a series lands on another series or on a block that stays put. */
export interface SeriesClash {
  name: string
  startMin: number
  endMin: number
  /** what holds that time, each name once */
  holders: string[]
  /** the days it lands on, in order */
  days: string[]
  /** the series' open occurrences, all told */
  of: number
  /** the one time every move gets; null when the moves land at different
      times or spans (a dragged or resized day keeps its own, task 142) */
  at: number | null
  /** where each occurrence with room goes: the common start, else its day's
      nearest free one; each keeps its own length (a resized day too) */
  moves: { id: string; dayKey: string; startMin: number; endMin: number }[]
  /** the days full around it: those occurrences keep the series' time, beside
      what holds it. `passed`: today, whose free time has gone by (task 142) */
  stays: { dayKey: string; holders: string[]; passed?: true }[]
  /** the start the rest of the series keeps (the occurrences outside the
      clash); null when those hold different starts (task 142) */
  restAt: number | null
  /** every clashing day has the first one's span; false when a dragged day
      holds its own (its words then name no single span, task 142) */
  oneSpan: boolean
}

/** The occurrences of `seriesId` that share time with another series or with a
    block that stays put (a fixed time, a calendar event, or one the owner said
    stays where it is), and the nearest free time for them: one start free on
    all those days when there is one, else each day's own. Free means nothing
    open holds it, inside the owner's day (widened to the series' own span).
    The search walks 15-minute steps, the later side first on a tie. With
    `now` (the store always passes it), only what is still ahead is offered,
    and today's land at or after now (task 142). */
export function seriesClash(
  blocks: Block[],
  seriesId: string,
  prefs: PrefPayload[],
  hours: PlannableHours,
  now?: { todayKey: string; nowMin: number }
): SeriesClash | null {
  const byDay = new Map<string, Block[]>()
  for (const b of blocks) {
    if (b.status !== 'open' || isBackground(b) || isAllDay(b)) continue
    if (b.optional && !isFixedTime(b, prefs)) continue
    const day = byDay.get(b.dayKey)
    if (day) day.push(b)
    else byDay.set(b.dayKey, [b])
  }
  const own = blocks
    .filter((b) => b.recurringBlockId === seriesId && b.status === 'open')
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey))
  const holders = new Set<string>()
  const heldBy = new Map<string, string[]>()
  const ahead = (dayKey: string, start: number) =>
    !now || dayKey > now.todayKey || (dayKey === now.todayKey && start >= now.nowMin)
  const hits = own.filter((o) => {
    if (!ahead(o.dayKey, o.startMin)) return false
    const by = (byDay.get(o.dayKey) ?? []).filter(
      (b) =>
        b.id !== o.id &&
        overlaps(b.startMin, b.endMin, o.startMin, o.endMin) &&
        ((!!b.recurringBlockId && b.recurringBlockId !== seriesId) || isFixedTime(b, prefs))
    )
    by.forEach((b) => holders.add(nameOf(b)))
    heldBy.set(o.id, [...new Set(by.map(nameOf))])
    return by.length > 0
  })
  if (!hits.length) return null
  /* `live` false reads the day as if the clock were at its start: a day with
     room then, and none now, is today, whose free time has passed */
  const freeBy = (o: Block, shift: number, live = true) => {
    const start = o.startMin + shift
    const end = o.endMin + shift
    return (
      start >= Math.min(hours.startMin, o.startMin) &&
      end <= Math.max(hours.endMin, o.endMin) &&
      (!live || ahead(o.dayKey, start)) &&
      !(byDay.get(o.dayKey) ?? []).some(
        (b) => b.id !== o.id && overlaps(b.startMin, b.endMin, start, end)
      )
    )
  }
  const nearest = (fits: (shift: number) => boolean): number | null => {
    for (let d = 15; d < 24 * 60; d += 15) {
      if (fits(d)) return d
      if (fits(-d)) return -d
    }
    return null
  }
  /* the days with room near it: one start free on all of them when there is
     one, so a full day elsewhere leaves the rest their shared time */
  const roomy = hits.filter((o) => nearest((x) => freeBy(o, x)) != null)
  const common = roomy.length ? nearest((d) => roomy.every((o) => freeBy(o, d))) : null
  const moves: SeriesClash['moves'] = []
  const stays: SeriesClash['stays'] = []
  for (const o of hits) {
    const d = roomy.includes(o) ? (common ?? nearest((x) => freeBy(o, x))) : null
    if (d == null)
      stays.push({
        dayKey: o.dayKey,
        holders: heldBy.get(o.id) ?? [],
        ...(nearest((x) => freeBy(o, x, false)) != null ? { passed: true as const } : {}),
      })
    else moves.push({ id: o.id, dayKey: o.dayKey, startMin: o.startMin + d, endMin: o.endMin + d })
  }
  const first = hits[0]
  const rest = own.filter((o) => !hits.includes(o))
  return {
    name: nameOf(first),
    startMin: first.startMin,
    endMin: first.endMin,
    holders: [...holders],
    days: hits.map((o) => o.dayKey),
    of: own.length,
    /* a shared time is named only when every move gets it (task 142) */
    at: new Set(moves.map(spanOf)).size === 1 ? moves[0].startMin : null,
    moves,
    stays,
    oneSpan: hits.every((o) => o.startMin === first.startMin && o.endMin === first.endMin),
    restAt: new Set(rest.map((o) => o.startMin)).size === 1 ? rest[0].startMin : null,
  }
}

/** Why the days that keep their time do: "Monday Jan 4 is full around it",
    or today, "Wednesday Dec 30's free time has passed" (task 142) */
function keptWhy(stays: SeriesClash['stays'], many: string): string {
  const full = stays.filter((x) => !x.passed).map((x) => x.dayKey)
  return listOf([
    ...stays.filter((x) => x.passed).map((x) => `${dayDate(x.dayKey)}'s free time has passed`),
    ...(full.length
      ? [`${someDays(full, many)} ${full.length === 1 ? 'is' : 'are'} full around it`]
      : []),
  ])
}

/** "20:00–21:00": a move's span, as the words say it */
const spanOf = (m: { startMin: number; endMin: number }) =>
  `${fmtTime(m.startMin)}–${fmtTime(m.endMin)}`

/** "the Mondays" / "Thursday" / "those days": the days a clash names */
function whichDays(days: string[]): string {
  if (days.length === 1) return fmtDowLong(days[0])
  const names = [...new Set(days.map((k) => fmtDowLong(k)))]
  return names.length <= 3 ? `the ${listOf(names.map((n) => `${n}s`))}` : 'those days'
}

/** The one line a clash gets, said once with its tap. It names the days that
    have room and the days full around it, each as what it is. */
export function clashLine(c: SeriesClash): string {
  const n = c.days.length
  const span = c.oneSpan ? `${fmtTime(c.startMin)}–${fmtTime(c.endMin)}` : 'time'
  const year = c.days[0].slice(0, 4) !== c.days[n - 1].slice(0, 4)
  const where =
    n <= 3
      ? `on ${n} day${n === 1 ? '' : 's'}, ${someDays(c.days, 'days')}`
      : `on ${n} days, ${whichDays(c.days)} from ${dated(c.days[0], year)} to ${dated(c.days[n - 1], year)}`
  const kept = c.stays.length
  const keeps = kept
    ? `; ${keptWhy(c.stays, 'of them')}, so ${kept === 1 ? 'that one keeps' : 'those keep'} ${c.oneSpan ? fmtTime(c.startMin) : kept === 1 ? 'its time' : 'their times'}`
    : ''
  const roomy = kept
    ? someDays(
        c.moves.map((m) => m.dayKey),
        'of them'
      )
    : n === 1
      ? 'that day'
      : 'each of them'
  const alt = !c.moves.length
    ? c.stays.some((x) => x.passed)
      ? ` ${keptWhy(c.stays, 'days')}, so ${n === 1 ? 'it stays as it is' : 'they stay as they are'}.`
      : ` ${n === 1 ? 'That day is' : 'Each of those days is'} full around it, so it stays as it is.`
    : c.at != null
      ? ` ${spanOf(c.moves[0])} is free on ${roomy}, one tap away${keeps}.`
      : ` The nearest free time on ${roomy} is one tap away${keeps}.`
  return `${c.name.charAt(0).toUpperCase()}${c.name.slice(1)} shares ${span} with ${listOf(c.holders)} ${where}.${alt}`
}

/** The tap's label: "Mondays at 19:00", "Thursday at 8:00", "nearest free time" */
export function clashLabel(c: SeriesClash): string {
  if (c.at == null) return 'nearest free time'
  /* the days the tap moves */
  const which = whichDays(c.moves.map((m) => m.dayKey)).replace(/^the /, '')
  return `${which} at ${fmtTime(c.at)}`
}

/** The tap's receipt: the days that moved, and the days full around it,
    which keep the time they share */
export function clashMoved(c: SeriesClash): string {
  const n = c.moves.length
  const kept = c.stays.length
  let on =
    n === 1
      ? `on ${dayDate(c.moves[0].dayKey)}`
      : kept
        ? `on ${someDays(
            c.moves.map((m) => m.dayKey),
            'of those days'
          )}`
        : `on those ${n} days`
  const span = c.oneSpan ? `${fmtTime(c.startMin)}–${fmtTime(c.endMin)}` : 'time'
  /* the moves by the span each got: one span reads once; a few read each
     with its days (task 142; a resized day keeps its own length) */
  const at = new Map<string, string[]>()
  for (const m of c.moves) at.set(spanOf(m), [...(at.get(spanOf(m)) ?? []), m.dayKey])
  if (at.size > 1 && at.size <= 3) {
    const each = [...at].map(([t, ks]) => `to ${t} on ${someDays(ks, 'days')}`)
    on = `${each.slice(0, -1).join(', ')}, and ${each[each.length - 1]}`
  }
  const to =
    c.at != null ? `to ${spanOf(c.moves[0])} ` : at.size <= 3 ? '' : 'to the nearest free time '
  const stay = kept
    ? `; ${keptWhy(c.stays, 'of those days')}${c.stays.some((x) => x.passed) ? `, so ${kept === 1 ? 'it' : 'they'}` : ' and'} still ${kept === 1 ? 'shares' : 'share'} ${span} with ${listOf([...new Set(c.stays.flatMap((x) => x.holders))])}`
    : ''
  /* the series' own time: what the occurrences outside the clash hold, not
     the first clashing day's, which the owner may have dragged (task 142) */
  const rest =
    n + kept < c.of
      ? `; the rest of the series ${c.restAt != null ? `keeps ${fmtTime(c.restAt)}` : 'stays as it is'}`
      : ''
  return `Moved — ${c.name} ${to}${on}${stay}${rest}.`
}

/** The clash as the store posts it: the line, and (when a free time exists)
    the tap, whose id `chipId` the store answers, and "keep them". Null when
    the series shares time with nothing that stays put. */
export function seriesOffer(
  blocks: Block[],
  seriesId: string,
  prefs: PrefPayload[],
  hours: PlannableHours,
  todayKey: string,
  chipId: string,
  /* now, in minutes of today: only what is still ahead is offered (task 142) */
  nowMin: number
): { body: string; choices: ChatChoice[] } | null {
  const c = seriesClash(blocks, seriesId, prefs, hours, { todayKey, nowMin })
  if (!c) return null
  /* the preview draws the first week of moves, each with its own length; the
     tap reads them all afresh */
  const ghosts = c.moves.slice(0, 7).flatMap((m) => {
    const b = blocks.find((x) => x.id === m.id)
    return b
      ? [ghostOf('move', b, { dayKey: b.dayKey, startMin: m.startMin, endMin: m.endMin })]
      : []
  })
  return {
    body: clashLine(c),
    choices: c.moves.length
      ? [
          {
            id: chipId,
            label: clashLabel(c),
            reply: `move ${c.name} to the nearest free time on the days it shares with ${c.holders[0]}`,
            preview: previewOf(todayKey, ghosts),
          },
          {
            id: 'keep',
            label: 'keep them',
            reply: 'ok, keep it as it is',
            preview: previewOf(todayKey, []),
          },
        ]
      : [],
  }
}

/** The tap: the series read as it is now, and what still shares time moved
    to the nearest free time. `blocks` is null when nothing is left to move. */
export function seriesMove(
  blocks: Block[],
  seriesId: string,
  prefs: PrefPayload[],
  hours: PlannableHours,
  /* the tap's now: nothing moves to a time before it (task 142) */
  now: { todayKey: string; nowMin: number }
): { name: string; blocks: Block[] | null; line: string } {
  const c = seriesClash(blocks, seriesId, prefs, hours, now)
  if (!c)
    return {
      name: '',
      blocks: null,
      line: 'Those days are clear now, so everything stays as it is.',
    }
  /* no day has room: each keeps its time, and the line says why (task 142) */
  if (!c.moves.length) {
    const why = keptWhy(c.stays, 'days')
    const span = c.oneSpan ? `${fmtTime(c.startMin)}–${fmtTime(c.endMin)}` : 'time'
    return {
      name: c.name,
      blocks: null,
      line: `${why.charAt(0).toUpperCase()}${why.slice(1)}, so ${c.name} stays where it is and still shares ${span} with ${listOf(c.holders)}.`,
    }
  }
  /* each block gets exactly the span its move names */
  const to = new Map(c.moves.map((m) => [m.id, m]))
  return {
    name: c.name,
    blocks: blocks.map((b) => {
      const m = to.get(b.id)
      return m ? { ...b, startMin: m.startMin, endMin: m.endMin } : b
    }),
    line: clashMoved(c),
  }
}

/** Task 186: the line the first start that fills a series an older MEW made
    says once: how many series and blocks, through which day, and its one tap
    (`id`), whose preview names the blocks that come off. */
export function fillLine(
  fresh: Block[],
  todayKey: string,
  id: string
): { body: string; choices: ChatChoice[] } {
  const k = new Set(fresh.map((b) => b.recurringBlockId)).size
  const n = fresh.length
  const last = fresh.reduce((d, b) => (b.dayKey > d ? b.dayKey : d), todayKey)
  const end = k === 1 ? 'end it where it was' : 'end them where they were'
  const several = spell(k)
  return {
    body: `${k === 1 ? 'A series' : `${several.charAt(0).toUpperCase()}${several.slice(1)} series`} from before this update now ${k === 1 ? 'runs' : 'run'} through ${dayInWords(last, todayKey, true)}, with ${spell(n)} more block${n === 1 ? '' : 's'}.`,
    choices: [
      {
        id,
        label: end,
        reply: end,
        lasting: true,
        preview: {
          ...noChangePreview(todayKey),
          touches: fresh.map((b) => ({ blockId: b.id, label: 'comes off' })),
        },
      },
    ],
  }
}

/** Task 186: what that tap says when the blocks `gone` came off. It names
    "undo that" only when `undo` says the owner's next message would take the
    change back (task 78: a line names undo only while undo would act). */
export function endFillLine(gone: Block[], undo: boolean): string {
  const n = gone.length
  const one = new Set(gone.map((b) => b.recurringBlockId)).size === 1
  return n
    ? `Ended where ${one ? 'it was' : 'they were'}: ${spell(n)} block${n === 1 ? '' : 's'} came off${undo ? `, and "undo that" brings ${n === 1 ? 'it' : 'them'} back` : ''}.`
    : 'Those blocks are off your week already, so it stays as it is.'
}
