import { describe, expect, it } from 'vitest'
import { rPolar } from '../../components/dialGeometry'
import { LABEL_R, OG } from '../../components/orbitGeometry'
import {
  numeralBoxes,
  placeReveal,
  READOUT_TOP,
  REVEAL_CLEAR_PX,
  type RevealLabel,
} from '../revealPlacement'

/* A callout where resolveLabels puts one for an arc ending at `minute`. */
const calloutAt = (minute: number): RevealLabel => {
  const deg = ((minute / 60) % 12) * 30
  const [x, y] = rPolar(OG.cx, OG.cy, LABEL_R, deg)
  const right = x >= OG.cx
  return { x: x + (right ? 9 : -9), y, right }
}
const topLimit = (scale: number) => (-48 + 60 * scale + 44 + REVEAL_CLEAR_PX) / scale
const gap = (
  a: { left: number; right: number; top: number; bottom: number },
  b: { left: number; right: number; top: number; bottom: number }
) => Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom)

describe('reveal placement', () => {
  const scale = 0.62
  const numerals = numeralBoxes(scale, 'readable')
  const clear = REVEAL_CLEAR_PX / scale - 1e-9

  it('moves a callout beside the 3 below the numeral instead of over it', () => {
    const label = calloutAt(15 * 60)
    const place = placeReveal(label, 'Reply to Sam', '@ 14:30', scale, numerals)
    expect(gap(place.box, numerals[1])).toBeGreaterThanOrEqual(clear)
    expect(place.box.top).toBeGreaterThan(numerals[1].bottom)
    expect(place.lines).toEqual(['Reply to Sam'])
  })

  it('keeps a callout at the 12 beside the numeral and below the top bar', () => {
    const place = placeReveal(calloutAt(12 * 60), 'Team standup', '@ 11:30', scale, numerals)
    expect(place.box.left).toBeGreaterThanOrEqual(numerals[0].right + clear)
    expect(place.box.top).toBeGreaterThanOrEqual(topLimit(scale) - 1e-9)
  })

  it('moves a callout beside the 3 clear of it', () => {
    const place = placeReveal(
      calloutAt(3 * 60),
      'Paperwork',
      'between 12:00 and 18:00',
      scale,
      numerals
    )
    expect(gap(place.box, numerals[1])).toBeGreaterThanOrEqual(clear)
  })

  it('moves a callout beside the 9 clear of it', () => {
    const place = placeReveal(
      calloutAt(15 * 60),
      'Paperwork',
      'between 12:00 and 18:00',
      scale,
      numerals
    )
    expect(gap(place.box, numerals[3])).toBeGreaterThanOrEqual(clear)
  })

  it('steps a left-side callout near the 12 away from it on the left', () => {
    const place = placeReveal(calloutAt(11 * 60 + 55), 'Q3 deck', '@ 9:00', scale, numerals)
    expect(place.box.right).toBeLessThanOrEqual(numerals[0].left - clear)
  })

  it('keeps a callout at the 6 above the readout and beside the numeral', () => {
    const place = placeReveal(calloutAt(18 * 60), 'Evening walk', '@ 17:00', scale, numerals)
    expect(place.box.bottom).toBeLessThanOrEqual(READOUT_TOP - clear)
    expect(gap(place.box, numerals[2])).toBeGreaterThanOrEqual(clear)
  })

  it('keeps the whole reveal inside the SVG edge at 11 px', () => {
    const place = placeReveal(
      calloutAt(15 * 60),
      'Paperwork',
      'between 12:00 and 18:00',
      scale,
      numerals
    )
    expect(place.box.left).toBeGreaterThanOrEqual(-OG.ox + REVEAL_CLEAR_PX / scale - 1e-9)
    expect(place.box.right).toBeLessThanOrEqual(-OG.ox + OG.w - REVEAL_CLEAR_PX / scale + 1e-9)
  })

  it('draws nothing to avoid when the numerals are hidden', () => {
    expect(numeralBoxes(scale, 'none')).toEqual([])
    const label = calloutAt(15 * 60)
    const place = placeReveal(label, 'Reply to Sam', '@ 14:30', scale, [])
    expect(place.centerY).toBeCloseTo(label.y)
  })

  it('clears every numeral, the top bar and the readout at any end time and scale', () => {
    const titles = ['Walk', 'Lunch, away from screen', 'Quarterly planning review with the team']
    for (const s of [0.5, 0.62, 0.8, 1]) {
      for (const mode of ['readable', 'all'] as const) {
        const boxes = numeralBoxes(s, mode)
        for (let minute = 0; minute < 24 * 60; minute += 5) {
          for (const title of titles) {
            const place = placeReveal(calloutAt(minute), title, '@ 23:55', s, boxes)
            const where = `${title} ending ${minute} at ${s} (${mode})`
            for (const numeral of boxes)
              expect(gap(place.box, numeral), where).toBeGreaterThanOrEqual(
                REVEAL_CLEAR_PX / s - 1e-9
              )
            expect(place.box.top, where).toBeGreaterThanOrEqual(topLimit(s) - 1e-9)
            expect(place.box.bottom, where).toBeLessThanOrEqual(
              READOUT_TOP - REVEAL_CLEAR_PX / s + 1e-9
            )
          }
        }
      }
    }
  })
})
