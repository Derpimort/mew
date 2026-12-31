/* What a nudge card is about, for its actions' names (task 92). A card's
   actions read "keep as is" or "leave it open" on screen, beside the card's
   words. A screen reader that lists the page's buttons hears each name alone,
   so each carries its subject: "keep as is: Thursday's plan", "leave it open:
   Inbox sweep". The subject comes from the card's payload: the block, the
   capture, the rule or the day it is about, or the card's own label when it
   names none. */

import type { Block, Capture, ChatMessage } from '../../domain/types'
import { fmtDowLong } from '../../domain/time'

const text = (v: string | number | undefined): string =>
  typeof v === 'string' ? v.split('—')[0].trim() : ''

/** The block, capture or day a nudge card is about, in a few words. */
export function nudgeSubject(
  msg: ChatMessage,
  blocks: readonly Block[],
  captures: readonly Capture[],
  todayKey: string
): string {
  const p = msg.payload ?? {}
  /* the done-block ask lists its blocks, all of one title */
  const blockId = text(p.blockId) || text(p.restId) || text(p.doneIds).split(',')[0]
  const block = blockId ? blocks.find((b) => b.id === blockId) : undefined
  if (block) return text(block.title)
  const capture = p.captureId ? captures.find((c) => c.id === p.captureId) : undefined
  if (capture) return text(capture.title)
  const named = text(p.title) || text(p.label) || text(p.match)
  if (named) return named
  const day = text(p.dayKey)
  if (day) return day === todayKey ? 'today’s plan' : `${fmtDowLong(day)}’s plan`
  return msg.nudgeLabel ?? msg.nudgeType ?? 'this nudge'
}
