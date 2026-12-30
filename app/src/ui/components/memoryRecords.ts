/* MEMORY S6: where memory is kept, as the memory console shows it. Pure,
   so the console's markup test and Settings read the same words. */

import { confirmedRulesFrom, ruleLabel } from '../../domain/learn'
import { prefKey } from '../../domain/prefMerge'
import { prefValueText } from '../../domain/planPrefs'
import type { LearnedRule } from '../../domain/prefs'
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
      /* a count only when there is one */
      ...(waiting > 0
        ? {
            copy: `Saved here, ${waiting} change${waiting === 1 ? '' : 's'} waiting for your brain.`,
            chip: { label: `${waiting} waiting`, tone: 'gold' as const },
          }
        : {
            copy: 'Saved here. Your brain picks it up as soon as it answers.',
            chip: null,
          }),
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

/** A rule a delete in the brain let go here: when, and the rows it had
    (MEMORY S4 keeps them in the ledger; syncStore's KeptRule). */
export interface KeptRuleRows {
  /** refId of the rule (the ledger's KeptRule carries it) */
  ref?: string
  at: number
  rows: readonly MemoryEvent[]
}

/** The won't-learn list as the owner made it. A delete in the brain retires a
    learned rule here with a dismissal of its own, marked `letGo` (the row
    carries it into a backup; a row made before the mark is known by the
    ledger's let-go time); that rule is listed once, under "let go", never as
    the owner's call. A bring-back or "let me learn it" removes that
    dismissal, so there is at most one per rule. */
export function ownDismissals(
  dismissed: readonly string[],
  kept: readonly KeptRuleRows[],
  memory: readonly MemoryEvent[]
): string[] {
  const letGoAt = new Map<string, number>()
  for (const k of kept)
    if (k.ref?.startsWith('learned_rule:')) letGoAt.set(k.ref.slice('learned_rule:'.length), k.at)
  return dismissed.filter((m) =>
    memory.some(
      (e) =>
        e.kind === 'dismissed_rule' && e.rule?.match === m && !e.letGo && e.ts !== letGoAt.get(m)
    )
  )
}

/** Where focus goes once a bring-back takes its row away: the next "bring it
    back", or after the last one the rule's own row, else the card heading,
    scrolled to the middle of the view; never the page body. */
export function focusAfterBringBack(
  card: Pick<ParentNode, 'querySelectorAll' | 'querySelector'>,
  match: string,
  index: number
): void {
  const buttons = [...card.querySelectorAll<HTMLElement>('[data-claim="kept"] button')]
  const next = buttons[Math.min(index, buttons.length - 1)]
  if (next) {
    next.focus()
    return
  }
  const rows = [...card.querySelectorAll<HTMLElement>('[data-match]')]
  const target =
    rows.find((el) => el.dataset.match === match) ?? card.querySelector<HTMLElement>('h2')
  if (!target) return
  /* the section above it has just gone: the rule comes to the middle of the
     view, with its list's label and its whole focus ring in sight */
  target.focus({ preventScroll: true })
  target.scrollIntoView({ block: 'center' })
}

/** A rule the console offers back: let go by a delete in the brain in the
    last 30 days, and not told or confirmed again since. */
export interface KeptRuleView {
  /** a standing rule, as it last stood */
  pref?: PrefPayload
  /** a learned rule, as it last stood */
  rule?: LearnedRule
  match: string
  value: string
  /** when it was let go */
  at: number
  /** "let go today", "let go 3 days ago" */
  when: string
}

/** The rules the console offers back, newest first. */
export function keptRules(
  kept: readonly KeptRuleRows[],
  memory: readonly MemoryEvent[],
  now: number
): KeptRuleView[] {
  /* what holds now: the newest standing-rule row per rule, and every match
     with a learned rule */
  const newest = new Map<string, MemoryEvent>()
  for (const e of memory)
    if ((e.kind === 'preference' || e.kind === 'forgotten_pref') && e.pref) {
      const was = newest.get(prefKey(e.pref))
      if (!was || e.ts >= was.ts) newest.set(prefKey(e.pref), e)
    }
  const learned = new Set(confirmedRulesFrom(memory).map((r) => r.match))
  const views: KeptRuleView[] = []
  for (const k of kept) {
    if (now - k.at > KEPT_FOR_MS) continue
    const last = (kind: MemoryEvent['kind']) =>
      k.rows
        .filter((e) => e.kind === kind)
        .reduce<MemoryEvent | null>((a, e) => (!a || e.ts >= a.ts ? e : a), null)
    const days = Math.max(0, Math.floor((now - k.at) / 86_400_000))
    const when = days === 0 ? 'let go today' : `let go ${days} day${days === 1 ? '' : 's'} ago`
    const pref = last('preference')?.pref
    const rule = last('learned_rule')?.rule
    if (pref) {
      if (newest.get(prefKey(pref))?.kind === 'preference') continue
      views.push({ pref, match: pref.match, value: prefValueText(pref), at: k.at, when })
    } else if (rule) {
      if (learned.has(rule.match)) continue
      views.push({ rule, match: rule.match, value: ruleLabel(rule), at: k.at, when })
    }
  }
  return views.sort((a, b) => b.at - a.at)
}
