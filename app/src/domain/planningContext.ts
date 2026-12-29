/* The planning context (PLANNER slice 3, design 1.7) — pure. One read of what
   planning needs: the ranked priorities, the budget ledger for the week, and
   for each day asked about its calendar load and its fit. The model reads it
   through get_planning_context; the keyless floor answers "does today fit?"
   and "how is personal time this week?" from the same functions, so the two
   paths say the same thing. Read-only: nothing here changes the week. */

import { fitCheck, type FitReport } from './fit'
import { budgetFor, budgetLedger, ledgerLine, spanText, standingText } from './ledger'
import { priorityLine } from './planPrefs'
import { plannableLabel } from './plannable'
import { addDaysKey, dayWord, fmtDow, fmtShortDate, fromDayKey, weekKeys } from './time'
import type { Block, PlannableHours, PrefPayload } from './types'
import { duration, isAllDay } from './week'

export interface PlanningInputs {
  blocks: readonly Block[]
  /** the applied standing rulebook */
  prefs: readonly PrefPayload[]
  todayKey: string
  /** the owner's plannable hours: the span a day is measured against */
  hours: PlannableHours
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
    fit: fitCheck(inp.blocks, dayKey, inp.prefs, inp.hours),
  }
}

/** "today" / "tomorrow" / "Thursday" / "Mon Jun 15" */
function dayName(dayKey: string, todayKey: string): string {
  const w = dayWord(dayKey, todayKey)
  return w ? w[0].toUpperCase() + w.slice(1) : `${fmtDow(dayKey)} ${fmtShortDate(dayKey)}`
}

/** The keyless answer to "does today fit?": the fit, with the hours it is
    measured against. */
export function fitReply(inp: PlanningInputs, dayOffset: number): string {
  const dayKey = addDaysKey(inp.todayKey, dayOffset)
  const { fit } = dayLoad(inp, dayKey)
  const lead = `${dayName(dayKey, inp.todayKey)} ${fit.line}`
  const measured = `measured against your hours, ${plannableLabel(inp.hours)}`
  return fit.parts.length
    ? `${lead} (${measured}).`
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
    : `Your week runs without budgets so far. Say "at least 21h of personal time a week" and I'll keep count.`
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
      ? `Priorities, first first: ${ranked}`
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
      ? ` Rules still to place: ${d.fit.parts
          .map((p) =>
            p.minMin === p.maxMin
              ? `${p.match} ${spanText(p.minMin)}`
              : `${p.match} ${spanText(p.minMin)}–${spanText(p.maxMin)}`
          )
          .join(', ')}.`
      : ''
    out.push(
      `- ${dayName(d.dayKey, inp.todayKey)} (${d.dayKey}): ${spanText(d.fit.heldMin)} held of ${spanText(d.fit.availableMin)}${cal}; it ${d.fit.line}.${adds}`
    )
  }
  out.push(
    'Use it to plan: when a day runs over at its maximums, shorten the flexible pieces of the lowest priority first; place toward each budget until its floor is covered. This read leaves the week as it is.'
  )
  return out.join('\n')
}
