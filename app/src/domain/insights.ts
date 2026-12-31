/* Local pattern analyses — computed on-device from the append-only memory,
   zero brain I/O (vision: "Grow with it"). Pure functions; every insight
   carries the user's OWN numbers, in MEW's voice. History informs; the live
   week decides: nothing here answers "now", it only parameterizes proposals
   and copy. Never presented as "the brain" — recall is a separate, connected
   thing (#249). */

import type { Block, MemoryEvent, PrefPayload } from './types'
import { addDaysKey, dayKey, dayWord, fmtDowLong, fmtTime, fromDayKey, spell } from './time'
import {
  blocksForDay,
  duration,
  findFreeSlot,
  isAllDay,
  isBackground,
  isDeep,
  isFixedTime,
  plannedDeepMin,
} from './week'
import { matchesPref, parseDurationValue, parseTimeValue } from './prefs'
import type { MemoryAggregates } from './memory'
import { focusClassOf, type FocusClass } from './energy'

export interface WeekdayLoad {
  dow: number // 0=Mon … 6=Sun
  name: string
  avgPlannedH: number
}

export interface BandStat {
  band: 'morning' | 'midday' | 'late'
  label: string
  completed: number
  attempted: number
  rate: number | null
}

export interface ChronicRoller {
  title: string
  rolls: number
}

export interface Insights {
  /** Trailing-4-week average planned hours per weekday; heaviest flagged. */
  weekdayLoad: WeekdayLoad[]
  heaviestDow: WeekdayLoad | null
  /** Follow-through by time band (completed vs rolled, by block start). */
  bands: BandStat[]
  bestBand: BandStat | null
  worstBand: BandStat | null
  /** Tasks that keep rolling forward (≥2 rolls, normalized title). */
  chronicRollers: ChronicRoller[]
  /** Average minutes a block finishes past its planned end (completion lateness). */
  latenessMin: number | null
  /** Booking-correction factor implied by lateness (1.0 = honest estimates). */
  estimateFactor: number | null
  /** Drift events by band — where attention slips. */
  driftBand: 'morning' | 'midday' | 'late' | null
  /** Top insight lines, MEW voice, own numbers. */
  lines: string[]
}

const BANDS = [
  { band: 'morning' as const, label: 'mornings', from: 5 * 60, to: 12 * 60 },
  { band: 'midday' as const, label: 'middays', from: 12 * 60, to: 15 * 60 },
  { band: 'late' as const, label: 'late afternoons', from: 15 * 60, to: 21 * 60 },
]

function bandOf(startMin: number): (typeof BANDS)[number] | null {
  return BANDS.find((b) => startMin >= b.from && startMin < b.to) ?? null
}

/** The task-kind key: base half of the title, lowercased — the convention
    chronic rollers, rollups, and duration medians all share. */
export function normTitle(title: string): string {
  return title.split('—')[0].trim().toLowerCase()
}

export function computeInsights(
  events: MemoryEvent[],
  agg: MemoryAggregates,
  today: Date
): Insights {
  const todayKey = dayKey(today)
  const floor28 = addDaysKey(todayKey, -28)
  const recent = events.filter((e) => e.dayKey >= floor28 && e.dayKey < todayKey)

  /* weekday load: planned minutes that existed per weekday (completed + rolled) */
  const byDow = new Map<number, { min: number; days: Set<string> }>()
  for (const e of recent) {
    if ((e.kind !== 'completed' && e.kind !== 'rolled') || !e.plannedMin) continue
    const dow = (new Date(e.dayKey + 'T12:00:00').getDay() + 6) % 7
    const slot = byDow.get(dow) ?? { min: 0, days: new Set() }
    slot.min += e.plannedMin
    slot.days.add(e.dayKey)
    byDow.set(dow, slot)
  }
  const names = [
    'mondays',
    'tuesdays',
    'wednesdays',
    'thursdays',
    'fridays',
    'saturdays',
    'sundays',
  ]
  const weekdayLoad: WeekdayLoad[] = [...byDow.entries()]
    .map(([dow, v]) => ({
      dow,
      name: names[dow],
      avgPlannedH: Math.round((v.min / Math.max(v.days.size, 1) / 60) * 2) / 2,
    }))
    .sort((a, b) => a.dow - b.dow)
  const meanLoad =
    weekdayLoad.length > 0
      ? weekdayLoad.reduce((s, w) => s + w.avgPlannedH, 0) / weekdayLoad.length
      : 0
  const heaviestDow =
    weekdayLoad.length >= 3
      ? [...weekdayLoad].sort((a, b) => b.avgPlannedH - a.avgPlannedH)[0]
      : null

  /* follow-through by time band */
  const bands: BandStat[] = BANDS.map((b) => ({
    band: b.band,
    label: b.label,
    completed: 0,
    attempted: 0,
    rate: null,
  }))
  for (const e of recent) {
    if (e.startMin == null) continue
    if (e.kind !== 'completed' && e.kind !== 'rolled') continue
    const band = bandOf(e.startMin)
    if (!band) continue
    const stat = bands.find((x) => x.band === band.band)!
    stat.attempted++
    if (e.kind === 'completed') stat.completed++
  }
  for (const b of bands) if (b.attempted >= 4) b.rate = b.completed / b.attempted
  const rated = bands.filter((b) => b.rate != null)
  const bestBand = rated.length >= 2 ? [...rated].sort((a, b) => b.rate! - a.rate!)[0] : null
  const worstBand = rated.length >= 2 ? [...rated].sort((a, b) => a.rate! - b.rate!)[0] : null

  /* chronic rollers */
  const rollCount = new Map<string, number>()
  for (const e of events) {
    if (e.kind !== 'rolled' || !e.title) continue
    const t = normTitle(e.title)
    rollCount.set(t, (rollCount.get(t) ?? 0) + 1)
  }
  const chronicRollers = [...rollCount.entries()]
    .filter(([, n]) => n >= 2)
    .map(([title, rolls]) => ({ title, rolls }))
    .sort((a, b) => b.rolls - a.rolls)
    .slice(0, 3)

  /* lateness: completion timestamp vs planned end (same-day completions only) */
  let lateSum = 0
  let lateN = 0
  let planSum = 0
  for (const e of recent) {
    if (e.kind !== 'completed' || e.endMin == null || !e.plannedMin) continue
    const done = new Date(e.ts)
    if (dayKey(done) !== e.dayKey) continue
    const lateness = done.getHours() * 60 + done.getMinutes() - e.endMin
    if (lateness < -180 || lateness > 300) continue // checked off much later ≠ worked later
    lateSum += lateness
    lateN++
    planSum += e.plannedMin
  }
  const latenessMin = lateN >= 5 ? Math.round(lateSum / lateN) : null
  const estimateFactor =
    latenessMin != null && planSum > 0 && latenessMin > 0
      ? Math.round((1 + lateSum / planSum) * 100) / 100
      : latenessMin != null
        ? 1
        : null

  /* drift clustering */
  const driftBands = new Map<string, number>()
  for (const e of recent) {
    if (e.kind !== 'drift') continue
    const m = new Date(e.ts)
    const band = bandOf(m.getHours() * 60 + m.getMinutes())
    if (band) driftBands.set(band.band, (driftBands.get(band.band) ?? 0) + 1)
  }
  const driftTop = [...driftBands.entries()].sort((a, b) => b[1] - a[1])[0]
  const driftBand = driftTop && driftTop[1] >= 3 ? (driftTop[0] as Insights['driftBand']) : null

  /* lines — top findings, own numbers, MEW voice */
  const lines: string[] = []
  if (agg.realisticBestH != null)
    lines.push(
      `your realistic best is about ${agg.realisticBestH}h of deep work a day — plans beyond that have history against them`
    )
  if (
    bestBand &&
    worstBand &&
    bestBand.band !== worstBand.band &&
    bestBand.rate! - worstBand.rate! >= 0.2
  )
    lines.push(
      `${bestBand.label} hold: ${bestBand.completed}/${bestBand.attempted} finished there, against ${worstBand.completed}/${worstBand.attempted} in ${worstBand.label} — deep work belongs in ${bestBand.label}`
    )
  if (heaviestDow && meanLoad > 0 && heaviestDow.avgPlannedH >= meanLoad * 1.3)
    lines.push(
      `${heaviestDow.name} run heavy — ${heaviestDow.avgPlannedH}h planned on average vs ${Math.round(meanLoad * 2) / 2}h elsewhere`
    )
  for (const r of chronicRollers.slice(0, 1))
    lines.push(
      `"${r.title}" has rolled forward ${spell(r.rolls)} times — a smaller first step usually breaks the loop`
    )
  if (latenessMin != null && latenessMin >= 12 && estimateFactor != null && estimateFactor > 1.05)
    lines.push(
      `blocks run about ${latenessMin} min past their end — booking ~${Math.round((estimateFactor - 1) * 100)}% longer would make the plan honest`
    )
  if (driftBand)
    lines.push(
      `drift clusters in the ${BANDS.find((b) => b.band === driftBand)!.label} — that's where a guard earns its keep`
    )
  if (agg.carryRatio > 0.3)
    lines.push(
      `carry-over is running ${Math.round(agg.carryRatio * 100)}% — the week is asking for a kinder shape`
    )

  return {
    weekdayLoad,
    heaviestDow,
    bands,
    bestBand,
    worstBand,
    chronicRollers,
    latenessMin,
    estimateFactor,
    driftBand,
    lines: lines.slice(0, 4),
  }
}

/* ── estimate correction at plan time, PER TASK-TYPE (#322) ─────────────
   The insights card's global `estimateFactor` says "your plans run long" in one
   number; that over-pads batched admin (which the user keeps quick and dusted)
   to fix deep work (which genuinely runs over). This reads the SAME completion
   lateness the card does, but split by focus class (energy.ts's deep/admin/
   health axis, so learning and applying agree on the words), so plan time can
   give room to exactly the kind that needs it. Pure over local memory; null per
   class under the floor — no correction claimed from noise. */

export type EstimateFactorByTag = Record<FocusClass, number | null>

/** A class needs this many late-measurable completions before its factor is a
    claim rather than an anecdote — the global lateness gate (`lateN ≥ 5`) held
    per class, since one number split three ways must not read a rhythm from a
    handful of points. */
export const ESTIMATE_TAG_FLOOR = 5
/** The factor a class must clear to be worth an offer or a silent pre-size —
    below this the estimates are honest enough (a ~10% overage is inside the
    ±30-min the halves voice already rounds away). */
export const ESTIMATE_PAD_FLOOR = 1.1
/** The once-per-day dedupe slot for the plan-time offer (#297 nudgeLastFired
    grammar) — one home, so the store writes it and the guard reads it. */
export const ESTIMATE_FIRED_KEY = 'estimate'

/** Round a duration up to the factor's honest length: nearest 5 min (the
    scheduler's granularity), clamped to the resize primitive's 5–720 bounds. */
export function padDuration(durationMin: number, factor: number): number {
  return Math.max(5, Math.min(720, Math.round((durationMin * factor) / 5) * 5))
}

/** The run-long factor per focus class, from completion lateness in the trailing
    28 days (today excluded — still being lived), same sane caps as the card's
    global factor (a checked-off-much-later stamp ≠ worked-later). 1.0 = honest,
    >1 = runs over; null under ESTIMATE_TAG_FLOOR. Deep typically clears the pad
    floor and admin doesn't — which is the whole point of splitting it. */
export function estimateFactorByTag(events: MemoryEvent[], today: Date): EstimateFactorByTag {
  const todayKey = dayKey(today)
  const floor28 = addDaysKey(todayKey, -28)
  const acc: Record<FocusClass, { lateSum: number; n: number; planSum: number }> = {
    deep: { lateSum: 0, n: 0, planSum: 0 },
    admin: { lateSum: 0, n: 0, planSum: 0 },
    health: { lateSum: 0, n: 0, planSum: 0 },
  }
  for (const e of events) {
    if (e.dayKey < floor28 || e.dayKey >= todayKey) continue
    if (e.kind !== 'completed' || e.endMin == null || !e.plannedMin) continue
    const cls = focusClassOf(e)
    if (!cls) continue
    const done = new Date(e.ts)
    if (dayKey(done) !== e.dayKey) continue
    const lateness = done.getHours() * 60 + done.getMinutes() - e.endMin
    if (lateness < -180 || lateness > 300) continue // checked off much later ≠ worked later
    const a = acc[cls]
    a.lateSum += lateness
    a.n++
    a.planSum += e.plannedMin
  }
  const out = {} as EstimateFactorByTag
  for (const cls of ['deep', 'admin', 'health'] as const) {
    const a = acc[cls]
    out[cls] =
      a.n >= ESTIMATE_TAG_FLOOR && a.planSum > 0
        ? a.lateSum > 0
          ? Math.round((1 + a.lateSum / a.planSum) * 100) / 100
          : 1
        : null
  }
  return out
}

/* ── the insights card: surfacing, not computing (#287) ────────────────
   One pure presenter, two skins: the Settings card and the rules floor's
   `show insights` reply both render exactly these rows, so the numbers can
   never drift apart. Every row names the Insights field it stands on —
   `claim` IS the traceability pin. Under the data floor the presenter
   returns null and the UI stays kind: no science claimed from noise. */

export const INSIGHTS_CARD_TITLE = "what mew's noticed"

export interface InsightsCardRow {
  label: string
  value: string
  /** the computed field this row is a claim about — rendered as data-claim */
  claim: keyof Insights
}

export interface InsightsCardData {
  title: string
  rows: InsightsCardRow[]
}

export function insightsCard(insights: Insights): InsightsCardData | null {
  /* the floor, read from the insights' own coverage: ~10 banded outcomes
     spread over ≥3 distinct weekdays ≈ two honest weeks of history. The
     conservative direction is the safe one — showing late beats guessing. */
  const attempted = insights.bands.reduce((s, b) => s + b.attempted, 0)
  if (attempted < 10 || insights.weekdayLoad.length < 3) return null

  const rows: InsightsCardRow[] = []
  if (insights.bestBand) {
    rows.push({
      label: 'best deep-work hours',
      value: `${insights.bestBand.label} — ${insights.bestBand.completed}/${insights.bestBand.attempted} finished there`,
      claim: 'bestBand',
    })
  }
  /* heaviestDow inverted: the LIGHTEST recorded day, framed as room to
     breathe — the kind reading of the same weekdayLoad numbers */
  const lightest = [...insights.weekdayLoad].sort((a, b) => a.avgPlannedH - b.avgPlannedH)[0]
  if (lightest) {
    rows.push({
      label: 'kindest day',
      value: `${lightest.name} run lightest — about ${lightest.avgPlannedH}h planned, room to breathe`,
      claim: 'weekdayLoad',
    })
  }
  if (insights.lines.length) {
    rows.push({ label: 'one thing noticed', value: insights.lines[0], claim: 'lines' })
  }
  /* estimateFactor is 1 when estimates run honest and >1 when blocks run past
     their end (never <1 by construction) — only a meaningful stretch is a row */
  if (insights.estimateFactor != null && insights.estimateFactor - 1 >= 0.05) {
    rows.push({
      label: 'booking honesty',
      value: `booking ~${Math.round((insights.estimateFactor - 1) * 100)}% longer would make the plan honest`,
      claim: 'estimateFactor',
    })
  }
  /* at most 4 rows by construction, fewer when data is thin — never padded */
  return rows.length ? { title: INSIGHTS_CARD_TITLE, rows } : null
}

/* ── the kinder plan, made concrete (nudge #8's Apply) ─────────────────
   Proposal: cap each upcoming day's deep work at the realistic best by moving
   the smallest deep blocks to the lightest days; keep one afternoon free.
   Proposed, not imposed — the caller renders it and applies only on accept. */

export interface DelegationCandidate {
  /** normalized task kind (slug form, matches the graph's task/ pages) */
  taskKind: string
  /** display form, from the live titles */
  label: string
  /** person slug (matches person/ pages) */
  person: string
  personLabel: string
  count: number
}

/** Recurring task×person co-occurrence with receipts. A candidate needs all
    three: the pair ran ≥3 times in the trailing 28 days, the task kind is
    also YOURS (it appears without that person — shared, not theirs already),
    and the graph holds the task→person edge (links are the receipts; no
    brain, no links, no candidates). Links arrive as data — the store fetches,
    the domain never does I/O. */
export function delegationCandidates(
  events: MemoryEvent[],
  links: { from: string; to: string }[],
  nowMs: number
): DelegationCandidate[] {
  const floor = nowMs - 28 * 24 * 60 * 60 * 1000
  const recent = events.filter(
    (e) => e.kind === 'completed' && e.ts >= floor && e.ts <= nowMs && !!e.title
  )
  if (!recent.length) return []
  const kindSlug = (title: string) =>
    normTitle(title)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')

  const out: DelegationCandidate[] = []
  const seen = new Set<string>()
  for (const l of links) {
    if (!l.from.startsWith('task/') || !l.to.startsWith('person/')) continue
    const kind = l.from.slice('task/'.length)
    const person = l.to.slice('person/'.length)
    const key = `${person}:${kind}`
    if (!kind || !person || seen.has(key)) continue
    seen.add(key)
    const ofKind = recent.filter((e) => kindSlug(e.title!) === kind)
    const together = ofKind.filter(
      (e) =>
        e.title!.toLowerCase().includes(person.replace(/-/g, ' ')) ||
        e.title!.toLowerCase().includes(person)
    )
    const alsoYours = ofKind.some((e) => !together.includes(e))
    if (together.length >= 3 && alsoYours) {
      const personLabel = person
        .split('-')
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ')
      out.push({
        taskKind: kind,
        label: normTitle(together[0].title!),
        person,
        personLabel,
        count: together.length,
      })
    }
  }
  return out.sort((a, b) => b.count - a.count)
}

/** The evening story of today, in 2–3 kind lines — pure over local truth.
    Empty array = nothing to say (an empty day stays silent). A mew is a
    completion, slips are named without shame, and tomorrow gets one honest
    look against the realistic best. */
export function dayDebrief(
  blocks: Block[],
  events: MemoryEvent[],
  todayKey: string,
  agg: MemoryAggregates,
  nowMin: number
): string[] {
  const today = blocks.filter((b) => b.dayKey === todayKey)
  const mews = events.filter((e) => e.kind === 'completed' && e.dayKey === todayKey)
  if (!today.length && !mews.length) return []

  const parts: string[] = []
  if (mews.length) parts.push(`${mews.length} mew${mews.length === 1 ? '' : 's'}`)

  /* the day's biggest slip — same-day completions only, same sanity caps as
     the lateness aggregate (checked off much later ≠ worked later) */
  let slip: { title: string; late: number } | null = null
  for (const e of mews) {
    if (e.endMin == null) continue
    const done = new Date(e.ts)
    if (dayKey(done) !== e.dayKey) continue
    const late = done.getHours() * 60 + done.getMinutes() - e.endMin
    if (late >= 10 && late <= 300 && (!slip || late > slip.late)) {
      slip = { title: normTitle(e.title ?? 'it'), late }
    }
  }
  if (slip) parts.push(`the ${slip.title} slipped ${slip.late} past its window`)

  /* rest: held when a rest block is done or running right now; still open
     and not yet reached = still owed (a promise, not a failure) */
  const rests = today.filter((b) => b.tag === 'rest')
  if (rests.length) {
    const held = rests.some(
      (b) =>
        b.status === 'done' || (b.status === 'open' && b.startMin <= nowMin && nowMin < b.endMin)
    )
    parts.push(held ? 'rest held' : 'rest is still owed tonight')
  }

  const lines: string[] = []
  if (parts.length) lines.push(`${parts.join('; ')}.`)

  /* one look ahead: tomorrow's deep load vs the realistic best */
  const tomorrow = addDaysKey(todayKey, 1)
  const openTomorrow = blocks.some((b) => b.dayKey === tomorrow && b.status === 'open')
  if (openTomorrow) {
    const plannedH = Math.round((plannedDeepMin(blocks, tomorrow) / 60) * 2) / 2
    if (plannedH > 0 && agg.realisticBestH != null && plannedH > agg.realisticBestH * 1.2) {
      lines.push(`tomorrow opens heavy — ${plannedH}h against your ${agg.realisticBestH}.`)
    } else if (plannedH > 0) {
      lines.push(`tomorrow holds ${plannedH}h of deep work.`)
    }
  }
  return lines
}

export interface WeekReview {
  lines: string[]
  /** carry-over past 30% — last week is asking for a kinder shape */
  kinder: boolean
}

/** Last week's truth in one line — mews, carry, the band that held, the top
    time-eater — plus one line of brain color when the store threads it in.
    Pure over local events; an empty week returns empty lines (week one stays
    honest). Carry-over is a request for a kinder shape, never a failure. */
export function weekReview(
  events: MemoryEvent[],
  weekDayKeys: string[],
  brainLines: string[] = []
): WeekReview {
  const days = new Set(weekDayKeys)
  const inWeek = events.filter((e) => days.has(e.dayKey))
  const mews = inWeek.filter((e) => e.kind === 'completed')
  const rolled = inWeek.filter((e) => e.kind === 'rolled')
  if (!mews.length && !rolled.length) return { lines: [], kinder: false }

  const carryPct = Math.round((rolled.length / (mews.length + rolled.length)) * 100)
  const parts = [`${mews.length} mew${mews.length === 1 ? '' : 's'}`, `carry-over ${carryPct}%`]

  /* the band that held best — needs enough outcomes to be a claim */
  let best: { label: string; kept: number; total: number } | null = null
  for (const b of BANDS) {
    const kept = mews.filter(
      (e) => e.startMin != null && e.startMin >= b.from && e.startMin < b.to
    ).length
    const lost = rolled.filter(
      (e) => e.startMin != null && e.startMin >= b.from && e.startMin < b.to
    ).length
    const total = kept + lost
    if (total >= 3 && kept / total >= 0.7 && (!best || kept / total > best.kept / best.total)) {
      best = { label: b.label, kept, total }
    }
  }
  if (best) parts.push(`${best.label} held ${best.kept}/${best.total}`)

  /* the top time-eater, by hours actually completed — worth naming past 2h */
  const eaten = new Map<string, number>()
  for (const e of mews) {
    if (!e.title || !e.plannedMin) continue
    const k = normTitle(e.title)
    eaten.set(k, (eaten.get(k) ?? 0) + e.plannedMin)
  }
  const top = [...eaten.entries()].sort((a, b) => b[1] - a[1])[0]
  if (top && top[1] >= 120) {
    const h = top[1] % 60 === 0 ? `${top[1] / 60}h` : `${Math.round((top[1] / 60) * 10) / 10}h`
    parts.push(`${top[0]} ate ${h}`)
  }

  const lines = [`last week: ${parts.join(', ')}.`]
  if (brainLines.length) lines.push(brainLines[0])
  return { lines, kinder: carryPct > 30 }
}

export interface TaskDuration {
  /** median ACTUAL minutes — completion-stamp-derived where sane, else planned */
  median: number
  n: number
}

/** Per-task-kind medians from history: what "interview prep" REALLY takes.
    Completed events in the trailing 8 weeks; the actual span is derived from
    the completion timestamp when it's sane (same day, ≥5 min, within the
    lateness cap past the plan), else the plan stands in. Only kinds seen
    ≥3 times qualify — two data points are an anecdote, not a default. */
export function taskDurations(events: MemoryEvent[], nowMs: number): Map<string, TaskDuration> {
  const floor = nowMs - 56 * 24 * 60 * 60 * 1000
  const spans = new Map<string, number[]>()
  for (const e of events) {
    if (e.kind !== 'completed' || e.ts < floor || e.ts > nowMs || !e.title || !e.plannedMin)
      continue
    let span = e.plannedMin
    if (e.startMin != null) {
      const done = new Date(e.ts)
      if (dayKey(done) === e.dayKey) {
        const actual = done.getHours() * 60 + done.getMinutes() - e.startMin
        if (actual >= 5 && actual <= e.plannedMin + 300) span = actual
      }
    }
    const k = normTitle(e.title)
    const arr = spans.get(k) ?? []
    arr.push(span)
    spans.set(k, arr)
  }
  const out = new Map<string, TaskDuration>()
  for (const [k, arr] of spans) {
    if (arr.length < 3) continue
    const sorted = [...arr].sort((a, b) => a - b)
    const mid = sorted.length >> 1
    const median = sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
    out.set(k, { median, n: arr.length })
  }
  return out
}

export interface KinderMove {
  blockId: string
  title: string
  fromDayKey: string
  toDayKey: string
  toStartMin: number
}

export function proposeKinderPlan(
  blocks: Block[],
  agg: MemoryAggregates,
  todayKey: string,
  findFreeSlot: (
    blocks: Block[],
    dayKey: string,
    durationMin: number,
    windowStart?: number
  ) => { startMin: number } | null
): { moves: KinderMove[]; summary: string } {
  const bestH = agg.realisticBestH ?? 5
  const capMin = bestH * 60
  const horizon = Array.from({ length: 7 }, (_, i) => addDaysKey(todayKey, i + 1))
  /* deep work never moves onto the weekend — that would be louder, not kinder */
  const isWeekday = (k: string) => {
    const dow = (new Date(k + 'T12:00:00').getDay() + 6) % 7
    return dow < 5
  }
  const moves: KinderMove[] = []
  let working = blocks

  for (const day of horizon) {
    const deepOf = (k: string) =>
      blocksForDay(working, k).filter((b) => isDeep(b) && b.status === 'open' && !b.external)
    let load = deepOf(day).reduce((s, b) => s + duration(b), 0)
    if (load <= capMin * 1.2) continue
    const candidates = deepOf(day).sort((a, b) => duration(a) - duration(b))
    for (const cand of candidates) {
      if (load <= capMin) break
      /* lightest future weekday with room (a touch of give: ≤ 1.15× cap) */
      const target = horizon
        .filter((k) => k > day && isWeekday(k))
        .map((k) => ({ k, load: deepOf(k).reduce((s, b) => s + duration(b), 0) }))
        .sort((a, b) => a.load - b.load)
        .find((t) => t.load + duration(cand) <= capMin * 1.15)
      if (!target) continue
      const slot = findFreeSlot(
        working.filter((b) => b.id !== cand.id),
        target.k,
        duration(cand),
        9 * 60
      )
      if (!slot) continue
      moves.push({
        blockId: cand.id,
        title: cand.title.split('—')[0].trim(),
        fromDayKey: day,
        toDayKey: target.k,
        toStartMin: slot.startMin,
      })
      working = working.map((b) =>
        b.id === cand.id
          ? {
              ...b,
              dayKey: target.k,
              startMin: slot.startMin,
              endMin: slot.startMin + duration(cand),
            }
          : b
      )
      load -= duration(cand)
    }
  }

  const summary = moves.length
    ? moves.map((m) => `${m.title} → ${fmtDowLong(m.toDayKey).toLowerCase()}`).join(', ')
    : ''
  return { moves, summary }
}

/* ── the honest day-load meter (#301, v0.5 item 12) ─────────────────────
   People don't fail their plans, they overbook them. The meter compares a
   day's planned work against the throughput the user has DEMONSTRATED —
   surfaced at plan time as a kindness line, never a red bar. History informs
   (the throughput median); the live week decides (the day's blocks). */

/** A touch of give above the demonstrated line, so the meter never pedants a
    ten-minute overage — the same allowance proposeKinderPlan grants a target
    day. The "line" everywhere below means throughput × this. */
export const DAY_LOAD_GIVE = 1.15

/** "6h" / "4½" — the meter's halves voice (the plan is honest to ±30 min;
    finer digits would claim precision the median doesn't have). */
function halfHours(min: number): string {
  const h = Math.round(min / 30) / 2
  const whole = Math.trunc(h)
  return h % 1 ? (whole ? `${whole}½` : '½') : `${whole}`
}

/** A day's planned work minutes — deep and shallow alike, meetings included
    (they eat the day too). Optional blocks hold no time, background holds
    the clock, not the user, and an all-day label holds neither: all stay out,
    same as the load math. */
function plannedWorkMin(blocks: Block[], forDayKey: string): number {
  return blocksForDay(blocks, forDayKey)
    .filter((b) => b.tag === 'work' && !b.optional && !isBackground(b) && !isAllDay(b))
    .reduce((s, b) => s + duration(b), 0)
}

/** Trailing demonstrated daily throughput: the median of per-day COMPLETED
    work minutes over the most recent ~14 lived days (a lived day = a day
    with at least one completed work block, trailing 28 calendar days, today
    excluded — today is still being lived). Null under the same conservative
    floor the insights card reads (#287: ~10 outcomes over ≥3 distinct days ≈
    two honest weeks), and null while `agg.realisticBestH` is — the meter
    says "your usual"; it must never know your usual before the realistic
    best does, or the two capacity claims could contradict. */
export function dayThroughputMin(
  events: MemoryEvent[],
  agg: MemoryAggregates,
  todayKey: string
): number | null {
  const floor28 = addDaysKey(todayKey, -28)
  const byDay = new Map<string, number>()
  let outcomes = 0
  for (const e of events) {
    if (e.kind !== 'completed' || e.tag !== 'work' || !e.plannedMin) continue
    if (e.dayKey < floor28 || e.dayKey >= todayKey) continue
    byDay.set(e.dayKey, (byDay.get(e.dayKey) ?? 0) + e.plannedMin)
    outcomes++
  }
  if (outcomes < 10 || byDay.size < 3 || agg.realisticBestH == null) return null
  const lived = [...byDay.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .slice(0, 14)
    .map(([, min]) => min)
    .sort((a, b) => a - b)
  const mid = lived.length >> 1
  return lived.length % 2 ? lived[mid] : Math.round((lived[mid - 1] + lived[mid]) / 2)
}

export interface DayLoadAssessment {
  plannedMin: number
  throughputMin: number
  /** past the line (throughput × DAY_LOAD_GIVE) — under it, silence is law */
  over: boolean
  /** the kindness line, spoken only when `over` */
  line: string
}

/** One day against the demonstrated line. Null when throughput is unknowable
    (the data floor) — no meter, no tint, no claims from noise. */
export function dayLoadAssessment(
  blocks: Block[],
  forDayKey: string,
  throughputMin: number | null
): DayLoadAssessment | null {
  if (throughputMin == null || throughputMin <= 0) return null
  const plannedMin = plannedWorkMin(blocks, forDayKey)
  return {
    plannedMin,
    throughputMin,
    over: plannedMin > throughputMin * DAY_LOAD_GIVE,
    line: `that's ${halfHours(plannedMin)}h of work against your usual ${halfHours(throughputMin)} — want me to keep it kind?`,
  }
}

/** The week view's quiet density steps, relative to the user's OWN line —
    a pinnable class, not a float: 0 quiet · 1 filling · 2 near the usual ·
    3 past the line. 0 whenever throughput is unknowable (floor → no tint). */
export function dayLoadLevel(plannedMin: number, throughputMin: number | null): 0 | 1 | 2 | 3 {
  if (throughputMin == null || throughputMin <= 0 || plannedMin <= 0) return 0
  const r = plannedMin / throughputMin
  if (r > DAY_LOAD_GIVE) return 3
  if (r >= 0.85) return 2
  if (r >= 0.55) return 1
  return 0
}

/** The tint, spoken — the a11y label carries the hours the wash only hints:
    "holds 6h of work — your usual is 4½h". Positive voice by law. */
export function dayLoadAria(a: DayLoadAssessment): string {
  return `holds ${halfHours(a.plannedMin)}h of work — your usual is ${halfHours(a.throughputMin)}h`
}

/** The guard's dedupe slot for one day (#297 mechanism): the slot names the
    assessed day; its stored `key` holds the todayKey it fired on. One home
    for the grammar — the store writes it, the right-size nudge reads it. */
export function dayLoadFiredKey(forDayKey: string): `dayload:${string}` {
  return `dayload:${forDayKey}`
}

export interface TrimMove {
  blockId: string
  /** base title, exactly as the reply speaks it */
  title: string
  toDayKey: string
  toStartMin: number
  toEndMin: number
  /** a plain ask ruleParse executes verbatim (parse.ts `move` intent),
      with the exact landing found below, so the tap works keylessly */
  reply: string
}

function trimHeld(b: Block, prefs: readonly PrefPayload[]): boolean {
  if (isFixedTime(b, [...prefs])) return true
  return prefs.some((p) => {
    if (!matchesPref(b.title, p.match)) return false
    if (p.spec?.t === 'anchor') return true
    if (p.kind !== 'time-default') return false
    /* a usual time is an anchor when its owner gave it weight: a priority,
       a budget, or "stays put" (standing.ts's weightOf, kept cycle-free) */
    return prefs.some(
      (x) =>
        normTitle(x.match) === normTitle(p.match) &&
        (x.kind === 'priority' ||
          x.spec?.t === 'priority' ||
          x.spec?.t === 'budget' ||
          (x.kind === 'flexibility' && /stays|never moves/i.test(x.value)))
    )
  })
}

/** The one honest keyless trim for an over-line day: move ONE work block to
    a lighter weekday the floor can name. Preference order: the smallest
    block that covers the whole excess (least disruption, lands the day at
    its usual), else the largest that fits anywhere (closest to it). A
    candidate must be MEW's to move (open, not external/fixed/anchored/background,
    still ahead of the clock today) and addressable by words alone — a base
    title that repeats on another non-rolled block, or one carrying " to "
    (the move grammar's own separator), can't be targeted unambiguously and
    is skipped. Targets keep the kinder-plan rules: weekdays only (weekend
    moves are louder, not kinder), lightest first, never pushed over their
    own line, with real clear air from 9:00. Null = nothing honest to offer
    — the tint still tells the density; no fake taps. */
export function trimMove(
  blocks: Block[],
  overDayKey: string,
  todayKey: string,
  nowMin: number,
  throughputMin: number,
  prefs: readonly PrefPayload[] = []
): TrimMove | null {
  const base = (b: Block) => b.title.split('—')[0].trim()
  const excess = plannedWorkMin(blocks, overDayKey) - throughputMin

  const movable = blocksForDay(blocks, overDayKey).filter(
    (b) =>
      b.tag === 'work' &&
      b.status === 'open' &&
      !b.external &&
      !b.optional &&
      !isBackground(b) &&
      !isAllDay(b) &&
      !trimHeld(b, prefs) &&
      (overDayKey !== todayKey || b.startMin >= nowMin) &&
      base(b).length > 0 &&
      !/\bto\b/i.test(base(b)) &&
      !blocks.some(
        (o) =>
          o.id !== b.id && o.status !== 'rolled' && base(o).toLowerCase() === base(b).toLowerCase()
      )
  )
  const covering = movable
    .filter((b) => duration(b) >= excess)
    .sort((a, z) => duration(a) - duration(z))
  const partial = movable
    .filter((b) => duration(b) < excess)
    .sort((a, z) => duration(z) - duration(a))

  const isWeekday = (k: string) => (fromDayKey(k).getDay() + 6) % 7 < 5
  const targets = Array.from({ length: 6 }, (_, i) => addDaysKey(todayKey, i + 1))
    .filter((k) => k !== overDayKey && isWeekday(k))
    .map((k) => ({ k, load: plannedWorkMin(blocks, k) }))
    .sort((a, z) => a.load - z.load)

  for (const cand of [...covering, ...partial]) {
    for (const t of targets) {
      if (t.load + duration(cand) > throughputMin * DAY_LOAD_GIVE) continue
      const slot = findFreeSlot(
        blocks.filter((b) => b.id !== cand.id),
        t.k,
        duration(cand),
        9 * 60
      )
      if (!slot) continue
      const word = dayWord(t.k, todayKey)
      if (!word || word === 'today') continue
      return {
        blockId: cand.id,
        title: base(cand),
        toDayKey: t.k,
        toStartMin: slot.startMin,
        toEndMin: slot.endMin,
        reply: `move the ${base(cand)} to ${word} at ${fmtTime(slot.startMin)}`,
      }
    }
  }
  return null
}

/** The protected work an over-line day must keep: external, fixed by words or
    by the owner's rule, or anchored. A day with only these gets no trim chip,
    but the guard still names what shares the time. */
export function trimOverlap(
  blocks: Block[],
  overDayKey: string,
  todayKey: string,
  nowMin: number,
  prefs: readonly PrefPayload[] = []
): string[] {
  return blocksForDay(blocks, overDayKey)
    .filter(
      (b) =>
        b.tag === 'work' &&
        b.status === 'open' &&
        !b.optional &&
        !isBackground(b) &&
        !isAllDay(b) &&
        (overDayKey !== todayKey || b.startMin >= nowMin) &&
        trimHeld(b, prefs)
    )
    .map((b) => b.title.split('—')[0].trim())
}

/* ── preference validation: rules that reality has outgrown ──────────── */

export interface PrefContradiction {
  pref: PrefPayload
  /** what behavior actually shows — "starts 18:00" / "85m" */
  observed: string
  count: number
}

/** Cooldown identity of a rule — one home for the key grammar, shared by the
    nudge's build (library) and the engine's candidate selection. */
export function prefKey(p: PrefPayload): string {
  return `${p.kind}:${p.match.toLowerCase()}`
}

/** Compare the standing rulebook against lived events, trailing 14 days.
    A rule contradicted ≥3 times has been outgrown, not broken — surface it
    kindly. Pref-driven placements land AT the rule, so they can never
    self-confirm a contradiction; only real deviations count.
    Matching and value parsing are imported from prefs.ts — validation must
    read the rulebook with exactly the grammar placement applies it with. */
export function prefContradictions(
  prefs: PrefPayload[],
  events: MemoryEvent[],
  today: Date
): PrefContradiction[] {
  const floor = addDaysKey(dayKey(today), -14)
  const lived = events.filter(
    (e) => e.kind === 'completed' && e.dayKey >= floor && e.title != null && e.startMin != null
  )
  const out: PrefContradiction[] = []
  for (const p of prefs) {
    if (p.kind === 'time-default') {
      const ruleMin = parseTimeValue(p.value)
      if (ruleMin == null) continue
      const off = lived.filter(
        (e) => matchesPref(e.title!, p.match) && Math.abs(e.startMin! - ruleMin) >= 60
      )
      if (off.length >= 3) {
        const mid = [...off.map((e) => e.startMin!)].sort((a, b) => a - b)[
          Math.floor(off.length / 2)
        ]
        out.push({ pref: p, observed: `starts ${fmtTime(mid)}`, count: off.length })
      }
    }
    if (p.kind === 'duration-default') {
      const ruleDur = parseDurationValue(p.value)
      if (ruleDur == null || ruleDur === 0) continue
      const off = lived.filter((e) => {
        if (!matchesPref(e.title!, p.match) || e.endMin == null) return false
        const actual = e.endMin - e.startMin!
        return actual > 0 && Math.abs(actual - ruleDur) / ruleDur >= 0.25
      })
      if (off.length >= 3) {
        const mid = [...off.map((e) => e.endMin! - e.startMin!)].sort((a, b) => a - b)[
          Math.floor(off.length / 2)
        ]
        out.push({ pref: p, observed: `${mid}m`, count: off.length })
      }
    }
  }
  return out
}
