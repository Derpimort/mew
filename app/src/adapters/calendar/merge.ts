/* The calendar's pure merge side: the pull diff (mergePull), the sync window,
   and the two load-time repairs. They stay in the first-load bundle because the
   store runs them synchronously: hydrate heals and sweeps, the .ics import and
   the simulated pull merge in place. The network side (sync.ts's runSync and
   push planning, google.ts, ics.ts) loads on first calendar use through
   live.ts (PERF 1). */

import type { Block, CalendarLink, ConnectedCalendar, Tag } from '../../domain/types'
import { addDaysKey, dayKey, mondayOf, uid } from '../../domain/time'
import { isAllDay } from '../../domain/week'
import type { RemoteEvent } from './types'
import { linkKeys, linksOf, MORNING_PIECE } from '../../domain/calendarLinks'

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

/* ── meetings: one block per meeting, whichever calendars carry it (#80) ──
   A meeting invited onto two connected calendars arrives as two events. They
   are one meeting when both copies carry the provider's iCalUID and it
   matches, or, where either lacks one, when the span and the title match.
   The span is part of every match (a recurring series shares one iCalUID
   across its instances), and two events on the SAME calendar are always two
   meetings. Members keep the calendars' Settings order: a new block follows
   the first copy, and the rest ride along in `external.alsoOn`.
   An .ics file merges alone, and a live pull merges the live calendars alone
   (task 99), so a block can carry copies of calendars outside the merge: the
   merge keeps those, and a meeting such a block holds joins it (`hosts`). A
   block of the merge that such a block hosts folds into it, so a pair made
   before that rule, or a meeting moved on two calendars that catch up one
   merge at a time, ends as one block (round 2). A block from a live calendar
   keeps its event's iCalUID on the link (task 263), so a file meets it by UID
   as it meets a file's block; a link pulled before that holds none, and is
   met by title until the next pull stores it. */
interface Meeting {
  members: RemoteEvent[]
}

type Span = Pick<Block, 'dayKey' | 'startMin' | 'endMin' | 'allDay' | 'endDayKey'>
/* a block's span reads as its event's: a one-day entry holds no last day */
const spanKey = (e: Span): string =>
  `${e.dayKey}|${e.allDay ? 'all-day' : `${e.startMin}-${e.endMin}`}|${e.endDayKey && e.endDayKey > e.dayKey ? e.endDayKey : ''}`
const titleKey = (title: string): string => title.trim().toLowerCase()
const keyOf = (l: CalendarLink): string => `${l.calId}:${l.eventId}`

function sameMeeting(a: RemoteEvent, b: RemoteEvent): boolean {
  if (a.iCalUID && b.iCalUID) return a.iCalUID === b.iCalUID
  return titleKey(a.title) === titleKey(b.title)
}

function groupMeetings(events: RemoteEvent[], calendars: ConnectedCalendar[]): Meeting[] {
  const rank = new Map(calendars.map((c, i) => [c.id, i]))
  /* stable: each calendar's own listing order survives inside its rank */
  const ordered = [...events].sort(
    (a, b) => (rank.get(a.calId) ?? calendars.length) - (rank.get(b.calId) ?? calendars.length)
  )
  const bySpan = new Map<string, Meeting[]>()
  const out: Meeting[] = []
  for (const e of ordered) {
    const span = spanKey(e)
    const same = bySpan.get(span) ?? []
    const meeting = same.find(
      (m) => !m.members.some((o) => o.calId === e.calId) && sameMeeting(m.members[0], e)
    )
    if (meeting) {
      meeting.members.push(e)
      continue
    }
    const fresh: Meeting = { members: [e] }
    same.push(fresh)
    bySpan.set(span, same)
    out.push(fresh)
  }
  return out
}

/** Whether a block from calendars outside this merge holds the meeting `e`
    (task 99): the same span, and the same UID where both say one, else the
    same title, as `sameMeeting`. A file's event id is its UID (with
    "|<occurrence>" for a series' instance and MORNING_PIECE for a morning
    piece), so a block from a file says its meeting's UID, and a block from a
    live calendar says the UID its link holds (task 263). */
function hosts(b: Block, e: RemoteEvent): boolean {
  if (spanKey(b) !== spanKey(e)) return false
  const uids = linksOf(b.external).flatMap((l) => {
    const id = linkUid(l)
    return id ? [id] : []
  })
  const uid = e.iCalUID
  if (uid && uids.length) return uids.some((id) => sameUid(id, uid))
  return titleKey(b.title) === titleKey(e.title)
}

const isFile = (l: Pick<CalendarLink, 'calId'>): boolean => l.calId.startsWith('ics:')

/** The meeting's UID as a link holds it: a live link names it directly; a
    file's id carries it, with an occurrence or a morning-piece suffix. */
const linkUid = (l: CalendarLink): string => {
  if (!isFile(l)) return l.iCalUID ?? ''
  const id = l.eventId.endsWith(MORNING_PIECE)
    ? l.eventId.slice(0, -MORNING_PIECE.length)
    : l.eventId
  return id && !id.startsWith('|') ? id : ''
}

const sameUid = (a: string, b: string): boolean =>
  a === b || a.startsWith(`${b}|`) || b.startsWith(`${a}|`)

/** A block's link to one event. A live calendar's holds the event's iCalUID
    (task 263); a file's event id is its UID already. */
function linkOf(e: RemoteEvent): CalendarLink {
  return {
    calId: e.calId,
    eventId: e.eventId,
    ...(e.iCalUID && !isFile(e) ? { iCalUID: e.iCalUID } : {}),
  }
}

/** A block's links as a merge compares them: each copy and the UID it holds. */
const linkSigns = (external: Block['external']): string[] =>
  linksOf(external).map((l) => JSON.stringify([keyOf(l), l.iCalUID ?? '']))

/** The link a block keeps for a meeting, following `followed`. */
function linkFor(followed: RemoteEvent, m: Meeting): NonNullable<Block['external']> {
  const alsoOn = m.members.filter((e) => e !== followed).map(linkOf)
  return { ...linkOf(followed), ...(alsoOn.length ? { alsoOn } : {}) }
}

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i])

/** A block's links once a merge has read `m`: its copies outside the merge
    stay in their place, its copies here are the meeting's (with the UID each
    event holds now), and it follows its own copy while it has one, else `e`. */
function withCopies(
  external: NonNullable<Block['external']>,
  m: Meeting,
  e: RemoteEvent,
  here: (l: CalendarLink) => boolean
): NonNullable<Block['external']> {
  const listed = new Map(m.members.map((x) => [keyOf(x), x]))
  const kept = linksOf(external)
    .filter((l) => !here(l) || listed.has(keyOf(l)))
    .map((l) => {
      const x = listed.get(keyOf(l))
      return x ? linkOf(x) : l
    })
  for (const x of m.members) if (!kept.some((l) => keyOf(l) === keyOf(x))) kept.push(linkOf(x))
  const lead =
    kept.find((l) => keyOf(l) === keyOf(external)) ?? kept.find((l) => keyOf(l) === keyOf(e))!
  const rest = kept.filter((l) => l !== lead)
  return { ...lead, ...(rest.length ? { alsoOn: rest } : {}) }
}

/* ── inbound: merge remote events into the week ──────────────────────── */
export interface PullResult {
  blocks: Block[]
  added: number
  updated: number
  removed: number
  /** of `updated`: meetings that joined a block from calendars outside this
      merge (task 99), for the import's receipt to name */
  joined: number
  /** task 99 (round 2): the blocks a moved copy left behind, each holding
      the meeting's copies on calendars outside this merge at the old time,
      with the day the moved copy went to (the import's receipt says where
      each stays, and names its day when the two differ) */
  stayed: { block: Block; movedTo: string }[]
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
  const here = (l: CalendarLink) => calIds.has(l.calId)
  /* a block's copies on calendars outside this merge (task 99) */
  const away = (b: Block) => linksOf(b.external).filter((l) => !here(l))
  const tagFor = new Map(calendars.map((c) => [c.id, c.defaultTag ?? 'work']))
  /* one entry per calId:eventId, the last listing of it winning */
  const listed = new Map<string, RemoteEvent>()
  for (const e of events) {
    if (e.mewBlockId) continue // ours — already in the week as the source block
    const key = `${e.calId}:${e.eventId}`
    if (dismissed?.has(key)) continue // user deleted or took ownership — don't resurrect
    listed.set(key, e)
  }
  const meetings = groupMeetings([...listed.values()], calendars)
  const meetingOf = new Map<string, Meeting>()
  for (const m of meetings) for (const e of m.members) meetingOf.set(`${e.calId}:${e.eventId}`, m)
  /* which block holds which meeting. A block matches by any copy it knows,
     the followed one first. A second block for a meeting another block holds
     (an earlier pull made one per calendar) folds into it, and a block marked
     done claims first, so the fold keeps the one the owner finished */
  const held = new Set<Meeting>()
  const claim = new Map<string, Meeting>()
  const folded = new Set<string>()
  const mine = blocks.filter((b) => linksOf(b.external).some(here))
  const doneFirst = [
    ...mine.filter((b) => b.status === 'done'),
    ...mine.filter((b) => b.status !== 'done'),
  ]
  for (const b of doneFirst) {
    const found = linkKeys(b.external)
      .map((k) => meetingOf.get(k))
      .filter((m): m is Meeting => m != null)
    /* a block that follows a copy outside this merge keeps that copy's time:
       a copy here at another time is a meeting of its own (task 99) */
    const m = found.find(
      (x) => !held.has(x) && (here(b.external!) || spanKey(x.members[0]) === spanKey(b))
    )
    if (m) {
      held.add(m)
      claim.set(b.id, m)
    } else if (found.length && !away(b).length) folded.add(b.id)
  }

  let added = 0
  let updated = 0
  let removed = 0
  let joined = 0
  const out: Block[] = []
  const stayed: { block: Block; movedTo: string }[] = []
  /* the blocks that follow a copy in this merge, at that copy's time: each
     may host a block from outside the merge for the same meeting */
  const followed: { id: string; e: RemoteEvent; counted: boolean }[] = []
  /* the block keeping only its copies outside this merge, if it has any */
  const awayOnly = (b: Block) => keepLinks(b, (calId) => !calIds.has(calId))

  for (const b of blocks) {
    if (!b.external || !linksOf(b.external).some(here)) {
      out.push(b)
      continue
    }
    const m = claim.get(b.id)
    if (!m) {
      /* outside the window the listing reads, a block stays as it is; inside
         it and absent remotely → the event was deleted. A multi-day span that
         began before the window still reaches into it */
      if (
        !folded.has(b.id) &&
        ((b.endDayKey ?? b.dayKey) < window.startKey || b.dayKey >= window.endKey)
      ) {
        out.push(b)
        continue
      }
      /* its copies here are gone, or a meeting at another time: the block
         stays on the calendars outside this merge (task 99) */
      const left = awayOnly(b)
      if (!left) {
        removed++
        continue
      }
      out.push(left)
      /* its copy here moved: the moved copy lands (or joins) on its own and
         counts there, once; this block stays at its time on the others */
      const moved = linkKeys(b.external)
        .map((k) => meetingOf.get(k))
        .find((x): x is Meeting => x != null)
      if (moved) stayed.push({ block: left, movedTo: moved.members[0].dayKey })
      else removed++
      continue
    }
    /* the copy this block follows: its own while that is listed, else the first */
    const own = b.external
    const e =
      m.members.find((x) => x.calId === own.calId && x.eventId === own.eventId) ?? m.members[0]
    /* task 99: the copy it follows here moved, so the block goes with it, and
       its copies outside this merge stay at their time, a block of their own */
    const others = away(b).length > 0
    const different = away(b).some((l) => {
      const uid = linkUid(l)
      return !!uid && !!e.iCalUID && !sameUid(uid, e.iCalUID)
    })
    const moved = here(own) && spanKey(e) !== spanKey(b)
    const split = others && (moved || different)
    if (split) {
      /* a move or a UID split counts once, as this block's update below */
      const left = {
        ...awayOnly(b)!,
        id: uid(),
        status: different && b.status === 'done' ? ('open' as const) : b.status,
      }
      out.push(left)
      if (moved && !different) stayed.push({ block: left, movedTo: e.dayKey })
    }
    const keeps = others && !split
    const external = keeps ? withCopies(own, m, e, here) : linkFor(e, m)
    const calendarRefs = keeps
      ? [...new Set(linksOf(external).map((l) => l.calId))]
      : m.members.map((x) => x.calId)
    /* a UID the link now holds is a change too: the next pull stores it on a
       link pulled before task 263, and moves nothing */
    const relinked =
      !sameList(linkSigns(b.external), linkSigns(external)) ||
      !sameList(b.calendarRefs, calendarRefs)
    /* a block that follows a copy outside this merge keeps its own words and
       time; only the copies it names can change */
    if (!here(own)) {
      if (relinked) {
        updated++
        out.push({ ...b, external, calendarRefs })
      } else out.push(b)
      continue
    }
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
      b.endDayKey !== kind.endDayKey ||
      relinked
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
        calendarRefs,
        external,
        /* the kind flipped: all-day turns tag-neutral, timed takes the
           calendar's default back */
        ...(kindChanged ? { tag: e.allDay ? ALL_DAY_TAG : (tagFor.get(e.calId) ?? 'work') } : {}),
        /* a block that was ever classified keeps an explicit verdict, so a
           healed block the calendar calls timed is never healed again */
        ...(b.allDay != null && !e.allDay ? { allDay: false } : kind),
      })
      followed.push({ id: b.id, e, counted: true })
    } else {
      out.push(b)
      followed.push({ id: b.id, e, counted: false })
    }
  }

  /* task 99 (round 2): a block of this merge, at the time of the copy it
     follows, and a block from calendars outside the merge that hosts the
     same meeting are one meeting. That is a pair from before this rule, or a
     meeting moved on two calendars that caught up one merge at a time. They
     fold into one that names every copy, as #288 folds a second block for a
     meeting: the one the owner marked done is kept, else this merge's */
  for (const f of followed) {
    const mineAt = out.findIndex((x) => x.id === f.id)
    const hostAt = out.findIndex(
      (x, n) => n !== mineAt && !!x.external && !linksOf(x.external).some(here) && hosts(x, f.e)
    )
    if (mineAt < 0 || hostAt < 0) continue
    const [keep, gone] =
      out[hostAt].status === 'done' && out[mineAt].status !== 'done'
        ? [out[hostAt], out[mineAt]]
        : [out[mineAt], out[hostAt]]
    const has = new Set(linkKeys(keep.external))
    const more = linksOf(gone.external).filter((l) => !has.has(keyOf(l)))
    out[out.indexOf(keep)] = {
      ...keep,
      external: { ...keep.external!, alsoOn: [...(keep.external!.alsoOn ?? []), ...more] },
      calendarRefs: [...new Set([...keep.calendarRefs, ...gone.calendarRefs])],
    }
    out.splice(out.indexOf(gone), 1)
    joined++
    /* one event: a block that already moved counted as updated */
    if (!f.counted) updated++
  }

  for (const m of meetings) {
    if (held.has(m)) continue
    const e = m.members[0]
    /* task 99: a meeting a block from calendars outside this merge holds (the
       same meeting in another .ics file, or on the live calendars under a
       file) joins that block, as two calendars' copies in one merge do */
    const at = out.findIndex((b) => b.external && !linksOf(b.external).some(here) && hosts(b, e))
    if (at >= 0) {
      const host = out[at]
      const copies = m.members.map(linkOf)
      out[at] = {
        ...host,
        external: { ...host.external!, alsoOn: [...(host.external!.alsoOn ?? []), ...copies] },
        calendarRefs: [...new Set([...host.calendarRefs, ...copies.map((c) => c.calId)])],
      }
      joined++
      updated++
      continue
    }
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
      calendarRefs: m.members.map((x) => x.calId),
      estimateSource: 'user',
      external: linkFor(e, m),
      ...(e.optional ? { optional: true } : {}),
      ...kindFields(e),
    })
  }

  return {
    blocks: out,
    added,
    updated,
    removed,
    joined,
    /* what a fold took in is no longer a block of its own */
    stayed: stayed.flatMap(({ block, movedTo }) =>
      out.filter((x) => x.id === block.id).map((b) => ({ block: b, movedTo }))
    ),
  }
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
): { blocks: Block[]; adopted: number; relinked: number } {
  const live = new Set(calendars.map((c) => c.id))
  let adopted = 0
  let relinked = 0
  const out = blocks.map((b) => {
    if (!b.external || live.has(b.external.calId)) return b
    /* a meeting another connected calendar still carries follows that copy */
    const kept = keepLinks(b, (calId) => live.has(calId))
    if (kept) {
      relinked++
      return kept
    }
    adopted++
    const { external: _dangling, ...rest } = b
    /* SEC 5b: the owner's copy now, its words still the calendar's */
    return {
      ...rest,
      takenFrom: b.external.calId,
      calendarRefs: b.calendarRefs.filter((id) => live.has(id)),
    }
  })
  return adopted || relinked
    ? { blocks: out, adopted, relinked }
    : { blocks, adopted: 0, relinked: 0 }
}

/** The block keeping only the links `keep` accepts, following the first of
    them; null when none is left (the block then leaves the calendar). */
function keepLinks(b: Block, keep: (calId: string) => boolean): Block | null {
  const [first, ...rest] = linksOf(b.external).filter((l) => keep(l.calId))
  if (!first) return null
  return {
    ...b,
    external: { ...first, ...(rest.length ? { alsoOn: rest } : {}) },
    calendarRefs: b.calendarRefs.filter(keep),
  }
}

/** A calendar disconnected: its own events leave the week, and a meeting
    another connected calendar also carries stays, following that copy. */
export function dropCalendar(
  blocks: Block[],
  calId: string
): { blocks: Block[]; removedIds: string[] } {
  const removedIds: string[] = []
  const out: Block[] = []
  for (const b of blocks) {
    if (!b.external || !linksOf(b.external).some((l) => l.calId === calId)) {
      out.push(b)
      continue
    }
    const kept = keepLinks(b, (id) => id !== calId)
    if (kept) out.push(kept)
    else removedIds.push(b.id)
  }
  return {
    blocks: removedIds.length || out.some((b, i) => b !== blocks[i]) ? out : blocks,
    removedIds,
  }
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
