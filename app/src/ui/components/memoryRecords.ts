/* MEMORY S6: where memory is kept, as the memory console shows it. Pure,
   so the console's markup test and Settings read the same words. */

import { prefKey } from '../../domain/prefMerge'
import { prefValueText } from '../../domain/planPrefs'
import type { MemoryEvent, PrefPayload } from '../../domain/types'
import type { BrainRecordsStatus } from '../../state/brainSync'

/** MEMORY S6: where memory is kept, as the console shows it. */
export interface RecordsView {
  on: boolean
  /** off: kept on this device; starting: moving into the brain; kept: the
      brain keeps it; waiting: saved here, changes on their way; read-only: a
      newer MEW moved the brain on */
  phase: 'off' | 'starting' | 'kept' | 'waiting' | 'read-only'
  copy: string
  chip: { label: string; tone: 'teal' | 'ice' | 'gold' } | null
}

/** Where memory is kept: the switch, whether a brain answers, and what the
    outbox last reported (null before it has). Positive words throughout. */
export function recordsView(
  on: boolean,
  brainOn: boolean,
  status: BrainRecordsStatus | null
): RecordsView {
  if (!on)
    return {
      on,
      phase: 'off',
      copy: 'Kept on this device. Switch on and your brain keeps it, with every change saved here first.',
      chip: null,
    }
  if (status?.phase === 'read-only')
    return {
      on,
      phase: 'read-only',
      copy: 'Your brain holds memory from a newer MEW, so I keep it here until this app updates.',
      chip: { label: 'kept here', tone: 'gold' },
    }
  const waiting = status?.waiting ?? 0
  if (!brainOn || (status?.phase === 'kept' && waiting > 0))
    return {
      on,
      phase: 'waiting',
      copy: `Saved here, ${waiting} change${waiting === 1 ? '' : 's'} waiting for your brain.`,
      chip: { label: `${waiting} waiting`, tone: 'gold' },
    }
  if (status?.phase !== 'kept')
    return {
      on,
      phase: 'starting',
      copy: 'Moving into your brain. Everything stays here meanwhile, and the move picks up where it left off.',
      chip: { label: 'starting', tone: 'ice' },
    }
  return {
    on,
    phase: 'kept',
    copy: 'Kept in your brain. Every change is saved here first and reaches it as soon as it answers.',
    chip: { label: 'kept in your brain', tone: 'teal' },
  }
}

/** How long the console offers a rule back after it is let go. */
export const KEPT_FOR_MS = 30 * 86_400_000

/** A standing rule let go in the last 30 days whose copy this device still
    holds (a page deleted in the brain lets the rule go and keeps the copy). */
export interface KeptRuleView {
  pref: PrefPayload
  match: string
  value: string
  /** when it was let go */
  at: number
  /** "let go today", "let go 3 days ago" */
  when: string
}

/** The rules the console offers back, newest first: each one's newest row is
    a let-go from the last 30 days, and the rule as it last stood is still
    here. A rule told again since is live, so it is not listed. */
export function keptRules(memory: readonly MemoryEvent[], now: number): KeptRuleView[] {
  const newest = new Map<string, MemoryEvent>()
  const copy = new Map<string, MemoryEvent>()
  for (const e of memory) {
    if ((e.kind !== 'preference' && e.kind !== 'forgotten_pref') || !e.pref) continue
    const key = prefKey(e.pref)
    const was = newest.get(key)
    if (!was || e.ts >= was.ts) newest.set(key, e)
    const had = copy.get(key)
    if (e.kind === 'preference' && (!had || e.ts >= had.ts)) copy.set(key, e)
  }
  const kept: KeptRuleView[] = []
  for (const [key, e] of newest) {
    const rule = copy.get(key)?.pref
    if (e.kind !== 'forgotten_pref' || !rule || now - e.ts > KEPT_FOR_MS) continue
    const days = Math.max(0, Math.floor((now - e.ts) / 86_400_000))
    kept.push({
      pref: rule,
      match: rule.match,
      value: prefValueText(rule),
      at: e.ts,
      when: days === 0 ? 'let go today' : `let go ${days} day${days === 1 ? '' : 's'} ago`,
    })
  }
  return kept.sort((a, b) => b.at - a.at)
}
