/* Task 81: a recurring series keeps going. A series (#159) is materialized as
   dated blocks; this pass, run at each start and at each day rollover, fills
   every live series through today + SERIES_AHEAD_WEEKS, so a series made long
   ago reaches as far ahead as one made today.

   Each series keeps a mark (Settings.seriesFill): the day its rule counts
   from, and the last day it has been filled through. A day at or before
   `through` is never filled again, so an occurrence the owner deleted or
   moved stays as they left it. A new occurrence's id is the series id and its
   day, so a second pass over the same days, or one that runs again after its
   mark was lost, makes the same block and never a second one.

   A series with no mark yet (made before this pass existed, or restored from
   an older backup) is read from its blocks: filled through its last one, and
   counted from its newest occurrence, the one furthest ahead and so the one
   least likely to have been moved (its weekday and its interval's phase), or
   from its first block when its rule has a COUNT, which counts from there.
   It is filled only while it still has an open occurrence today or later,
   so a series removed under an older MEW stays removed.

   The same reading holds for a series with a mark: once its fill has reached
   today, nothing open from today on means it is over (everything ahead was
   cleared, or it ended), and it stays as it is. A mark behind today (MEW was
   closed past its last day) still fills.

   Task 186: an older MEW made a series through 52 weeks from its first day
   (a split's tail with the series it was split from), so a series with no
   mark counts as filled through that day at least: an occurrence the owner
   removed in it, one of the last ones too, stays removed, and the fill goes
   on after it. Pure. */

import { wordsMark } from './outsideText'
import { expandRrule, RRULE_DEFAULT_WEEKS } from './recurrence'
import { addDaysKey } from './time'
import type { Block } from './types'
import { place } from './week'

/** How far ahead every live series is filled: the same 52 weeks a new series
    gets when it is made, so an old series and a new one reach equally far,
    and the line that confirms a series ("… through <date>") stays true. */
export const SERIES_AHEAD_WEEKS = RRULE_DEFAULT_WEEKS

export interface SeriesFill {
  /** the day the series' rule counts from (its interval phase and COUNT) */
  from: string
  /** the last day the series has been filled through */
  through: string
}

export interface SeriesFillResult {
  blocks: Block[]
  /** the occurrences this pass made */
  added: Block[]
  /** task 186: the ones it made on a start that found no mark at all (an
      older MEW's profile, or its backup restored), which that start says */
  fresh: Block[]
  /** every live series' mark after the pass; series with no block left drop out */
  fill: Record<string, SeriesFill>
  /** the marks differ from the ones passed in */
  changed: boolean
}

/** The id of a series' occurrence on a day: the same on every pass. */
export const occurrenceId = (seriesId: string, day: string) => `${seriesId}-${day}`

const byDay = (a: Block, b: Block) =>
  a.dayKey.localeCompare(b.dayKey) || a.startMin - b.startMin || a.id.localeCompare(b.id)

export function fillSeries(
  blocks: Block[],
  fill: Record<string, SeriesFill> | undefined,
  todayKey: string
): SeriesFillResult {
  const horizon = addDaysKey(todayKey, SERIES_AHEAD_WEEKS * 7)
  const series = new Map<string, Block[]>()
  for (const b of blocks) {
    if (!b.recurringBlockId || !b.rrule) continue
    const members = series.get(b.recurringBlockId)
    if (members) members.push(b)
    else series.set(b.recurringBlockId, [b])
  }
  const ids = new Set(blocks.map((b) => b.id))
  const added: Block[] = []
  const fresh: Block[] = []
  const next: Record<string, SeriesFill> = {}
  /* a split's head ends the day before its tail's first day */
  const heads = new Map<string, string>()
  for (const [sid, members] of series) {
    members.sort(byDay)
    const until = members.find((b) => b.rrule!.until)?.rrule!.until
    if (until) heads.set(addDaysKey(until, 1), sid)
  }
  const firstOf = (sid: string, hops = 9): string => {
    const day = series.get(sid)![0].dayKey
    const head = heads.get(day)
    return head && head !== sid && hops ? firstOf(head, hops - 1) : day
  }
  /* review M1: an older MEW kept no mark at all. Once any series has one,
     this MEW made or filled them, and one with none is a split's tail made
     here ("this & following" gives it a new id), so nothing is fresh */
  const older = !fill || !Object.keys(fill).length
  for (const [sid, members] of series) {
    const mark = fill?.[sid]
    const openAhead = members.some((b) => b.status === 'open' && b.dayKey >= todayKey)
    if (!mark && !openAhead) continue
    if (mark && mark.through >= todayKey && !openAhead) {
      next[sid] = { from: mark.from, through: mark.through }
      continue
    }
    /* the newest occurrence carries the series as it is now: its rule (a
       split's head ends the day before, an end date) and its time and title
       (a whole-series edit). A rolled original kept its old rule, so it never
       speaks for the series; one left with rolled originals alone (its
       copies removed) stays as it is. */
    const latest = members.filter((b) => b.status !== 'rolled').pop()
    const from = mark?.from ?? (latest && latest.rrule!.count == null ? latest : members[0]).dayKey
    const last = members[members.length - 1].dayKey
    const made = addDaysKey(firstOf(sid), SERIES_AHEAD_WEEKS * 7)
    const through = mark?.through ?? (last > made ? last : made)
    if (!latest || through >= horizon) {
      next[sid] = { from, through }
      continue
    }
    const start = addDaysKey(through, 1) > todayKey ? addDaysKey(through, 1) : todayKey
    const taken = new Set(members.map((b) => b.dayKey))
    for (const occ of expandRrule(
      latest.rrule!,
      from,
      latest.startMin,
      latest.endMin - latest.startMin,
      start,
      horizon
    )) {
      const id = occurrenceId(sid, occ.dayKey)
      if (taken.has(occ.dayKey) || ids.has(id)) continue
      const placed = place(blocks, {
        title: latest.title,
        tag: latest.tag,
        dayKey: occ.dayKey,
        startMin: occ.startMin,
        endMin: occ.endMin,
        protected: latest.protected,
        attention: latest.attention,
        due: latest.due,
        recurringBlockId: sid,
        rrule: latest.rrule,
        ...wordsMark(latest),
      })
      if (!placed) continue
      const block = { ...placed, id }
      added.push(block)
      if (older) fresh.push(block)
      ids.add(id)
    }
    next[sid] = { from, through: horizon }
  }
  const before = fill ?? {}
  const changed =
    Object.keys(next).length !== Object.keys(before).length ||
    Object.entries(next).some(
      ([sid, m]) => before[sid]?.from !== m.from || before[sid]?.through !== m.through
    )
  return {
    blocks: added.length ? [...blocks, ...added] : blocks,
    added,
    fresh,
    fill: next,
    changed,
  }
}
