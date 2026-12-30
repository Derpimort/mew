/* The calendar's pure merge side: the pull diff (mergePull), the sync window,
   and the two load-time repairs. They stay in the first-load bundle because the
   store runs them synchronously: hydrate heals and sweeps, the .ics import and
   the simulated pull merge in place. The network side (sync.ts's runSync and
   push planning, google.ts, ics.ts) loads on first calendar use through
   live.ts (PERF 1). */

import type { Block, ConnectedCalendar, Tag } from '../../domain/types'
import { addDaysKey, dayKey, mondayOf, uid } from '../../domain/time'
import { isAllDay } from '../../domain/week'
import type { RemoteEvent } from './types'

/* ── sync window: this week (Mon) through +14 days ───────────────────── */
export function syncWindow(now: Date): { startKey: string; endKey: string } {
  const startKey = dayKey(mondayOf(now))
  return { startKey, endKey: addDaysKey(startKey, 21) }
}

/* ── all-day entries (#27) ───────────────────────────────────────────────
   Tag-neutral: a holiday is not "work" because it arrived on a work calendar,
   so it never takes the calendar's default tag — one fixed tag, which every
   all-day reader ignores anyway. On the week model an all-day entry is a zero
   clock span, whatever the wire carried. */
const ALL_DAY_TAG: Tag = 'private'
const FULL_DAY_END = 23 * 60 + 59

/** The legacy shape a pre-#27 pull minted from an all-day event: 0:00–23:59. */
function isFullDaySpan(startMin: number, endMin: number): boolean {
  return startMin === 0 && endMin === FULL_DAY_END
}

/** The kind fields a pull writes for one event. All-day → the flag (+ its
    inclusive last day). A timed event in the legacy full-day shape carries
    allDay: false — the calendar itself says timed, so the load heal must never
    reclassify it. Every other timed event carries neither field. */
function kindFields(e: RemoteEvent): Pick<Block, 'allDay' | 'endDayKey'> {
  if (e.allDay)
    return e.endDayKey && e.endDayKey > e.dayKey
      ? { allDay: true, endDayKey: e.endDayKey }
      : { allDay: true }
  return isFullDaySpan(e.startMin, e.endMin) ? { allDay: false } : {}
}

/* ── inbound: merge remote events into the week ──────────────────────── */
export interface PullResult {
  blocks: Block[]
  added: number
  updated: number
  removed: number
}

export function mergePull(
  blocks: Block[],
  events: RemoteEvent[],
  calendars: ConnectedCalendar[],
  window: { startKey: string; endKey: string },
  /** `calId:eventId` the user deleted or took ownership of — neither
      re-added nor matched, so any lingering local copy is also cleared. */
  dismissed?: ReadonlySet<string>
): PullResult {
  const calIds = new Set(calendars.map((c) => c.id))
  const tagFor = new Map(calendars.map((c) => [c.id, c.defaultTag ?? 'work']))
  const remote = new Map<string, RemoteEvent>()
  for (const e of events) {
    if (e.mewBlockId) continue // ours — already in the week as the source block
    const key = `${e.calId}:${e.eventId}`
    if (dismissed?.has(key)) continue // user deleted or took ownership — don't resurrect
    remote.set(key, e)
  }

  let added = 0
  let updated = 0
  let removed = 0
  const out: Block[] = []

  for (const b of blocks) {
    if (!b.external || !calIds.has(b.external.calId)) {
      out.push(b)
      continue
    }
    const key = `${b.external.calId}:${b.external.eventId}`
    const e = remote.get(key)
    if (!e) {
      /* inside the window and absent remotely → the event was deleted. A
         multi-day span that began before the window still reaches into it */
      if ((b.endDayKey ?? b.dayKey) >= window.startKey && b.dayKey < window.endKey) {
        removed++
        continue
      }
      out.push(b)
      continue
    }
    remote.delete(key)
    const startMin = e.allDay ? 0 : e.startMin
    const endMin = e.allDay ? 0 : e.endMin
    const kind = kindFields(e)
    const kindChanged = isAllDay(b) !== !!e.allDay
    if (
      b.title !== e.title ||
      b.dayKey !== e.dayKey ||
      b.startMin !== startMin ||
      b.endMin !== endMin ||
      (b.optional ?? false) !== (e.optional ?? false) ||
      kindChanged ||
      b.endDayKey !== kind.endDayKey
    ) {
      updated++
      const { allDay: _kind, endDayKey: _last, ...rest } = b
      out.push({
        ...rest,
        title: e.title,
        dayKey: e.dayKey,
        startMin,
        endMin,
        optional: e.optional,
        /* the kind flipped: all-day turns tag-neutral, timed takes the
           calendar's default back */
        ...(kindChanged ? { tag: e.allDay ? ALL_DAY_TAG : (tagFor.get(e.calId) ?? 'work') } : {}),
        /* a block that was ever classified keeps an explicit verdict, so a
           healed block the calendar calls timed is never healed again */
        ...(b.allDay != null && !e.allDay ? { allDay: false } : kind),
      })
    } else {
      out.push(b)
    }
  }

  for (const e of remote.values()) {
    added++
    out.push({
      id: uid(),
      title: e.title,
      tag: e.allDay ? ALL_DAY_TAG : (tagFor.get(e.calId) ?? 'work'),
      dayKey: e.dayKey,
      startMin: e.allDay ? 0 : e.startMin,
      endMin: e.allDay ? 0 : e.endMin,
      protected: false,
      status: 'open',
      calendarRefs: [e.calId],
      estimateSource: 'user',
      external: { calId: e.calId, eventId: e.eventId },
      ...(e.optional ? { optional: true } : {}),
      ...kindFields(e),
    })
  }

  return { blocks: out, added, updated, removed }
}

/* ── repair: adopt blocks orphaned by a vanished source calendar ───────
   A block pulled in from a calendar carries `external` so the push NEVER
   exports it back — it already lives there. If that source calendar is later
   removed WITHOUT the full disconnect cleanup (a restored backup, a dev-hook
   settings wipe), the marker dangles: the block still projects in previews,
   but planPush skips it forever — present in MEW, invisible to sync, and
   nothing on screen says why. Ownership follows the source: source gone ⇒
   the block becomes MEW's own and flows out per the routing matrix again. */
export function adoptOrphanedExternals(
  blocks: Block[],
  calendars: ConnectedCalendar[]
): { blocks: Block[]; adopted: number } {
  const live = new Set(calendars.map((c) => c.id))
  let adopted = 0
  const out = blocks.map((b) => {
    if (!b.external || live.has(b.external.calId)) return b
    adopted++
    const { external: _dangling, ...rest } = b
    return { ...rest, calendarRefs: b.calendarRefs.filter((id) => live.has(id)) }
  })
  return adopted ? { blocks: out, adopted } : { blocks, adopted: 0 }
}

/* ── repair: heal all-day entries a pre-#27 pull stored as 0:00–23:59 ──
   Before #27 an all-day event arrived clamped into a timed full-day block —
   it hijacked the dial's countdown, inflated the day's hours and fired false
   conflict nudges. Every stored external block of that shape becomes the
   all-day label it always was, on load, with no re-sync. Once: only a block
   never classified (allDay undefined) qualifies; a later pull that finds one
   really timed writes allDay: false, so the heal never re-applies to it. Runs
   BEFORE the orphan sweep — a healed label adopted as native must still never
   be pushed. Same array back when nothing heals. */
export function healAllDayBlocks(blocks: Block[]): { blocks: Block[]; healed: number } {
  let healed = 0
  const out = blocks.map((b) => {
    if (!b.external || b.allDay !== undefined || !isFullDaySpan(b.startMin, b.endMin)) return b
    healed++
    return { ...b, tag: ALL_DAY_TAG, startMin: 0, endMin: 0, allDay: true }
  })
  return healed ? { blocks: out, healed } : { blocks, healed: 0 }
}
