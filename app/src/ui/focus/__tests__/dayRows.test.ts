import { describe, expect, it } from 'vitest'
import type { Block } from '../../../domain/types'
import { dayRowsFor, nearestRowScroll, windowDayRows } from '../dayRows'

const DAY = '2026-09-16'
function block(id: string, startMin: number, endMin: number, over: Partial<Block> = {}): Block {
  return {
    id,
    title: `${id} — neutral note`,
    tag: 'work',
    dayKey: DAY,
    startMin,
    endMin,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}

const blocks = [
  block('early', 7 * 60, 8 * 60),
  block('past', 8 * 60, 9 * 60),
  block('current', 9 * 60, 11 * 60),
  block('next', 11 * 60 + 30, 12 * 60),
  block('later', 13 * 60, 14 * 60),
  block('last', 15 * 60, 16 * 60),
]

describe('Focus day rows', () => {
  it('marks now, next, past rows and carries note and chip data', () => {
    const rows = dayRowsFor(
      [...blocks, block('float', 17 * 60, 18 * 60, { optional: true })],
      DAY,
      10 * 60,
      true
    )
    expect(rows.find((row) => row.id === 'current')).toMatchObject({
      relation: 'current',
      title: 'current',
      note: 'neutral note',
      range: '9:00 – 11:00',
    })
    expect(rows.find((row) => row.id === 'next')?.relation).toBe('next')
    expect(rows.find((row) => row.id === 'past')?.relation).toBe('past')
    expect(rows.find((row) => row.id === 'float')?.chip.kind).toBe('float')
  })

  it('uses the panel rule: background and optional blocks never own NOW or NEXT', () => {
    const rows = dayRowsFor(
      [
        block('background', 9 * 60, 11 * 60, { attention: 'background' }),
        block('optional', 9 * 60 + 30, 10 * 60 + 30, { optional: true }),
        block('next', 11 * 60 + 30, 12 * 60),
      ],
      DAY,
      10 * 60,
      true
    )
    expect(rows.find((row) => row.id === 'background')?.relation).toBe('upcoming')
    expect(rows.find((row) => row.id === 'optional')?.relation).toBe('upcoming')
    expect(rows.find((row) => row.id === 'next')?.relation).toBe('next')
    expect(rows.some((row) => row.relation === 'current')).toBe(false)
  })

  it('never marks NEXT on a past or future day', () => {
    const rows = dayRowsFor(blocks, DAY, 10 * 60, false)
    expect(rows.some((row) => row.relation === 'next')).toBe(false)
  })

  it('gives every row on a past day the resting past style', () => {
    const rows = dayRowsFor(blocks, DAY, 1440, false)
    expect(rows.every((row) => row.relation === 'past')).toBe(true)
  })

  it('anchors the window at the current row with one past row above', () => {
    const rows = dayRowsFor(blocks, DAY, 10 * 60, true)
    const window = windowDayRows(rows, 3)
    expect(window.anchorIndex).toBe(2)
    expect(window.startIndex).toBe(1)
    expect(window.rows.map((row) => row.id)).toEqual(['past', 'current', 'next'])
  })

  it('anchors at the next row in a gap, keeping one past row above', () => {
    const rows = dayRowsFor(blocks, DAY, 11 * 60 + 15, true)
    const window = windowDayRows(rows, 3)
    expect(window.rows.map((row) => row.id)).toEqual(['current', 'next', 'later'])
    expect(rows[window.anchorIndex].relation).toBe('next')
  })

  it('keeps the anchor visible when only one row fits', () => {
    const rows = dayRowsFor(blocks, DAY, 10 * 60, true)
    expect(windowDayRows(rows, 1).rows.map((row) => row.id)).toEqual(['current'])
  })

  it('anchors at the last row after the day and fills the available height', () => {
    const rows = dayRowsFor(blocks, DAY, 23 * 60, true)
    const window = windowDayRows(rows, 3)
    expect(window.anchorIndex).toBe(5)
    expect(window.startIndex).toBe(3)
    expect(window.rows.map((row) => row.id)).toEqual(['next', 'later', 'last'])
  })

  it('scrolls an off-window row only to the nearest edge', () => {
    expect(nearestRowScroll(80, 120, 40, 120)).toBe(80)
    expect(nearestRowScroll(80, 200, 40, 120)).toBe(120)
    expect(nearestRowScroll(80, 0, 40, 120)).toBe(0)
  })
})
