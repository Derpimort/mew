/* The memory console (#330, gbrain Pillar 4) — "what I've picked up about
   you." One PURE presenter over LOCAL memory: the confirmed task rules
   (#327), your rhythm (insights bestBand + weekday load, #287), your standing
   rules, and what MEW is about to ask / what you told it not to learn. No
   brain, no key, no I/O — the store reads the locals and hands them in; the
   domain only shapes them. Two skins over this ONE data: the Settings console
   and the keyless "what do you know about me?" reply (consoleSummary), so the
   two can never drift — the #287 `claim` traceability discipline, extended to
   every section. Positive voice by law: rules are what I've picked up, never
   failures.

   The rhythm section renders what insights computes (bestBand + weekday load)
   plus the (band × task-type) energyProfile (#321, shipped in v0.6), one row
   per task type with a demonstrated rhythm, all from local memory (#15). */

import { prefKey } from './prefMerge'
import { normTitle, type Insights } from './insights'
import {
  candidateToRule,
  confirmedRulesFrom,
  detectTaskRules,
  dismissedMatchesFrom,
  offerPhrase,
  ruleLabel,
  taskRuleCovered,
} from './learn'
import type { LearnedRule } from './prefs'
import type { MemoryEvent, PrefPayload } from './types'
import { ENERGY_BANDS, type EnergyProfile, type FocusClass } from './energy'
import { prefValueText, prioritiesFrom, rankIn, saysOnce } from './planPrefs'

export const MEMORY_CONSOLE_TITLE = "what i've picked up about you"

/** A confirmed task rule, ready to render and edit/forget. `rule` carries the
    full shape for the edit/forget payloads; `support` is the number of your own
    completions behind it — the traceable source the `claim` cites. */
export interface TaskRuleView {
  match: string
  title: string
  /** the rule as one line: "90 min of deep work, mornings" */
  label: string
  support: number
  /** the source, spoken: "learned from 5 times you did it" */
  claim: string
  rule: LearnedRule
}

/** One rhythm claim, each tracing to the source it stands on: an Insights
    field, or the energyProfile (#321) for the band × task-type rows. */
export interface RhythmRow {
  label: string
  value: string
  claim: keyof Insights | 'energyProfile'
}

/** A stated standing rule, editable/removable in one place. */
export interface StandingRuleView {
  match: string
  value: string
  stated: string
  pref: PrefPayload
  /** #71: this rule applies from the brain alone (told on another device, or
      seeded there) — shown with a quiet source mark, forgettable like any other.
      Present only when true, so a local-only console is byte-identical. */
  fromBrain?: true
  /** A priority the rulebook does not rank; its row says it stays a note. */
  unranked?: true
}

/** A pattern MEW is about to ask about — the next learn-offer, shown before
    it interrupts. `rule` is the confirm payload; `support` traces it. */
export interface PendingOfferView {
  match: string
  offer: string
  support: number
  rule: LearnedRule
}

/** A priority, in rank order (PLANNER slice 2): `rank` is its place in the
    list as the owner sees it. */
export interface PriorityView {
  rank: number
  match: string
  pref: PrefPayload
  fromBrain?: true
}

/** A weekly budget (PLANNER slice 2); `line` is the budget in words. */
export interface BudgetView {
  match: string
  line: string
  pref: PrefPayload
  fromBrain?: true
}

/** A shape of the day (PLANNER slice 2): a fixed point, a flexible length,
    time held for several uses, or a when → then habit. */
export interface ShapeView {
  kind: 'anchor' | 'flex' | 'float' | 'if-then'
  match: string
  line: string
  pref: PrefPayload
  fromBrain?: true
}

export interface MemoryConsoleData {
  title: string
  taskRules: TaskRuleView[]
  rhythm: RhythmRow[]
  standingRules: StandingRuleView[]
  /** the planner's rules (PLANNER slice 2), also listed in standingRules so
      each is editable and forgettable today; memoryConsole always fills them.
      reorderPriorities (store) takes the list back in a new order. */
  priorities?: PriorityView[]
  budgets?: BudgetView[]
  shapes?: ShapeView[]
  /** task 256: the series the owner made, blocks that repeat, each in words
      (seriesNamed). Only the spoken console carries them: the keyless reply
      adds them to this data (adapters/model/rules.ts), so the Settings card
      shows no series row and seriesNamed stays off the app's main chunk */
  series?: string[]
  pending: PendingOfferView[]
  /** matches on the won't-learn list (dismissed offers + forgotten rules),
      each re-enablable */
  dismissed: string[]
  /** genuinely nothing yet — the UI shows one kind line instead of empty rows */
  empty: boolean
}

export interface ConsoleInputs {
  events: readonly MemoryEvent[]
  /** the APPLIED standing rulebook (#71): exactly what the planners read —
      local memory merged with the brain's list when a brain answered. With the
      brain off it is local memory alone, byte-identical to before. */
  prefs: readonly PrefPayload[]
  /** prefKeys of the rules in `prefs` that come from the brain alone
      (prefMerge.brainOnlyPrefKeys); absent/empty → no row is marked */
  brainOnly?: ReadonlySet<string>
  insights: Insights
  /** the (band × task-type) profile from local memory, or null under its data
      floor. Optional: absent reads as no profile, so the rhythm keeps its two rows */
  energy?: EnergyProfile | null
}

/** how many completions formed a rule — its match IS a normTitle key, so this
    counts the same events detectTaskRules grouped. The number the claim cites. */
function supportFor(events: readonly MemoryEvent[], match: string): number {
  let n = 0
  for (const e of events) if (e.kind === 'completed' && e.title && normTitle(e.title) === match) n++
  return n
}

/** A confirmed rule's display title — the words from when it was confirmed
    (before the em-dash provenance), else the match key. */
function ruleTitle(rule: LearnedRule): string {
  const fromStated = rule.stated?.split('—')[0].trim()
  return fromStated || rule.match
}

export function memoryConsole(input: ConsoleInputs): MemoryConsoleData {
  const { events, prefs, insights, energy, brainOnly } = input

  const rules = confirmedRulesFrom(events)
  const taskRules: TaskRuleView[] = rules.map((rule) => {
    const support = supportFor(events, rule.match)
    return {
      match: rule.match,
      title: ruleTitle(rule),
      label: ruleLabel(rule),
      support,
      claim:
        support > 0
          ? `learned from ${support} time${support === 1 ? '' : 's'} you did it`
          : 'a rule you confirmed',
      rule,
    }
  })

  /* rhythm — what insights already computes (bestBand + weekday load). The
     kind reading of weekdayLoad is the LIGHTEST day (room to breathe), mirroring
     the insights card. #321's band×task-type profile appends here later. */
  const rhythm: RhythmRow[] = []
  if (insights.bestBand) {
    rhythm.push({
      label: 'your best hours',
      value: `${insights.bestBand.label} hold — ${insights.bestBand.completed}/${insights.bestBand.attempted} finished there`,
      claim: 'bestBand',
    })
  }
  const load = insights.weekdayLoad.filter((w) => w.avgPlannedH > 0)
  if (load.length >= 3) {
    const lightest = [...load].sort((a, b) => a.avgPlannedH - b.avgPlannedH)[0]
    rhythm.push({
      label: 'your kindest day',
      value: `${lightest.name} run lightest — about ${lightest.avgPlannedH}h, room to breathe`,
      claim: 'weekdayLoad',
    })
  }

  /* #15: the energy profile's rows, one per task type with at least one band
     past its per-cell floor, listing where that kind of work gets finished
     (highest rate first, up to three bands). A band with too few outcomes to
     claim stays out; nothing past the floor → no row. */
  if (energy) {
    const KIND: Record<FocusClass, string> = {
      deep: 'your deep work',
      admin: 'your admin',
      health: 'your health blocks',
    }
    for (const cls of ['deep', 'admin', 'health'] as const) {
      const seen = ENERGY_BANDS.map((b) => ({ label: b.label, cell: energy.cells[b.band][cls] }))
        .filter((x) => x.cell.rate != null)
        .sort((a, b) => b.cell.rate! - a.cell.rate! || b.cell.attempted - a.cell.attempted)
        .slice(0, 3)
      if (!seen.length) continue
      rhythm.push({
        label: KIND[cls],
        value: seen
          .map((x) => `${x.label} ${x.cell.completed}/${x.cell.attempted} finished`)
          .join(' · '),
        claim: 'energyProfile',
      })
    }
  }

  const brainMark = (p: PrefPayload) =>
    brainOnly?.has(prefKey(p)) ? { fromBrain: true as const } : {}
  /* PLANNER 8 round 3: the priorities read as one run in rank order, 1 first,
     where the first of them sits; every other rule keeps its place (newest
     first, as the rulebook comes) */
  const ranked = prioritiesFrom(prefs)
  const firstRanked = prefs.findIndex((p) => ranked.includes(p))
  const unranked = prefs.filter((p) => !ranked.includes(p))
  const listed =
    firstRanked < 0
      ? prefs
      : [...unranked.slice(0, firstRanked), ...ranked, ...unranked.slice(firstRanked)]
  const standingRules: StandingRuleView[] = listed.map((p) => ({
    match: p.match,
    value: prefValueText(p),
    stated: p.stated,
    pref: p,
    ...(p.kind === 'priority' && rankIn(p, prefs) == null ? { unranked: true as const } : {}),
    ...brainMark(p),
  }))
  /* PLANNER slice 2: the planner's rules, grouped for the console's sections */
  const priorities: PriorityView[] = ranked.map((p, i) => ({
    rank: i + 1,
    match: p.match,
    pref: p,
    ...brainMark(p),
  }))
  const budgets: BudgetView[] = prefs
    .filter((p) => p.kind === 'budget')
    .map((p) => ({ match: p.match, line: prefValueText(p), pref: p, ...brainMark(p) }))
  const shapes: ShapeView[] = prefs
    .filter((p): p is PrefPayload & { kind: ShapeView['kind'] } =>
      ['anchor', 'flex', 'float', 'if-then'].includes(p.kind)
    )
    .map((p) => ({
      kind: p.kind,
      match: p.match,
      line: prefValueText(p),
      pref: p,
      ...brainMark(p),
    }))

  /* pending — the next candidates the learn pass would offer (already covered
     rules/prefs skipped, dismissed skipped), shown before they interrupt. */
  const covered = taskRuleCovered(rules, prefs)
  const dismissed = dismissedMatchesFrom(events)
  const pending: PendingOfferView[] = detectTaskRules(events, covered, dismissed)
    .slice(0, 3)
    .map((c) => ({
      match: c.match,
      offer: offerPhrase(c),
      support: c.support,
      rule: candidateToRule(c),
    }))

  const empty =
    taskRules.length === 0 &&
    rhythm.length === 0 &&
    standingRules.length === 0 &&
    pending.length === 0 &&
    dismissed.length === 0

  return {
    title: MEMORY_CONSOLE_TITLE,
    taskRules,
    rhythm,
    standingRules,
    priorities,
    budgets,
    shapes,
    pending,
    dismissed,
    empty,
  }
}

/** Where a standing rule came from, as the console says it: the brain, the
    owner's own words, or (PLANNER slice 8) a pattern in what they do that
    they confirmed with a tap. */
export function ruleSource(r: Pick<StandingRuleView, 'fromBrain' | 'pref'>): string {
  if (r.fromBrain) return 'from your brain'
  return r.pref.source === 'observed' ? 'from what you do' : 'you told me'
}

/** The kind line shown (and spoken) when there's genuinely nothing yet. */
export const CONSOLE_EMPTY_LINE = "still getting to know you — I'll pick things up as we go."

/** The console as plain lines — the keyless "what do you know about me?" reply
    renders exactly this (one presenter, two skins, so the reply and the card
    can never disagree — parity by construction). Positive voice throughout. */
export function consoleSummary(data: MemoryConsoleData): string[] {
  if (data.empty) return [CONSOLE_EMPTY_LINE]
  const lines: string[] = [data.title]
  for (const r of data.taskRules) lines.push(`• ${r.title}: ${r.label} (${r.claim})`)
  for (const r of data.rhythm) lines.push(`• ${r.label}: ${r.value}`)
  for (const r of data.standingRules)
    lines.push(`• ${ruleSource(r)}: ${saysOnce(r.pref) ? r.match : `${r.match} → ${r.value}`}`)
  /* task 256: a series is blocks, not a rule, said once as such */
  if (data.series?.length) lines.push(`• repeating blocks: ${data.series.join(' · ')}`)
  if (data.pending.length)
    lines.push(`about to ask about: ${data.pending.map((p) => p.match).join(', ')}`)
  if (data.dismissed.length) lines.push(`not learning (your call): ${data.dismissed.join(', ')}`)
  return lines
}
