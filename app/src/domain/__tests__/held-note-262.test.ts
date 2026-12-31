/* Task 262 (review m4 of task 252): the drift's held note says where a held
   block sits. A block with a usual time is never moved to clear new work
   (ownStarts holds it wherever it sits), and the note says "keeps its usual
   time" only when it sits at its rule's time; anywhere else it says where the
   block stays: "(off its usual 9:00)" where a move's receipt would say it
   (review Y1: past the rule's room, by the receipt's own test), and "near its
   usual 17:45" inside that room. Neutral fixtures: gym, yoga, fitness, lunch. */

import { describe, expect, it } from 'vitest'
import type { Block, PrefPayload, PrefSpec } from '../types'
import { heldNote, ruleBentBy } from '../mover'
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

  /* review Y1: "(off its usual …)" is said where the move receipt says it,
     by the receipt's own test (ruleBentBy): past the rule's room. Inside it,
     off the minute, the block is near its usual time. Changed assertion:
     this row read "fitness stays at 17:50 (off its usual 17:45)". */
  it('an anchor with room either side, inside that room: fitness at 17:50 is near its usual 17:45', () => {
    expect(heldNote([block('fitness', h(17, 50))], [FITNESS])).toBe(
      ' — fitness stays at 17:50, near its usual 17:45, so it shares that time'
    )
  })

  it('review Y1: the held note says "off its usual" exactly where the move receipt’s test does', () => {
    const starts = [h(17, 30), h(17, 40), h(17, 50), h(18), h(18, 1), h(18, 30)]
    const read = (start: number) => ({
      start,
      note: heldNote([block('fitness', start)], [FITNESS]).includes('(off its usual'),
      receipt: ruleBentBy(block('fitness', start), start, [FITNESS]) != null,
    })
    expect(
      starts.map(read).map((r) => `${r.start}: ${r.receipt}`),
      '(premise) the receipt bends the rule past 15 minutes alone'
    ).toEqual([
      '1050: false',
      '1060: false',
      '1070: false',
      '1080: false',
      '1081: true',
      '1110: true',
    ])
    expect(starts.map(read).filter((r) => r.note !== r.receipt)).toEqual([])
  })

  it('(guard) a standing time the receipt reads to the minute: gym at 9:10 is off its usual 9:00, as the receipt says', () => {
    expect(ruleBentBy(block('gym', h(9, 10)), h(9, 10), GYM), '(premise) the receipt').toBe(
      'gym is usually 9:00'
    )
    expect(heldNote([block('gym', h(9, 10))], GYM)).toBe(
      ' — gym stays at 9:10 (off its usual 9:00), so it shares that time'
    )
  })

  /* review Y1: a meal is left to its window's own note by the receipt's test,
     so a held meal is read against its anchor's room */
  it('review Y1: a meal’s anchor, inside its room and past it', () => {
    const LUNCH = spec('anchor', 'lunch', { t: 'anchor', atMin: h(12, 30), toleranceMin: 15 })
    expect(heldNote([block('lunch', h(14))], [LUNCH])).toBe(
      ' — lunch stays at 14:00 (off its usual 12:30), so it shares that time'
    )
    expect(heldNote([block('lunch', h(12, 40))], [LUNCH])).toBe(
      ' — lunch stays at 12:40, near its usual 12:30, so it shares that time'
    )
  })
})
