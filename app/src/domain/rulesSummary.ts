/* Task 107: "what are my rules" answered from the standing rulebook, each
   rule worded as the memory console words it ("paperwork → starts 20:30"),
   grouped: priorities, fixed times, flexible pieces, budgets, floats, the
   rest, then the rules MEW learned and the owner confirmed. Pure; it rides
   the keyless floor's chunk. */

import { prefLine, priorityLine } from './planPrefs'
import type { PrefKind, PrefPayload } from './types'

/** where in the day a rule sits, for the order of its group */
function clockOf(p: PrefPayload): number {
  const s = p.spec
  if (s?.t === 'anchor') return s.atMin
  if (s?.t === 'flex') return s.earliestStartMin
  if (s?.t === 'float') return s.startMin
  const m = p.value.match(/(\d{1,2}):(\d{2})/)
  return m ? Number(m[1]) * 60 + Number(m[2]) : 24 * 60
}

const GROUPS: { head: string; kinds: PrefKind[]; byClock: boolean }[] = [
  { head: 'Fixed times', kinds: ['time-default', 'anchor'], byClock: true },
  { head: 'Flexible pieces', kinds: ['flex'], byClock: true },
  { head: 'Budgets', kinds: ['budget'], byClock: false },
  { head: 'Floats', kinds: ['float'], byClock: true },
  {
    head: 'Also',
    kinds: ['duration-default', 'ordering', 'flexibility', 'if-then', 'fact'],
    byClock: false,
  },
]

/** The rules as lines, a heading and one line per group that holds any;
    none when the rulebook is empty. `series`: the series the owner made,
    blocks that repeat (seriesNamed, task 256), in one line after the rules.
    `learned`: the rules MEW learned and the owner confirmed, as the memory
    console names them, last. */
export function rulesLines(
  prefs: readonly PrefPayload[],
  learned: readonly { title: string; label: string }[] = [],
  series: readonly string[] = []
): string[] {
  if (!prefs.length && !learned.length && !series.length) return []
  const out = ['Your rules, by kind:']
  const ranked = priorityLine(prefs)
  if (ranked) out.push(`Priorities: ${ranked}`)
  for (const g of GROUPS) {
    const of = prefs.filter((p) => g.kinds.includes(p.kind))
    const ordered = g.byClock ? [...of].sort((a, b) => clockOf(a) - clockOf(b)) : of
    if (ordered.length) out.push(`${g.head}: ${ordered.map((p) => prefLine(p)).join(' · ')}`)
  }
  if (series.length) out.push(`Repeating blocks: ${series.join(' · ')}`)
  if (learned.length)
    out.push(`Learned and confirmed: ${learned.map((r) => `${r.title} → ${r.label}`).join(' · ')}`)
  return out
}
