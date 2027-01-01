/* Task 100: the standing times the owner taught, as the planner reads them.
   Pure, and loaded with the day planner (dayProposal re-exports what the
   store reads), so none of it rides in the main chunk. */

import { normTitle } from './insights'
import { workThing } from './parseWords'
import { isWorkStop } from './plannerTerms'
import { budgetSpecOf } from './planPrefs'
import { matchesPref, parseDurationValue, parseTimeValue } from './prefs'
import { addDaysKey, dayKey as keyOf, fmtTime, fromDayKey, mondayOf } from './time'
import type { Block, Dow, PrefPayload, PrefSpec } from './types'

const STAYS_PUT = /stays|never moves/i
const DOWS: Dow[] = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
type BudgetSpec = Extract<PrefSpec, { t: 'budget' }>

/** The weight the owner gave a thing (ruling 4386): it is in their
    priorities, they said it stays put, or it has a budget. A taught time with
    a length becomes a standing time only with one of these; without, it stays
    the default for the next time that thing is placed. `work` is a work
    thing (`workThing`: the owner's area for it, else its root tag). */
export interface Weight {
  priority: boolean
  stays: boolean
  budget: BudgetSpec | null
  work: boolean
}

export function weightOf(match: string, prefs: readonly PrefPayload[]): Weight | null {
  const same = (p: PrefPayload) => normTitle(p.match) === normTitle(match)
  const ranked = prefs.find((x) => same(x) && (x.kind === 'priority' || x.spec?.t === 'priority'))
  const stays = prefs.some((x) => x.kind === 'flexibility' && same(x) && STAYS_PUT.test(x.value))
  /* a budget kept with words only counts by its words (task 256) */
  const budget =
    prefs.map((x) => (same(x) ? budgetSpecOf(x) : undefined)).find((b) => b != null) ?? null
  if (!ranked && !stays && !budget) return null
  return { priority: !!ranked, stays, budget, work: workThing(match, prefs) }
}

/** The week's goal of a budget: its target, else its floor, else its cap. */
export const goalOf = (b: BudgetSpec) => b.target ?? b.floor ?? b.cap ?? null

/** Whether a standing time is on `day` (ruling 4386): a budget's days bound
    it, and its count once the week's other days hold that many; a work thing
    is on Monday to Friday; a life thing is on every day. */
export function standsOn(
  match: string,
  w: Weight,
  day: { dayKey: string; blocks: readonly Block[] }
): boolean {
  const dow = DOWS[fromDayKey(day.dayKey).getDay()]
  const named = w.budget?.days?.length ? w.budget.days : null
  if (named ? !named.includes(dow) : w.work && (dow === 'sat' || dow === 'sun')) return false
  const goal = w.budget ? goalOf(w.budget) : null
  if (goal == null) return true
  const mon = keyOf(mondayOf(fromDayKey(day.dayKey)))
  const sun = addDaysKey(mon, 6)
  const held = day.blocks.filter(
    (b) =>
      b.dayKey >= mon &&
      b.dayKey <= sun &&
      b.dayKey !== day.dayKey &&
      b.status !== 'rolled' &&
      matchesPref(b.title, match)
  )
  const got =
    w.budget?.unit === 'count' ? held.length : held.reduce((n, b) => n + (b.endMin - b.startMin), 0)
  return got < goal
}

/** The owner's records as the planner reads them (task 100). A time the
    owner calls "always" ("fitness starts 05:45") with a length of the same
    match ("60m") is a standing time, an anchor at that time, when they gave
    the thing weight (`weightOf`): kept exactly when they said it stays put,
    within 15 minutes otherwise, and on the days `standsOn` gives for `day`.
    "work stop" alone is the work-stop anchor. The proposal and the fit check
    read the records as one this way, so nothing stored changes and forgetting
    one record lets the anchor go. A structured anchor for the same match (the
    model writes one) wins, except for the work stop: taught in both forms,
    the newer one holds (task 252). */
export function asPlannerPrefs(
  prefs: readonly PrefPayload[],
  day?: { dayKey: string; blocks: readonly Block[] }
): PrefPayload[] {
  const same = (p: PrefPayload, match: string) => normTitle(p.match) === normTitle(match)
  return prefs.map((p) => {
    const atMin = p.kind === 'time-default' && !p.spec ? parseTimeValue(p.value) : null
    if (atMin == null) return p
    /* the work stop is an anchor in either form; taught in both, the newer
       holds, read first in the rulebook's order (workStopMin, task 252) */
    if (isWorkStop(p.match)) return { ...p, spec: { t: 'anchor', atMin, toleranceMin: 0 } }
    if (prefs.some((x) => x.spec?.t === 'anchor' && same(x, p.match))) return p
    const len = prefs.find((x) => x.kind === 'duration-default' && same(x, p.match))
    const durationMin = len ? parseDurationValue(len.value) : null
    const w = durationMin ? weightOf(p.match, prefs) : null
    if (!durationMin || !w || (day && !standsOn(p.match, w, day))) return p
    return {
      ...p,
      spec: { t: 'anchor', atMin, durationMin, toleranceMin: w.stays ? 0 : 15 },
    }
  })
}

/** The standing times a rulebook makes, by match: the time, and the days
    they stand on, as the receipts say them. */
export type StandingTimes = Map<string, { match: string; at: string; days: string }>

export function standingTimes(prefs: readonly PrefPayload[]): StandingTimes {
  const out: StandingTimes = new Map()
  for (const p of asPlannerPrefs(prefs)) {
    const w = p.kind === 'time-default' && p.spec?.t === 'anchor' ? weightOf(p.match, prefs) : null
    if (w && p.spec?.t === 'anchor')
      out.set(p.match.trim().toLowerCase(), {
        match: p.match,
        at: fmtTime(p.spec.atMin),
        days: w.budget ? 'on the days its budget asks' : w.work ? 'on your work days' : 'each day',
      })
  }
  return out
}

/** What a rule change did to the standing times, for its receipt (round of
    #298, check 4): one that begins, and one that ends. Blocks already placed
    stay where they are either way. */
export function standingChange(before: StandingTimes, after: StandingTimes): string {
  const cap = (t: string) => `${t.charAt(0).toUpperCase()}${t.slice(1)}`
  const began = [...after].filter(([k]) => !before.has(k)).map(([, v]) => v)
  const ended = [...before].filter(([k]) => !after.has(k)).map(([, v]) => v)
  return `${began.map((x) => ` So I hold ${x.at} for ${x.match} ${x.days}.`).join('')}${ended
    .map(
      (x) =>
        ` ${cap(x.match)} is off its ${x.at} ${x.days} now; the blocks already placed stay where they are.`
    )
    .join('')}`
}

/** The line that says why a standing time is held (ruling 4386), true first:
    the budget when one bounds the days, else the priority, else "stays put". */
export function standingLine(match: string, atMin: number, w: Weight): string {
  const at = fmtTime(atMin)
  const each = w.work ? 'on your work days' : 'each day'
  if (w.budget) {
    const goal = goalOf(w.budget)
    const amount =
      goal == null
        ? null
        : w.budget.unit === 'count'
          ? `${goal}`
          : `${Math.round((goal / 60) * 10) / 10}h`
    const days = w.budget.days?.length
      ? w.budget.days.join(', ').replace(/, ([a-z]+)$/, ' and $1')
      : null
    return days
      ? `${match} has a budget for ${days}, so I hold ${at} for it on those days`
      : `${match} has a budget${amount ? ` of ${amount} a week` : ''}, so I hold ${at} for it ${each}${amount ? ` until the week holds ${amount}` : ''}`
  }
  return w.priority
    ? `${match} is in your priorities, so I hold ${at} for it ${each}`
    : `you said ${match} stays put, so I hold ${at} for it ${each}`
}
