/* "does my week fit?" answered for the week (task 101 item 5), keyless. Pure;
   it rides the planner chunk (dayProposal re-exports it), and reads each day
   the way the day check does (planningContext's dayLoad). */

import { budgetLedger } from './ledger'
import { dayLoad, dayName, ownBlocks, type PlanningInputs } from './planningContext'
import { fmtTime, fromDayKey, weekKeys } from './time'

/** The keyless answer to "does my week fit?" (task 101 item 5): each day from
    today to Sunday, its fit as the day check reads it, then the budgets still
    short of their floor. */
export function weekFitReply(inp: PlanningInputs): string {
  const week = weekKeys(fromDayKey(inp.todayKey))
  const days = week.filter((d) => d >= inp.todayKey).map((d) => dayLoad(inp, d))
  const out = [`This week, from ${days.length > 1 ? 'today to Sunday' : 'today, Sunday'}:`]
  for (const { dayKey, fit } of days) {
    const from = fit.fromMin > inp.hours.startMin ? `, from ${fmtTime(fit.fromMin)},` : ''
    out.push(
      fit.ended
        ? `• ${dayName(dayKey, inp.todayKey)}: its hours ended at ${fmtTime(inp.hours.endMin)}.`
        : `• ${dayName(dayKey, inp.todayKey)}${from} ${fit.line}.`
    )
  }
  /* task 87 (review M1): the floors read the owner's week */
  const short = budgetLedger(ownBlocks(inp), inp.prefs, week, inp.todayKey).filter(
    (l) => l.toFloor > 0
  )
  if (short.length)
    out.push('Still short of their floor this week:', ...short.map((l) => `• ${l.line}`))
  else if (inp.prefs.some((p) => p.kind === 'budget'))
    out.push('Every budget has its floor planned this week.')
  return out.join('\n')
}
