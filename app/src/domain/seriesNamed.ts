/* Task 256 (7): the series the owner made ("team sync tuesdays 10:00"), as
   the answers about their rules name them. A series is blocks, not a rule:
   each one is said once, as blocks that repeat, from its blocks today on.
   Pure, and small: the spoken console and "what are my rules" both read it. */

import type { Rrule, Weekday } from './recurrence'
import { fmtTime, fromDayKey } from './time'
import type { Block } from './types'

const WEEK: readonly Weekday[] = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']
const LONG: Record<Weekday, string> = {
  MO: 'Monday',
  TU: 'Tuesday',
  WE: 'Wednesday',
  TH: 'Thursday',
  FR: 'Friday',
  SA: 'Saturday',
  SU: 'Sunday',
}
/** Date.getDay() order, Sunday first */
const BY_GET_DAY: readonly Weekday[] = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

const joined = (words: readonly string[]) =>
  words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : (words[0] ?? '')

/** "each Tuesday", "every other Monday and Thursday", "each weekday",
    "every day" */
function cadence(rule: Rrule, dayKey: string): string {
  const n = Math.max(1, Math.round(rule.interval) || 1)
  if (rule.freq === 'DAILY') return n > 1 ? `every ${n} days` : 'every day'
  const days = rule.byday?.length ? rule.byday : [BY_GET_DAY[fromDayKey(dayKey).getDay()]]
  const set = [...new Set(days)].sort((a, b) => WEEK.indexOf(a) - WEEK.indexOf(b))
  /* review n1: as the owner says them ("standup every weekday at 9") */
  if (n === 1 && set.length === 7) return 'every day'
  if (n === 1 && set.join() === 'MO,TU,WE,TH,FR') return 'each weekday'
  const names = joined(set.map((d) => LONG[d]))
  return n === 2
    ? `every other ${names}`
    : n > 2
      ? `each ${names}, every ${n} weeks`
      : `each ${names}`
}

/** One entry per series that still has a block today or later, in the order
    they next come: its name, its days and the time most of its blocks hold
    ("team sync each Tuesday at 10:00"). */
export function seriesNamed(blocks: readonly Block[], todayKey: string): string[] {
  const runs = new Map<string, Block[]>()
  for (const b of blocks) {
    if (b.recurringBlockId == null || !b.rrule || b.status === 'rolled' || b.dayKey < todayKey)
      continue
    runs.set(b.recurringBlockId, [...(runs.get(b.recurringBlockId) ?? []), b])
  }
  const named = [...runs.values()].map((run) => {
    const order = [...run].sort(
      (a, b) => a.dayKey.localeCompare(b.dayKey) || a.startMin - b.startMin
    )
    const next = order[0]
    const held = new Map<number, number>()
    for (const b of order) held.set(b.startMin, (held.get(b.startMin) ?? 0) + 1)
    let at = next.startMin
    for (const [min, count] of held) if (count > (held.get(at) ?? 0)) at = min
    const title = next.title.split('—')[0].trim()
    return { next, line: `${title} ${cadence(next.rrule!, next.dayKey)} at ${fmtTime(at)}` }
  })
  named.sort(
    (a, b) => a.next.dayKey.localeCompare(b.next.dayKey) || a.next.startMin - b.next.startMin
  )
  return [...new Set(named.map((x) => x.line))]
}
