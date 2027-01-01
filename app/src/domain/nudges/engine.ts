/* The nudge engine — pure evaluation over live state + memory, with cooldowns.
   Posting, quiet-hour queueing, and outcome logging live in the state layer;
   this file only decides *what is true right now*. */

import type { Block, Capture, MemoryEvent, NudgeFiredMap, NudgeId, PrefPayload } from '../types'
import type { MemoryAggregates } from '../memory'
import { liveNow, type LiveNow } from '../liveNow'
import {
  computeInsights,
  dayDebrief,
  delegationCandidates,
  prefContradictions,
  prefKey,
  weekReview,
  type Insights,
  type PrefContradiction,
} from '../insights'
import {
  blocksForDay,
  dayEndMin,
  duration,
  findFreeSlot,
  isAllDay,
  isBackground,
  isFixedTime,
  openItems,
  proposeCaptureSlot,
  overlaps,
  plannedDeepMin,
} from '../week'
import { addDaysKey, fromDayKey, weekKey, weekKeys } from '../time'
import { buildWrapDebrief, composeEveningWrap, composeMorningBrief } from './brief'
import { composeWeeklyRitual } from './weekly'
import { NUDGES, type NudgeCtx, type NudgeInstance } from './library'
import { starterSlot } from './morning'

/* FiredKey (a NudgeId or a `rescue:` landing slot, #286) lives in types.ts
   beside NudgeFiredMap so the persisted map and the engine agree on one key
   domain; re-exported here where #286 first named it. */
export type { FiredKey } from '../types'

export interface EngineState {
  /** Persisted through Settings.nudgeLastFired — a restart keeps the keys,
      so once-per-day nudges (brief/wrap) cannot re-fire the same day.
      Rescue slots (#286) ride the same map: deduped diff-side, TTL-swept. */
  lastFired: NudgeFiredMap
  lastDriftBlockId: string | null
}

export interface TickInputs {
  nowMs: number
  nowMin: number
  todayKey: string
  blocks: Block[]
  agg: MemoryAggregates
  /** Raw memory events — pattern analyses + outcome learning read these. */
  events?: MemoryEvent[]
  idleMin: number
  interruptionsLastHour: number
  guardUntilMin: number | null
  /** the standing rulebook, for drift validation (optional: floor-safe) */
  prefs?: PrefPayload[]
  /** Quiet hours, so close-the-loop can land in the wind-down before them. */
  quietStartMin?: number
  /** Ritual times from Settings (#285), minutes from midnight. Absent ⇒ the
      ritual stays silent — the same no-theater degradation captures/brainLinks
      use. The store always passes both; only fixtures omit them. */
  briefMin?: number
  wrapMin?: number
  /** The Sunday ritual's time (#304), minutes from midnight — same optional
      no-theater degradation as briefMin/wrapMin. */
  weeklyRitualMin?: number
  /** Unplaced intentions — next-up may offer one for a reclaimed gap. */
  captures?: Capture[]
  /** task→person edges from the brain (the store fetches; absent = brain off,
      and the delegate nudge stays silent — no degradation theater). */
  brainLinks?: { from: string; to: string }[]
  /** Last week's debrief color from the brain (store-fetched, Monday only). */
  brainWeekLines?: string[]
  /** Pre-meeting recall, keyed by block id — fetched ahead by the store (the
      engine stays pure); a block with lines here has a person the brain knows. */
  personRecall?: Record<string, string[]>
  /** PERF 10: the insights of `events` for this day, when the caller holds
      them already (the store folds them once a day); absent ⇒ read here */
  insights?: Insights
  /** PERF 10: which of `prefs` the last two weeks contradict, when the
      caller holds them already; absent ⇒ read here */
  drifts?: PrefContradiction[]
}

/** Heaviest day in the next 3 days whose planned deep work exceeds 1.2× realistic best. */
export function findHeavyDay(
  blocks: Block[],
  todayKey: string,
  realisticBestH: number | null
): { dayKey: string; plannedH: number } | null {
  if (realisticBestH == null || realisticBestH <= 0) return null
  let heaviest: { dayKey: string; plannedH: number } | null = null
  for (let i = 0; i <= 2; i++) {
    const key = addDaysKey(todayKey, i)
    const open = blocksForDay(blocks, key).some((b) => b.status === 'open' && !isAllDay(b))
    if (!open) continue
    const plannedH = Math.round((plannedDeepMin(blocks, key) / 60) * 2) / 2
    if (plannedH > realisticBestH * 1.2 && (!heaviest || plannedH > heaviest.plannedH)) {
      heaviest = { dayKey: key, plannedH }
    }
  }
  return heaviest
}

/** The fired slot for one rest block on its day (#14): a rest is asked about
    once, whichever protect-rest line asks. Both lines key their instance
    `${rest.id}|${rest.dayKey}`, and the store records it here beside the type
    slot, so rest A → rest B → rest A the same day asks about A once, and B still
    gets its own ask. */
export function restFiredKey(rest: Pick<Block, 'id' | 'dayKey'>): `rest:${string}` {
  return `rest:${rest.id}|${rest.dayKey}`
}

/** Record a fired nudge in the dedupe map (pure): its type slot, as ever, plus
    for protect-rest the rest block's own slot. Rest slots for days already lived
    are swept, since that rest can't be asked about again. */
export function recordFired(
  lastFired: NudgeFiredMap,
  n: NudgeInstance,
  nowMs: number,
  todayKey: string
): NudgeFiredMap {
  const next: NudgeFiredMap = { ...lastFired, [n.type]: { ts: nowMs, key: n.key } }
  if (n.type === 'protect-rest' && n.key) {
    next[`rest:${n.key}`] = { ts: nowMs, key: n.key.slice(n.key.lastIndexOf('|') + 1) }
  }
  for (const k of Object.keys(next) as (keyof NudgeFiredMap)[]) {
    if (k.startsWith('rest:') && k.slice(k.lastIndexOf('|') + 1) < todayKey) delete next[k]
  }
  return next
}

/** Every rest block (today and tomorrow) with work set to run over it, one
    collision per rest, in day and time order. */
function findRestCollisions(blocks: Block[], todayKey: string): { rest: Block; intruder: Block }[] {
  const found: { rest: Block; intruder: Block }[] = []
  for (let i = 0; i <= 1; i++) {
    const key = addDaysKey(todayKey, i)
    const day = blocksForDay(blocks, key)
    /* protectable rest = actual rest, or a private block long enough to BE rest;
       a 15-minute "order lunch" errand is a task, not a walk */
    const rests = day.filter(
      (b) =>
        b.status === 'open' &&
        b.protected &&
        !b.optional &&
        !isAllDay(b) &&
        (b.tag === 'rest' || (b.tag === 'private' && b.endMin - b.startMin >= 30))
    )
    for (const rest of rests) {
      /* an all-day label never "runs over your lunch" — it holds no time (#27) */
      const intruder = day.find(
        (b) =>
          b.id !== rest.id &&
          b.status === 'open' &&
          b.tag === 'work' &&
          !b.optional &&
          !isAllDay(b) &&
          overlaps(b.startMin, b.endMin, rest.startMin, rest.endMin)
      )
      if (intruder) found.push({ rest, intruder })
    }
  }
  return found
}

/** A background block with a hard due and an unstarted engine, inside the
    latest-start warning window (10 min of slack left, deadline still
    makable). due − duration = the last moment starting still works. */
function findStartBy(
  blocks: Block[],
  todayKey: string,
  nowMin: number
): { block: Block; latestStart: number } | null {
  for (const b of blocksForDay(blocks, todayKey)) {
    if (b.status !== 'open' || !isBackground(b) || b.due == null || b.startedAt != null) continue
    if (nowMin >= b.due) continue // the deadline already passed — start-by is moot
    if (nowMin + duration(b) > b.due - 10) return { block: b, latestStart: b.due - duration(b) }
  }
  return null
}

/** A fixed, non-optional block starting in 8–12 min whose person the brain
    has lines for. Information with a shelf life: before 8 min there is time
    to fetch, after 12 the meeting owns the moment. */
function findHeadsUp(
  blocks: Block[],
  todayKey: string,
  nowMin: number,
  personRecall: Record<string, string[]> | undefined
): { block: Block; lines: string[] } | null {
  if (!personRecall) return null
  for (const b of blocksForDay(blocks, todayKey)) {
    if (b.status !== 'open' || b.optional || !isFixedTime(b)) continue
    const lead = b.startMin - nowMin
    if (lead < 8 || lead > 12) continue
    const lines = personRecall[b.id]
    if (lines?.length) return { block: b, lines: lines.slice(0, 2) }
  }
  return null
}

/** The minute the owner's day ends: the working day's end, but never inside
    quiet hours. Close-the-loop must say "let it go for tonight" *tonight*, so
    it fires in the half hour of wind-down before quiet hours begin. The
    engine's context and a carry-over tap both read it. */
export function dayEndOf(blocks: Block[], todayKey: string, quietStartMin?: number): number {
  const end = dayEndMin(blocks, todayKey)
  return quietStartMin != null && quietStartMin > 12 * 60 ? Math.min(end, quietStartMin - 30) : end
}

export function buildCtx(
  t: TickInputs,
  engine: EngineState,
  event?: {
    justCompleted?: Block
    newCapture?: Capture
    /** task 254: the Inbox's offer for the new capture, when a rule the owner
        set speaks for it; the card offers it in place of the first free slot */
    captureAt?: NonNullable<NudgeCtx['captureProposal']>
    justCleared?: { scope: string; count: number }
  }
): NudgeCtx {
  const live: LiveNow = liveNow(t.blocks, t.todayKey, t.nowMin)
  const events = t.events ?? []
  const insights = t.insights ?? computeInsights(events, t.agg, new Date(t.nowMs))
  const dowMon0 = (fromDayKey(t.todayKey).getDay() + 6) % 7

  /* drift candidates: a kept-but-still-contradicting rule sits in its
     stretched cooldown — it must not starve the drifted rules behind it.
     Surface the first candidate that isn't the cooling key; fire() then
     applies the per-key cooldown exactly as it does for start-by. */
  const drifts = t.drifts ?? prefContradictions(t.prefs ?? [], events, new Date(t.nowMs))
  const coolingPrefKey = engine.lastFired['pref-drift']?.key
  const restAsked = (rest: Block) => engine.lastFired[restFiredKey(rest)] != null
  const restTonight =
    blocksForDay(t.blocks, t.todayKey).find((b) => b.tag === 'rest' && b.status === 'open') ?? null
  const prefDrift = drifts.find((d) => prefKey(d.pref) !== coolingPrefKey) ?? drifts[0] ?? null

  /* a chronic roller (≥3 rolls) that still has an open block → starter proposal */
  let stalled: NudgeCtx['stalled'] = null
  const roller = insights.chronicRollers.find((r) => r.rolls >= 3)
  if (roller) {
    const open = t.blocks.find(
      (b) =>
        b.status === 'open' &&
        !b.external &&
        b.dayKey >= t.todayKey &&
        b.title.split('—')[0].trim().toLowerCase() === roller.title
    )
    if (open) {
      stalled = {
        title: roller.title,
        rolls: roller.rolls,
        blockId: open.id,
        proposal: starterSlot(t.blocks, t.todayKey, t.nowMin),
      }
    }
  }

  /* outcome learning: trailing-14d accept/decline per nudge type */
  const floor14 = t.nowMs - 14 * 24 * 60 * 60 * 1000
  const outcomeStats: NudgeCtx['outcomeStats'] = {}
  for (const e of events) {
    if (e.kind !== 'nudge_outcome' || !e.nudgeType || e.ts < floor14) continue
    const slot = (outcomeStats[e.nudgeType] ??= { accepted: 0, declined: 0 })
    if (e.outcome === 'accepted') slot.accepted++
    else if (e.outcome === 'declined') slot.declined++
  }

  const eodMin = dayEndOf(t.blocks, t.todayKey, t.quietStartMin)
  const pastDayEnd = t.nowMin >= eodMin
  /* never propose rolling an external event — someone else's meeting isn't ours to move */
  const eodOpen = openItems(t.blocks, t.todayKey).find((b) => !b.external) ?? null
  /* tomorrow may be full — the loop must still close: search up to 3 days out */
  const eodProposal = eodOpen
    ? (() => {
        for (let i = 1; i <= 3; i++) {
          const key = addDaysKey(t.todayKey, i)
          const slot = findFreeSlot(t.blocks, key, eodOpen.endMin - eodOpen.startMin, 9 * 60)
          if (slot) return { toDayKey: key, toStartMin: slot.startMin }
        }
        return null
      })()
    : null

  const captureProposal = event?.newCapture
    ? (event.captureAt ??
      proposeCaptureSlot(t.blocks, t.todayKey, t.nowMin, event.newCapture.durationMin))
    : null

  /* a big fixed event that wrapped in the last 12 minutes, with the user not
     inside anything else and no review/rest cushion already following it —
     the moment a post-meeting buffer is worth offering */
  const dayBlocks = blocksForDay(t.blocks, t.todayKey).filter((b) => !isAllDay(b))
  const justEndedFixed =
    live.current == null
      ? (dayBlocks.find(
          (b) =>
            !b.optional &&
            b.status !== 'rolled' &&
            isFixedTime(b) &&
            duration(b) >= 45 &&
            b.endMin <= t.nowMin &&
            t.nowMin - b.endMin <= 12 &&
            !dayBlocks.some(
              (n) =>
                n.id !== b.id &&
                n.status === 'open' &&
                !n.optional &&
                n.startMin >= b.endMin &&
                n.startMin <= b.endMin + 20
            )
        ) ?? null)
      : null

  return {
    nowMs: t.nowMs,
    nowMin: t.nowMin,
    todayKey: t.todayKey,
    blocks: t.blocks,
    live,
    agg: t.agg,
    /* you can't have been off a block longer than it has existed — stale idle
       from a previous block (or an expired guard) must not instantly qualify
       the next block for a drift check-in */
    idleMin: live.current ? Math.min(t.idleMin, t.nowMin - live.current.startMin) : t.idleMin,
    interruptionsLastHour: t.interruptionsLastHour,
    guardUntilMin: t.guardUntilMin,
    heavyDay: findHeavyDay(t.blocks, t.todayKey, t.agg.realisticBestH),
    eodMin,
    pastDayEnd,
    eodOpen,
    eodProposal,
    /* each rest block gets its one ask (#14): the first collision on a rest not
       yet asked about, so a second rest still speaks while the first stays
       quiet; the slipped-rest line asks about tonight's rest only if nothing has */
    restCollision: findRestCollisions(t.blocks, t.todayKey).find((c) => !restAsked(c.rest)) ?? null,
    restPlannedToday: restTonight && !restAsked(restTonight) ? restTonight : null,
    justEndedFixed,
    startBy: findStartBy(t.blocks, t.todayKey, t.nowMin),
    prefDrift,
    headsUp: findHeadsUp(t.blocks, t.todayKey, t.nowMin, t.personRecall),
    justCompleted: event?.justCompleted ?? null,
    newCapture: event?.newCapture ?? null,
    captureProposal,
    justCleared: event?.justCleared ?? null,
    ...earlyFinish(t, event?.justCompleted ?? null),
    /* the once-a-day rituals (#285): composed once the clock passes their
       Settings time — late is honest, so a 14:00 launch still gets its brief.
       The trigger's persisted-key check owns once-per-day; the quiet-hours
       queue (state layer) owns delivery timing. */
    morningBrief:
      t.briefMin != null && t.nowMin >= t.briefMin
        ? composeMorningBrief(t.blocks, t.todayKey, insights)
        : null,
    eveningWrap:
      t.wrapMin != null && t.nowMin >= t.wrapMin
        ? composeEveningWrap(buildWrapDebrief(t.blocks, events, t.todayKey), insights)
        : null,
    /* the weekly ritual (#304): Sunday only, once the clock passes its
       Settings time — the coming Mon–Sun is what it invites shaping. The
       trigger's persisted weekKey owns once-per-ISO-week; the quiet-hours
       queue (state layer) owns delivery timing, exactly like the dailies. */
    weeklyRitual:
      t.weeklyRitualMin != null && dowMon0 === 6 && t.nowMin >= t.weeklyRitualMin
        ? {
            body: composeWeeklyRitual(t.blocks, t.todayKey, insights).body,
            weekKey: weekKey(fromDayKey(t.todayKey)),
          }
        : null,
    insights,
    delegations: t.brainLinks?.length ? delegationCandidates(events, t.brainLinks, t.nowMs) : [],
    debriefLines: pastDayEnd ? dayDebrief(t.blocks, events, t.todayKey, t.agg, t.nowMin) : [],
    weekReview:
      dowMon0 === 0
        ? weekReview(
            events,
            weekKeys(fromDayKey(addDaysKey(t.todayKey, -7))),
            t.brainWeekLines ?? []
          )
        : null,
    dowMon0,
    stalled,
    outcomeStats,
    lastFired: engine.lastFired,
    lastDriftBlockId: engine.lastDriftBlockId,
  }
}

/** Finishing a block early reclaims time. Whether that time should hold a
    task or a breather depends on how long the engine has been running. */
function earlyFinish(
  t: TickInputs,
  done: Block | null
): Pick<NudgeCtx, 'earlyGapMin' | 'workStreakMin' | 'breakDue' | 'nextUp'> {
  const none = { earlyGapMin: 0, workStreakMin: 0, breakDue: false, nextUp: null }
  if (!done || done.dayKey !== t.todayKey || t.nowMin < done.startMin || t.nowMin >= done.endMin) {
    return none
  }
  const day = blocksForDay(t.blocks, t.todayKey).filter((b) => !isAllDay(b))

  /* the "reclaimed" window is only what's actually free. completing a meeting
     that never happened, mid-rest, with three other things booked over the
     same hour reclaims nothing — suggesting more work there reads as noise. */
  let gapEnd = done.endMin
  for (const b of day) {
    if (b.id === done.id || b.status !== 'open' || b.optional) continue
    if (b.startMin <= t.nowMin && t.nowMin < b.endMin) {
      return none // already inside another commitment (a rest block counts double)
    }
    if (b.startMin > t.nowMin && b.startMin < gapEnd) gapEnd = b.startMin
  }
  const earlyGapMin = gapEnd - t.nowMin
  if (earlyGapMin < 10) return none
  const restEnds = day
    .filter((b) => b.tag === 'rest' && (b.status === 'done' || b.endMin <= t.nowMin))
    .map((b) => b.endMin)
  const firstStart = Math.min(...day.filter((b) => !b.optional).map((b) => b.startMin))
  const anchor = restEnds.length
    ? Math.max(...restEnds)
    : Number.isFinite(firstStart)
      ? firstStart
      : t.nowMin
  const workStreakMin = Math.max(0, t.nowMin - anchor)
  const breakDue = workStreakMin >= 100

  let nextUp: NudgeCtx['nextUp'] = null
  const fitBlock = day.find(
    (b) =>
      b.status === 'open' &&
      !b.external &&
      !b.optional &&
      b.id !== done.id &&
      b.startMin > t.nowMin &&
      duration(b) <= earlyGapMin + 10
  )
  if (fitBlock) {
    nextUp = {
      kind: 'block',
      id: fitBlock.id,
      title: fitBlock.title.split('—')[0].trim(),
      durMin: duration(fitBlock),
    }
  } else {
    const cap = (t.captures ?? []).find((c) => c.status === 'open')
    if (cap && earlyGapMin >= 25) {
      nextUp = { kind: 'capture', id: cap.id, title: cap.title, durMin: Math.min(30, earlyGapMin) }
    }
  }
  return { earlyGapMin, workStreakMin, breakDue, nextUp }
}

/* priority = position. fresh-start outranks right-size: on a Monday morning
   the opener is "shape the week", and right-sizing follows once shaped. */
const TICK_NUDGES: NudgeId[] = [
  'drift',
  'guard',
  'start-by', // a hard deadline outranks pacing suggestions
  'heads-up', // a meeting in ~10 min — the recall expires with the moment
  'post-buffer',
  'close-loop',
  'debrief', // the open thread gets a plan first; the story follows next tick
  'evening-wrap', // the wrap ritual closes the day, after the plan and the story
  'protect-rest',
  'morning-brief', // the day's opener — ahead of the Monday shaping asks
  'weekly-ritual', // Sunday's shaping invite — opens the coming week the way the brief opens the day
  'fresh-start',
  'delegate', // rides the same window, one tick behind the opener
  'right-size',
  'break-smaller',
  'kinder-plan',
  'pref-drift', // rulebook hygiene waits behind everything urgent
]
const EVENT_NUDGES: NudgeId[] = ['celebrate', 'micro-break', 'next-up', 'when-where', 'fresh-start']

/** Outcome learning: declining a nudge type stretches its cooldown; accepting
    restores it. Care, not nagging — celebrate (cooldown 0) is never modulated. */
export function cooldownMultiplier(stats?: { accepted: number; declined: number }): number {
  if (!stats) return 1
  if (stats.declined >= 2 && stats.accepted === 0) return 3
  if (stats.declined > stats.accepted) return 2
  return 1
}

const DEF_BY_ID = new Map(NUDGES.map((d) => [d.id, d]))

/** ids is the PRIORITY order — first triggered wins the tick. */
function fire(ctx: NudgeCtx, ids: NudgeId[]): NudgeInstance[] {
  const out: NudgeInstance[] = []
  for (const id of ids) {
    const def = DEF_BY_ID.get(id)
    if (!def) continue
    const last = ctx.lastFired[def.id]
    if (!def.trigger(ctx)) continue
    const built = def.build(ctx)
    if (last && def.cooldownMs > 0) {
      const cooldown = def.cooldownMs * cooldownMultiplier(ctx.outcomeStats[def.id])
      const sameKey = built.key == null || last.key === built.key
      if (sameKey && ctx.nowMs - last.ts < cooldown) continue
    }
    out.push({ type: def.id, label: def.label, ...built })
  }
  return out
}

/** Tick-driven evaluation — at most one nudge per tick (the first by library priority). */
export function evaluateTick(ctx: NudgeCtx): NudgeInstance[] {
  return fire(ctx, TICK_NUDGES).slice(0, 1)
}

/** Event-driven nudges (a completion, a capture) — always evaluated immediately. */
export function evaluateEvent(ctx: NudgeCtx): NudgeInstance[] {
  return fire(ctx, EVENT_NUDGES)
}
