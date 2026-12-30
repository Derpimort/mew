import { describe, expect, it } from 'vitest'
import { liveNow } from '../../../domain/liveNow'
import type { Block } from '../../../domain/types'
import { durationLabel, nowPanelModel, offDayPanelModel } from '../nowPanelModel'

const DAY = '2026-09-16'
function block(id: string, title: string, startMin: number, endMin: number): Block {
  return {
    id,
    title,
    tag: 'work',
    dayKey: DAY,
    startMin,
    endMin,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
  }
}

const work = block('work', 'Feature work — deep work', 8 * 60 + 20, 16 * 60 + 45)
const next = block('next', 'Personal time', 16 * 60 + 45, 18 * 60)

describe('Now panel fields', () => {
  it('names the running block, its range, time left and next block', () => {
    const model = nowPanelModel(liveNow([work, next], DAY, 12 * 60 + 12), 12 * 60 + 12)
    expect(model).toEqual({
      kind: 'running',
      blockId: 'work',
      eyebrow: 'NOW · 12:12',
      title: 'Feature work',
      range: '8:20 – 16:45',
      timeLeft: '4h 33m left',
      nextLine: 'Next: Personal time at 16:45',
    })
  })

  it('uses the next block and the size of a gap', () => {
    const later = block('later', 'Lunch', 13 * 60, 13 * 60 + 45)
    const model = nowPanelModel(liveNow([later], DAY, 12 * 60 + 12), 12 * 60 + 12)
    expect(model).toMatchObject({
      kind: 'gap',
      blockId: 'later',
      title: 'Lunch',
      range: '13:00 – 13:45',
      timeLeft: 'in 48m',
      nextLine: 'Open time until 13:00',
    })
  })

  it('stays positive and explicit at the end of the day', () => {
    const model = nowPanelModel(liveNow([work], DAY, 23 * 60), 23 * 60)
    expect(model).toEqual({
      kind: 'clear',
      eyebrow: 'TODAY',
      title: 'Nothing on the clock.',
      range: 'The rest of today',
      timeLeft: 'open time',
      nextLine: '',
    })
  })

  it('names one mew in the singular', () => {
    const done = { ...work, status: 'done' as const }
    const model = nowPanelModel(liveNow([done], DAY, 23 * 60), 23 * 60)
    expect(model.nextLine).toBe('1 mew today')
  })

  it('describes past and future days by date with no live NOW or countdown', () => {
    for (const day of ['2026-09-14', '2026-09-18']) {
      const model = offDayPanelModel(
        [
          { ...work, dayKey: day },
          { ...next, dayKey: day },
        ],
        day,
        day < DAY ? 'past' : 'future'
      )
      expect(model.eyebrow).not.toContain('NOW')
      expect(model.eyebrow).not.toContain('NEXT')
      expect(model.eyebrow).toContain('SEP')
      expect(model.timeLeft).toBe('on this day')
      expect(model.timeLeft).not.toContain('in ')
      expect(model.nextLine).toBe('2 blocks on this day')
      /* the panel names the day's first block, and its title opens that one */
      expect(model.blockId).toBe('work')
    }
  })

  it('keeps empty-day copy positive and specific to past or future', () => {
    expect(offDayPanelModel([], '2026-09-14', 'past').blockId).toBeUndefined()
    expect(offDayPanelModel([], '2026-09-14', 'past')).toMatchObject({
      title: 'A clear day.',
      range: '',
      timeLeft: '',
      nextLine: '',
    })
    expect(offDayPanelModel([], '2026-09-18', 'future')).toMatchObject({
      title: 'A clear day.',
      range: 'Open time all day',
      timeLeft: '',
      nextLine: 'Room for whatever you choose.',
    })
  })

  it('formats whole hours without a dangling zero', () => {
    expect(durationLabel(60)).toBe('1h')
    expect(durationLabel(95)).toBe('1h 35m')
    expect(durationLabel(5)).toBe('5m')
  })
})
