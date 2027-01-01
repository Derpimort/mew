/* The slots the morning's offers and their chips read. */

import type { Block } from '../types'
import { findFreeSlot } from '../week'
import { addDaysKey } from '../time'

/** The slot an open block was offered, while it is ahead and still free; else
    the next free span: today from a quarter hour on, while the owner's day is
    on (`eodMin`, engine.ts dayEndOf), then the next three days from 9:00, as
    the evening's offer searched. The morning's settle and the chip's tap both
    read it (a tap on "Today at 16:00" after 16:00 has gone, or been taken,
    finds the next one). */
export function carrySlot(
  blocks: Block[],
  todayKey: string,
  nowMin: number,
  eodMin: number,
  b: Block,
  toDayKey: string,
  toStartMin: number
): { toDayKey: string; toStartMin: number } | null {
  const dur = b.endMin - b.startMin
  const ahead = toDayKey > todayKey || (toDayKey === todayKey && toStartMin >= nowMin)
  if (ahead && findFreeSlot(blocks, toDayKey, dur, toStartMin, toStartMin + dur))
    return { toDayKey, toStartMin }
  /* past the day's end the search starts tomorrow, as the evening's offer did */
  if (nowMin < eodMin) {
    const today = findFreeSlot(blocks, todayKey, dur, Math.max(nowMin + 15, 9 * 60), eodMin)
    if (today) return { toDayKey: todayKey, toStartMin: today.startMin }
  }
  for (let i = 1; i <= 3; i++) {
    const key = addDaysKey(todayKey, i)
    const slot = findFreeSlot(blocks, key, dur, 9 * 60)
    if (slot) return { toDayKey: key, toStartMin: slot.startMin }
  }
  return null
}

/** A starter's 25 minutes: the slot it was offered while it is ahead and
    still free; else the next free 25 minutes today from a quarter hour on
    (8:00 at the earliest), else tomorrow from 9:00. The offer (engine.ts
    buildCtx), the morning's settle and the chip's tap all read it, so a tap
    on "Starter today 8:00" at 8:30 finds the next one. */
export function starterSlot(
  blocks: Block[],
  todayKey: string,
  nowMin: number,
  offered?: { dayKey: string; startMin: number }
): { dayKey: string; startMin: number } | null {
  if (offered) {
    const ahead =
      offered.dayKey > todayKey || (offered.dayKey === todayKey && offered.startMin >= nowMin)
    if (ahead && findFreeSlot(blocks, offered.dayKey, 25, offered.startMin, offered.startMin + 25))
      return offered
  }
  const today = findFreeSlot(blocks, todayKey, 25, Math.max(nowMin + 15, 8 * 60))
  if (today) return { dayKey: todayKey, startMin: today.startMin }
  const tomorrow = addDaysKey(todayKey, 1)
  const next = findFreeSlot(blocks, tomorrow, 25, 9 * 60)
  return next ? { dayKey: tomorrow, startMin: next.startMin } : null
}
