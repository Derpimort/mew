/* The budget ledger (PLANNER slice 3, design 1.2) — pure. For each weekly
   budget the owner stated, where the live week stands: what is done, what is
   planned, what still needs placing to reach the floor and the target, how far
   past a cap, and what that asks of each day left. A plain calculation that
   informs the model and the person; it never blocks a placement.

   Minutes are real block lengths through week.rollup: actual time is not
   tracked, so "done" is the length of the finished blocks. A budget counts the
   blocks its own match names (manager ruling, design question 6); a budget
   named for a tag (work, health, life, private, rest) counts the blocks that
   carry it, so "at most 20h of work" reads every work block, and none the
   owner keeps apart from work (task 158). */

import { budgetSpecOf } from './planPrefs'
import { matchesPref } from './prefs'
import { spell } from './time'
import type { Block, Dow, PrefPayload, PrefSpec, Tag } from './types'
import { duration, isAllDay, rollup } from './week'

export type BudgetSpec = Extract<PrefSpec, { t: 'budget' }>

export interface BudgetLine {
  match: string
  unit: 'min' | 'count'
  spec: BudgetSpec
  /** finished: minutes, or sessions for a count budget */
  done: number
  /** on the week, finished or still open, in the same unit */
  planned: number
  /** still to place to reach the floor / the target; 0 when reached or unset */
  toFloor: number
  toTarget: number
  /** past the cap; 0 when within it or unset */
  overCap: number
  /** the days left in the week this budget is planned on, today included */
  daysLeft: number
  /** toFloor spread over daysLeft, rounded up to 5 min (minutes only); 0
      when nothing is left to place or no day is left */
  perDayNeededMin: number
  /** today and later days below the daily floor, with what each still needs */
  shortDays: { dayKey: string; needMin: number }[]
  /** the one-line reading, in the positive voice */
  line: string
}

const DOWS: Dow[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const WEEKDAYS: readonly Dow[] = ['mon', 'tue', 'wed', 'thu', 'fri']

/** "2026-06-09" → 'tue' */
export const dowOf = (dayKey: string): Dow => DOWS[new Date(`${dayKey}T12:00:00`).getDay()]

/** a span of minutes as people say it: "45 min", "2h", "4h 15m" */
export function spanText(min: number): string {
  const m = Math.max(0, Math.round(min))
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${h}h ${r}m` : `${h}h`
}

const sessions = (n: number) => `${n} session${n === 1 ? '' : 's'}`
const roundUp5 = (n: number) => Math.ceil(n / 5) * 5

/** the tag a budget's name is, if it is one: life is the private tag (#299) */
const TAG_NAMES = new Map<string, Tag>([
  ['work', 'work'],
  ['health', 'health'],
  ['life', 'private'],
  ['private', 'private'],
  ['rest', 'rest'],
])
export const budgetTag = (match: string): Tag | undefined =>
  TAG_NAMES.get(match.trim().toLowerCase())

/** the blocks a rule's match names: those that carry its tag when it names
    one, else those whose title it names */
export const countsFor = (match: string): ((b: Pick<Block, 'title' | 'tag'>) => boolean) => {
  const tag = budgetTag(match)
  return tag ? (b) => b.tag === tag : (b) => matchesPref(b.title, match)
}

/** minutes the match holds on one day (rolled, optional and all-day blocks
    stay out, as in week.rollup) */
export function minutesOn(blocks: readonly Block[], dayKey: string, match: string): number {
  const counts = countsFor(match)
  return blocks
    .filter(
      (b) =>
        b.dayKey === dayKey && b.status !== 'rolled' && !b.optional && !isAllDay(b) && counts(b)
    )
    .reduce((sum, b) => sum + duration(b), 0)
}

/** The ledger: one line per stated budget, in the rulebook's order.
    `weekDays` is the week's seven dayKeys; `todayKey` splits what is behind
    from what is still ahead. */
export function budgetLedger(
  blocks: readonly Block[],
  prefs: readonly PrefPayload[],
  weekDays: readonly string[],
  todayKey: string
): BudgetLine[] {
  /* a budget kept with words only is counted by its words (task 256) */
  return prefs.flatMap((p) => {
    const spec = p.kind === 'budget' ? budgetSpecOf(p) : undefined
    return spec ? [ledgerLine(blocks, p.match, spec, weekDays, todayKey)] : []
  })
}

export function ledgerLine(
  blocks: readonly Block[],
  match: string,
  spec: BudgetSpec,
  weekDays: readonly string[],
  todayKey: string
): BudgetLine {
  const r = rollup([...blocks], [...weekDays], countsFor(match))
  const count = spec.unit === 'count'
  const done = count ? r.done : r.doneMin
  const planned = count ? r.done + r.open : r.plannedMin
  const toFloor = spec.floor != null ? Math.max(0, spec.floor - planned) : 0
  const toTarget = spec.target != null ? Math.max(0, spec.target - planned) : 0
  const overCap = spec.cap != null ? Math.max(0, planned - spec.cap) : 0
  const onDays = spec.days?.length ? spec.days : null
  const ahead = weekDays.filter((d) => d >= todayKey)
  const daysLeft = ahead.filter((d) => !onDays || onDays.includes(dowOf(d))).length
  const perDayNeededMin = !count && toFloor > 0 && daysLeft > 0 ? roundUp5(toFloor / daysLeft) : 0
  const floorDays = onDays ?? WEEKDAYS
  const shortDays =
    spec.dailyFloorMin != null
      ? ahead
          .filter((d) => floorDays.includes(dowOf(d)))
          .map((dayKey) => ({
            dayKey,
            needMin: Math.max(0, spec.dailyFloorMin! - minutesOn(blocks, dayKey, match)),
          }))
          .filter((d) => d.needMin > 0)
      : []
  const line = ledgerText({
    match,
    spec,
    done,
    planned,
    toFloor,
    toTarget,
    overCap,
    daysLeft,
    perDayNeededMin,
    shortDays,
    todayKey,
  })
  return {
    match,
    unit: spec.unit,
    spec,
    done,
    planned,
    toFloor,
    toTarget,
    overCap,
    daysLeft,
    perDayNeededMin,
    shortDays,
    line,
  }
}

/* "personal time: 12h planned this week, 4h done — 9h more reaches your 21h
   floor, about 1h 50m a day over the 5 days left" */
function ledgerText(l: {
  match: string
  spec: BudgetSpec
  done: number
  planned: number
  toFloor: number
  toTarget: number
  overCap: number
  daysLeft: number
  perDayNeededMin: number
  shortDays: { dayKey: string; needMin: number }[]
  todayKey: string
}): string {
  const { spec } = l
  const amount = spec.unit === 'count' ? sessions : spanText
  const head =
    l.planned > 0
      ? `${l.match}: ${amount(l.planned)} planned this week${l.done > 0 ? `, ${amount(l.done)} done` : ''}`
      : `${l.match}: ready to plan this week`
  const tail: string[] = []
  if (l.toFloor > 0) {
    const spread =
      l.perDayNeededMin > 0
        ? `, about ${spanText(l.perDayNeededMin)} a day over the ${dayCount(l.daysLeft)} left`
        : spec.unit === 'count' && l.daysLeft > 0
          ? ` across the ${dayCount(l.daysLeft)} left`
          : ''
    tail.push(`${amount(l.toFloor)} more reaches your ${amount(spec.floor!)} floor${spread}`)
  } else if (spec.floor != null) tail.push(`your ${amount(spec.floor)} floor is covered`)
  if (spec.target != null && l.toFloor === 0)
    tail.push(
      l.toTarget > 0
        ? `${amount(l.toTarget)} more reaches your ${amount(spec.target)} target`
        : `your ${amount(spec.target)} target is covered`
    )
  if (spec.cap != null)
    tail.push(
      l.overCap > 0
        ? `${amount(l.overCap)} past your cap of ${amount(spec.cap)}; moving ${l.overCap === 1 && spec.unit === 'count' ? 'one' : 'some'} to next week brings it back within`
        : `within your cap of ${amount(spec.cap)}`
    )
  const today = l.shortDays.find((d) => d.dayKey === l.todayKey)
  const later = l.shortDays.filter((d) => d.dayKey !== l.todayKey).length
  if (spec.dailyFloorMin != null && (today || later)) {
    const daily = spanText(spec.dailyFloorMin)
    tail.push(
      today
        ? `today wants ${spanText(today.needMin)} more for your daily ${daily}${later ? `, and ${dayCount(later)} after it` : ''}`
        : `${dayCount(later)} ahead still want their daily ${daily}`
    )
  }
  return tail.length ? `${head} — ${tail.join('; ')}` : head
}

const dayCount = (n: number) => `${n === 1 ? 'one' : spell(n)} day${n === 1 ? '' : 's'}`

/** The week's standing for a match that has no budget yet: planned and done,
    with the words that would make it one. */
export function standingText(
  blocks: readonly Block[],
  match: string,
  weekDays: readonly string[]
): string {
  const r = rollup([...blocks], [...weekDays], countsFor(match))
  const say = `Say "at least 5h of ${match} a week" and I'll keep the week to it.`
  return r.plannedMin > 0
    ? `${match}: ${spanText(r.plannedMin)} planned this week${r.doneMin > 0 ? `, ${spanText(r.doneMin)} done` : ''}. ${say}`
    : `${match}: ready to plan this week. ${say}`
}

/** The budget a question names: "personal time" finds the personal time
    budget, and so does "personal". Null when no budget is about it. */
export function budgetFor(
  prefs: readonly PrefPayload[],
  about: string
): (PrefPayload & { spec: BudgetSpec }) | null {
  /* a budget kept with words only, with the spec its words hold (task 256) */
  const budgets = prefs.flatMap((p) => {
    const spec = p.kind === 'budget' ? budgetSpecOf(p) : undefined
    return spec ? [{ ...p, spec }] : []
  })
  return (
    budgets.find((p) => p.match.toLowerCase() === about.toLowerCase()) ??
    budgets.find((p) => matchesPref(p.match, about) || matchesPref(about, p.match)) ??
    null
  )
}
