/* Task 262 (review m4 of task 252): the drift's held note says where a held
   block sits. A block with a usual time is never moved to clear new work
   (ownStarts holds it wherever it sits), and the note says "keeps its usual
   time" only when it sits at its rule's time; anywhere else it says where the
   block stays and the usual time it is off, as a move's receipt does
   ("off its usual 20:30"). Neutral fixtures: gym, yoga, fitness. */

import { describe, expect, it } from 'vitest'
import type { Block, PrefPayload, PrefSpec } from '../types'
import { heldNote } from '../mover'
import { parseCommand } from '../parse'
import { parseWeeklyCount } from '../plainRules'

const AT = new Date(2026, 5, 9, 8, 31) // a Tuesday
const h = (hh: number, mm = 0) => hh * 60 + mm

/* gym's standing 9:00, as the keyless floor writes it: a time, a weekly count, a length */
const AT_NINE = (() => {
  const line = parseCommand('gym is always at 9am', AT)
  if (line.kind !== 'remember' || !line.pref) throw new Error('no rule')
  return line.pref
})()
const COUNT = parseWeeklyCount('gym 3 times a week, 60 min')!
const GYM: PrefPayload[] = [AT_NINE, COUNT.pref, ...(COUNT.more ?? [])]
const spec = (kind: PrefPayload['kind'], match: string, s: PrefSpec): PrefPayload => ({
  kind,
  match,
  value: match,
  stated: match,
  spec: s,
})
const YOGA = spec('anchor', 'yoga', { t: 'anchor', atMin: h(7), toleranceMin: 0 })
const FITNESS = spec('anchor', 'fitness', { t: 'anchor', atMin: h(17, 45), toleranceMin: 15 })

const block = (title: string, startMin: number): Block => ({
  id: title,
  title,
  tag: 'health',
  dayKey: '2026-06-09',
  startMin,
  endMin: startMin + 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})

describe('task 262: the held note says where a held block sits', () => {
  it('off its rule’s time (gym at 10:00, a standing 9:00): it stays at 10:00, and the note says so', () => {
    expect(heldNote([block('gym', h(10))], GYM)).toBe(
      ' — gym stays at 10:00 (off its usual 9:00), so it shares that time'
    )
  })

  it('(guard) at its rule’s time: today’s line', () => {
    expect(heldNote([block('gym', h(9))], GYM)).toBe(
      ' — gym keeps its usual time, so it shares that time'
    )
  })

  it('two held, one at its time and one off it: each is said as it sits', () => {
    expect(heldNote([block('yoga', h(7)), block('gym', h(10))], [...GYM, YOGA])).toBe(
      ' — yoga keeps its usual time and gym stays at 10:00 (off its usual 9:00), so they share that time'
    )
  })

  it('(guard) two held at their times: today’s line', () => {
    expect(heldNote([block('yoga', h(7)), block('gym', h(9))], [...GYM, YOGA])).toBe(
      ' — yoga and gym keep their usual time, so they share that time'
    )
  })

  it('an anchor with room either side is read at its time: fitness at 17:50, usually 17:45', () => {
    expect(heldNote([block('fitness', h(17, 50))], [FITNESS])).toBe(
      ' — fitness stays at 17:50 (off its usual 17:45), so it shares that time'
    )
  })
})
