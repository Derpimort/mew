/* The planning context (PLANNER slice 3, design 1.7) — pure. One read of what
   planning needs: the ranked priorities, the budget ledger for the week, and
   for each day asked about its calendar load and its fit. The model reads it
   through get_planning_context; the keyless floor answers "does today fit?"
   and "how is personal time this week?" from the same functions, so the two
   paths say the same thing. Read-only: nothing here changes the week. */

import { fitCheck, type FitPart, type FitReport, type ReadPrefs } from './fit'
import {
  budgetFor,
  budgetLedger,
  budgetTag,
  ledgerLine,
  spanText,
  standingText,
  type BudgetSpec,
} from './ledger'
import { budgetSpecOf, priorityLine } from './planPrefs'
import { plannableLabel } from './plannable'
import { addDaysKey, dayWord, fmtDow, fmtShortDate, fmtTime, fromDayKey, weekKeys } from './time'
import type { Block, PlannableHours, PrefPayload } from './types'
import { duration, isAllDay } from './week'

export interface PlanningInputs {
  blocks: readonly Block[]
  /** the applied standing rulebook */
  prefs: readonly PrefPayload[]
  todayKey: string
  /** the owner's plannable hours: the span a day is measured against */
  hours: PlannableHours
  /** minutes past midnight now: today's fit measures the rest of the day
      from it (see fitCheck); absent, today reads whole like any other day */
  nowMin?: number
  /** the planner's reading of the records (task 100), once it is loaded */
  read?: ReadPrefs
}

export interface DayLoad {
  dayKey: string
  /** calendar events on the day: how many, and the minutes they hold */
  calendarEvents: number
  calendarMin: number
  fit: FitReport
}

/** a day's calendar load and its fit */
export function dayLoad(inp: PlanningInputs, dayKey: string): DayLoad {
  const events = inp.blocks.filter(
    (b) =>
      b.dayKey === dayKey && !!b.external && b.status !== 'rolled' && !b.optional && !isAllDay(b)
  )
  return {
    dayKey,
    calendarEvents: events.length,
    calendarMin: events.reduce((n, b) => n + duration(b), 0),
    fit: fitCheck(
      inp.blocks,
      dayKey,
      inp.prefs,
      inp.hours,
      dayKey === inp.todayKey ? inp.nowMin : undefined,
      inp.read
    ),
  }
}

/** "wake, workout and breakfast" */
function listText(items: string[]): string {
  return items.length < 2
    ? (items[0] ?? '')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** One rule still to place, as the model reads it: its length, or its range;
    a skippable piece reads "up to" its longest. */
function partText(p: FitPart): string {
  if (p.minMin === p.maxMin) return `${p.match} ${spanText(p.minMin)}`
  if (p.minMin === 0) return `${p.match} up to ${spanText(p.maxMin)}`
  return `${p.match} ${spanText(p.minMin)}–${spanText(p.maxMin)}`
}

/** the parts in day order: by when each window opens, a budget's floor last */
function inDayOrder(parts: readonly FitPart[]): FitPart[] {
  return [...parts].sort((a, b) => (a.startMin ?? Infinity) - (b.startMin ?? Infinity))
}

/** "today" / "tomorrow" / "Thursday" / "Mon Jun 15" */
export function dayName(dayKey: string, todayKey: string): string {
  const w = dayWord(dayKey, todayKey)
  return w ? w[0].toUpperCase() + w.slice(1) : `${fmtDow(dayKey)} ${fmtShortDate(dayKey)}`
}

/** The keyless answer to "does today fit?": the fit, with the hours it is
    measured against. */
export function fitReply(inp: PlanningInputs, dayOffset: number): string {
  const dayKey = addDaysKey(inp.todayKey, dayOffset)
  const { fit } = dayLoad(inp, dayKey)
  const lead = `${dayName(dayKey, inp.todayKey)} ${fit.line}`
  /* today read with the clock measures the rest of the day, and says so */
  const measured =
    fit.fromMin > inp.hours.startMin
      ? `measured from now, ${fmtTime(fit.fromMin)}, to the end of your hours at ${fmtTime(inp.hours.endMin)}`
      : `measured against your hours, ${plannableLabel(inp.hours)}`
  const passed = fit.passed.length ? ` Already past today: ${listText(fit.passed)}.` : ''
  /* after the hours every rule has passed, so the reply names where the next
     plan lives (FitReport.passed still lists them) */
  if (fit.ended)
    return `Today's hours ended at ${fmtTime(inp.hours.endMin)}. Ask "will tomorrow fit?" to plan the next day.`
  return fit.parts.length || fit.passed.length
    ? `${lead} (${measured}).${passed}`
    : `${lead} (${measured}). Tell me the shape of your day, like "lunch between 11:00 and 13:30 for 45-60 min", and I'll weigh it in.`
}

/** The keyless answer to "how is personal time this week?" (one budget) or
    "how are my budgets?" (each one). */
export function budgetsReply(inp: PlanningInputs, about?: string): string {
  const week = weekKeys(fromDayKey(inp.todayKey))
  if (about) {
    const b = budgetFor(inp.prefs, about)
    return b
      ? `${cap(ledgerLine(inp.blocks, b.match, b.spec, week, inp.todayKey).line)}.`
      : cap(standingText(inp.blocks, about, week))
  }
  const lines = budgetLedger(inp.blocks, inp.prefs, week, inp.todayKey)
  return lines.length
    ? `Your budgets this week:\n${lines.map((l) => `• ${l.line}`).join('\n')}`
    : `Your week has its budgets still to set. Say "at least 21h of personal time a week" and I'll keep count.`
}

/** Task 102: the budgets reader's one tap, when a budget it read still asks
    for time this week. The tap says a week ask (domain/weekAsk.ts): the
    engine's offer of what the budgets still ask comes with its previews, and
    the pick places it. Null when each one is covered, or when the budget
    counts an area ("work"), which no one block is titled for. */
export function budgetsTap(
  inp: PlanningInputs,
  about?: string
): { label: string; reply: string } | null {
  const week = weekKeys(fromDayKey(inp.todayKey))
  const asks = (match: string, spec: BudgetSpec) => {
    if (budgetTag(match)) return false
    const l = ledgerLine(inp.blocks, match, spec, week, inp.todayKey)
    const short = l.toFloor > 0 || (spec.floor == null && l.toTarget > 0)
    return l.daysLeft > 0 && (short || l.shortDays.length > 0)
  }
  const label = 'plan the rest this week'
  if (about) {
    const b = budgetFor(inp.prefs, about)
    if (!b || !asks(b.match, b.spec)) return null
    /* a name the week ask reads as its own words: else every budget's */
    return /^[a-z][a-z\s'-]*$/i.test(b.match)
      ? { label, reply: `plan ${b.match} this week` }
      : { label, reply: 'plan my budgets this week' }
  }
  return inp.prefs.some((p) => {
    const spec = p.kind === 'budget' ? budgetSpecOf(p) : undefined // task 256
    return !!spec && asks(p.match, spec)
  })
    ? { label, reply: 'plan my budgets this week' }
    : null
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

/** What get_planning_context returns to the model: priorities, the ledger for
    the week of the first day, and each day's load and fit, with a closing line
    on how to use them. `span` days from `dayOffset`. */
export function planningContextText(inp: PlanningInputs, dayOffset: number, span: number): string {
  const first = addDaysKey(inp.todayKey, dayOffset)
  const out: string[] = []
  const ranked = priorityLine(inp.prefs)
  out.push(
    ranked
      ? `Priorities, in order: ${ranked}`
      : 'Priorities: none stated yet — weigh what the user asks for in this message.'
  )
  const ledger = budgetLedger(inp.blocks, inp.prefs, weekKeys(fromDayKey(first)), inp.todayKey)
  out.push(
    ledger.length
      ? `Budgets this week:\n${ledger.map((l) => `- ${l.line}`).join('\n')}`
      : 'Budgets: none stated yet.'
  )
  out.push(`Days, measured against the plannable hours ${plannableLabel(inp.hours)}:`)
  for (let i = 0; i < span; i++) {
    const d = dayLoad(inp, addDaysKey(first, i))
    const cal = d.calendarEvents
      ? `, ${d.calendarEvents} calendar event${d.calendarEvents === 1 ? '' : 's'} (${spanText(d.calendarMin)})`
      : ''
    const adds = d.fit.parts.length
      ? ` Rules still to place: ${inDayOrder(d.fit.parts).map(partText).join(', ')}.`
      : ''
    const passed = d.fit.passed.length ? ` Already past today: ${listText(d.fit.passed)}.` : ''
    /* today read with the clock: the rest of the day, from now */
    const from = d.fit.fromMin > inp.hours.startMin ? `, from ${fmtTime(d.fit.fromMin)}` : ''
    out.push(
      d.fit.ended
        ? `- ${dayName(d.dayKey, inp.todayKey)} (${d.dayKey}): its hours ended at ${fmtTime(inp.hours.endMin)}.`
        : `- ${dayName(d.dayKey, inp.todayKey)} (${d.dayKey})${from}: ${spanText(d.fit.heldMin)} held of ${spanText(d.fit.availableMin)}${cal}; it ${d.fit.line}.${adds}${passed}`
    )
  }
  out.push(
    'Use it to plan: when a day runs over at its maximums, shorten the flexible pieces of the lowest priority first; place toward each budget until its floor is covered. This read leaves the week as it is.'
  )
  return out.join('\n')
}
