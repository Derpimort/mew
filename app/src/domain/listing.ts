/* The itemized calendar readout (#333) — MEW's eyes on the week. Pure: turns
   the live blocks of a day (or the week ahead) into an addressable, itemized
   list the model reads back and edits from, and the keyless floor shows
   verbatim. Read-only by construction — it returns a description, never a
   mutation, and takes no snapshot.

   A done block is a mew: it is LISTED, marked with a ✓, never hidden — the
   transcript's invisible-done-block confusion (a "gone" block that was only
   finished) must not recur. The exact title + start time on each line are the
   handle edit_block / move_task / remove_blocks target by (query + at), so a
   readout is enough to act on the right block instead of fuzzy-guessing. */

import type { Block, Tag } from './types'
import { addDaysKey, fmtDowLong, fmtTime } from './time'
import { liveNow } from './liveNow'
import { allDayOn, blocksForDay, contextMarkers, isAllDay, isBackground, isFixedTime } from './week'

export interface ListingScope {
  /** The days to itemize, in display order (execListBlocks resolves offsets). */
  dayKeys: string[]
  todayKey: string
  /** Optional single-tag filter — list only blocks of this tag. */
  tag?: Tag
  /** How a block's title reads (SEC 5: the model reads a calendar's event quoted,
      with its calendar); absent, the title as written. */
  title?: (b: Block) => string
}

/** How a block reads beyond its time + title: the tag, then the flags that
    decide whether/how it can be targeted — `calendar` isn't the user's to
    change, `fixed` owns its slot, `optional` holds no time, `background` holds
    the clock not the user, plus a due time when set. Deliberately mirrors the
    vocabulary of week.contextMarkers (the week-context dump the model already
    reads) so a block looks the same in both places; status is the one thing it
    omits, because the readout carries that as the ✓ on the line. */
function descriptor(b: Block): string {
  /* an all-day entry is a label on the day, tag-neutral (#27): the very
     markers the week context shows the model, so both read the same */
  if (isAllDay(b)) return contextMarkers(b)
  const parts: string[] = [b.tag]
  if (b.external) parts.push('calendar')
  else if (isFixedTime(b)) parts.push('fixed')
  if (b.optional) parts.push('optional')
  if (isBackground(b)) parts.push('background')
  if (b.due != null) parts.push(`due ${fmtTime(b.due)}`)
  return parts.join(', ')
}

/** One block → its list line: exact start–end, exact title, the descriptor, and
    a trailing ✓ when the block is done (a done block is still listed). */
function line(b: Block, title: (b: Block) => string): string {
  const done = b.status === 'done' ? ' ✓' : ''
  const when = isAllDay(b) ? 'all day' : `${fmtTime(b.startMin)}–${fmtTime(b.endMin)}`
  return `- ${when} ${title(b)} [${descriptor(b)}]${done}`
}

function dayLabel(key: string, todayKey: string): string {
  if (key === todayKey) return 'today'
  if (key === addDaysKey(todayKey, 1)) return 'tomorrow'
  return fmtDowLong(key).toLowerCase()
}

/** Task 94, B8: the day's completed and open counts, through liveNow's rules. */
export function progressReadout(blocks: Block[], todayKey: string): string {
  const live = liveNow(blocks, todayKey, 0)
  const done = blocks
    .filter((b) => b.dayKey === todayKey && b.status === 'done' && b.tag !== 'rest' && !isAllDay(b))
    .sort((a, b) => a.startMin - b.startMin)
    .map((b) => b.title)
  return `Today: ${live.mewsToday === 1 ? '1 mew' : `${live.mewsToday} mews`} · ${live.openToday === 1 ? '1 open block' : `${live.openToday} open blocks`} left.${done.length ? ` Done: ${done.join(', ')}.` : ''}`
}

const freeSpan = (min: number) => {
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const rest = min % 60
  return rest ? `${h}h ${rest} min` : `${h}h`
}

/** Task 94, B1: the block in progress or the next open one, and the free time
   around it. Background and optional entries hold no clock for the owner. The
   free-at read counts a done block's span as busy; the next-open read skips it. */
export function nextReadout(
  blocks: Block[],
  scope: { todayKey: string; dayKey?: string; nowMin: number; atMin?: number }
): string {
  const { todayKey, nowMin, atMin } = scope
  const dayKey = scope.dayKey ?? todayKey
  const timed = blocks
    .filter((b) => b.dayKey === dayKey && !isAllDay(b) && !isBackground(b) && !b.optional)
    .sort((a, b) => a.startMin - b.startMin)
  const open = timed.filter((b) => b.status !== 'done')
  const onAt = (min: number, openOnly: boolean) =>
    (openOnly ? open : timed).find((b) => b.startMin <= min && b.endMin > min)
  /* a busy run, not just the first block's end: back-to-back and overlaps */
  const freeAfter = (min: number) => {
    let free = min
    for (const b of timed) if (b.startMin <= free && b.endMin > free) free = b.endMin
    return free
  }

  if (atMin != null) {
    const on = onAt(atMin, false)
    if (on)
      return `${on.title} is on at ${fmtTime(atMin)}, ${fmtTime(on.startMin)}–${fmtTime(on.endMin)}. You're free at ${fmtTime(freeAfter(on.endMin))}.`
    const next = open.find((b) => b.startMin > atMin)
    if (next)
      return `You're free at ${fmtTime(atMin)} for ${freeSpan(next.startMin - atMin)}, until ${next.title} at ${fmtTime(next.startMin)}.`
    return `You're free at ${fmtTime(atMin)}; the rest of ${dayLabel(dayKey, todayKey)} is open.`
  }

  const now = onAt(nowMin, true)
  if (now)
    return `${now.title} is on now, ${fmtTime(now.startMin)}–${fmtTime(now.endMin)}. You're free at ${fmtTime(freeAfter(now.endMin))}.`
  const next = open.find((b) => b.startMin > nowMin)
  if (next)
    return `Next is ${next.title} at ${fmtTime(next.startMin)}. You're free for ${freeSpan(next.startMin - nowMin)} until then.`
  return 'The rest of today is open.'
}

/** Build the itemized readout. A single day → a lead line + that day's blocks,
    or a clear-day line; the week → a lead line + a labelled section per
    non-empty day (empty days are skipped; an all-clear week says so). Positive
    voice throughout — a clear day is open space, never a lack. */
export function listReadout(blocks: Block[], scope: ListingScope): string {
  const { dayKeys, todayKey, tag, title = (b: Block) => b.title } = scope
  const lineOf = (b: Block) => line(b, title)
  const tagNote = tag ? ` tagged ${tag}` : ''
  const forDay = (key: string): Block[] => {
    /* all-day labels lead their day — EVERY day a span covers (a Mon–Wed OOO
       reads on Tuesday too); tag-neutral, so a tag filter never lists them */
    if (tag) return blocksForDay(blocks, key).filter((b) => !isAllDay(b) && b.tag === tag)
    return [...allDayOn(blocks, key), ...blocksForDay(blocks, key).filter((b) => !isAllDay(b))]
  }

  if (dayKeys.length === 1) {
    const key = dayKeys[0]
    const label = dayLabel(key, todayKey)
    const day = forDay(key)
    if (!day.length)
      return tagNote
        ? `${label} is clear of blocks${tagNote} so far.`
        : `${label} is clear — a blank page so far.`
    return [`here's ${label}${tagNote}:`, ...day.map(lineOf)].join('\n')
  }

  const sections: string[] = []
  for (const key of dayKeys) {
    const day = forDay(key)
    if (!day.length) continue
    sections.push(`${dayLabel(key, todayKey)}:`, ...day.map(lineOf))
  }
  if (!sections.length)
    return tagNote
      ? `your week is clear of blocks${tagNote} so far.`
      : `your week is clear — a blank page so far.`
  return [`here's your week${tagNote}:`, ...sections].join('\n')
}
