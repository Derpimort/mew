import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { OptionPreview } from '../../../domain/preview'
import type { Tag } from '../../../domain/types'
import { rPolar } from '../../components/dialGeometry'
import { BAND, DIAL_NUMERALS, LABEL_R, OG } from '../../components/orbitGeometry'
import { DialGhostLayer } from '../ghostLayers'
import { dialGhosts } from '../ghostModel'
import {
  numeralBoxes,
  placeReveal,
  READOUT_TOP,
  REVEAL_CLEAR_PX,
  REVEAL_TITLE_PX,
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
    const place = placeReveal(calloutAt(3 * 60), '', 'between 12:00 and 18:00', scale, numerals)
    expect(gap(place.box, numerals[1])).toBeGreaterThanOrEqual(clear)
  })

  it('moves a callout beside the 9 clear of it', () => {
    const place = placeReveal(calloutAt(15 * 60), '', 'between 12:00 and 18:00', scale, numerals)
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

/* The Focus proof's dial ghost label, as DialGhostLayer draws it (ui-proofs,
   "the 12:00–18:00 label clears the face's numerals", and its loop over the
   face's quarters at 0.62 and 0.5). The proof hovers an option that adds
   Paperwork for an hour, its start left to MEW between 12:00 and 17:00, so the
   dial draws the window 12:00–18:00 and labels it "Paperwork: between 12:00 and
   18:00" just outside the band's middle. labelAt places that label with
   placeReveal ('' for the title, the words as the note) and the layer draws the
   text from the anchor it returns, so the row reads the drawn text, as the
   proof does: the box placeReveal reports is not the claim. The drawn box: 0.6
   em a character (the label is JetBrains Mono), 1.3 em tall about its centre
   line, and the proof's 2 px all round. The day is otherwise empty, so each
   ghost keeps its band's base lane, as in the proof's shots. */
describe("the dial's ghost label, as the Focus proof draws it", () => {
  const DAY = '2027-01-13'
  type ProofCase = { where: string; scale: number; startHour: number; blockHour: number; tag: Tag }
  const proofCase = (scale: number, startHour: number, blockHour: number, tag: Tag): ProofCase => ({
    where: `dial ${scale}, the ${startHour}:00 window (${tag}, block at ${blockHour}:00)`,
    scale,
    startHour,
    blockHour,
    tag,
  })
  const CASES: ProofCase[] = [
    /* the proof's first read, at 1440x900 (dial 0.62), and the window at the
       Focus view's other dial sizes */
    proofCase(0.62, 12, 12, 'private'),
    proofCase(0.5, 12, 12, 'private'),
    proofCase(0.8, 12, 12, 'private'),
    /* the proof's loop over the face's quarters */
    ...[0.62, 0.5].flatMap((scale) => [
      proofCase(scale, 0, 0, 'private'),
      proofCase(scale, 15, 15, 'rest'),
      proofCase(scale, 6, 6, 'private'),
      proofCase(scale, 9, 12, 'rest'),
    ]),
  ]
  const previewOf = (c: ProofCase): OptionPreview => ({
    v: 1,
    todayKey: DAY,
    ghosts: [
      {
        kind: 'add',
        title: 'Paperwork',
        tag: c.tag,
        dayKey: DAY,
        startMin: c.blockHour * 60,
        endMin: (c.blockHour + 1) * 60,
        range: {
          earliestStartMin: c.startHour * 60,
          latestStartMin: (c.startHour + 5) * 60,
          minMin: 60,
          maxMin: 60,
        },
      },
    ],
    notes: [],
  })
  /** the one label the layer draws: its words, font, anchor and box (SVG units) */
  const drawnLabel = (c: ProofCase) => {
    const ghosts = dialGhosts([], previewOf(c), DAY, new Map(), null)
    const html = renderToStaticMarkup(
      createElement(DialGhostLayer, { ghosts, scale: c.scale, textMode: 'readable' })
    )
    const labels = [...html.matchAll(/<text([^>]*class="focus-ghost-label"[^>]*)>([^<]*)<\/text>/g)]
    expect(labels, `(premise) ${c.where}: one ghost label`).toHaveLength(1)
    const [, attrs, text] = labels[0]
    const attr = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(attrs)?.[1] ?? ''
    const font = Number(attr('font-size'))
    const x = Number(attr('x'))
    const y = Number(attr('y'))
    const anchor = attr('text-anchor')
    const width = text.length * 0.6 * font
    const left = anchor === 'end' ? x - width : anchor === 'middle' ? x - width / 2 : x
    const pad = REVEAL_CLEAR_PX / c.scale
    return {
      ghost: ghosts[0],
      text,
      font,
      anchor,
      box: {
        left: left - pad,
        right: left + width + pad,
        top: y - 0.65 * font - pad,
        bottom: y + 0.65 * font + pad,
      },
    }
  }
  const touches = (
    a: { left: number; right: number; top: number; bottom: number },
    b: { left: number; right: number; top: number; bottom: number }
  ) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

  it.each(CASES)(
    '$where: clear of every numeral, the top bar and the readout, inside the SVG',
    (c) => {
      const drawn = drawnLabel(c)
      expect(drawn.text, '(premise) the label names the window').toBe(
        `Paperwork: ${drawn.ghost.label}`
      )
      expect(drawn.font, '(premise) drawn at 11 px').toBeCloseTo(REVEAL_TITLE_PX / c.scale, 6)
      if (c.startHour === 12) {
        /* (premise) the proof's band: from the 12 to the 6 on the PM lane, so
           the label's callout sits past the 3 */
        expect([drawn.ghost.d0, drawn.ghost.d1, drawn.ghost.r]).toEqual([0, 180, OG.ro - BAND])
      }
      const box = JSON.stringify(drawn.box, (_k, v: unknown) =>
        typeof v === 'number' ? Math.round(v * 100) / 100 : v
      )
      const hits = numeralBoxes(c.scale, 'readable')
        .map((numeral, n) => ({ numeral, name: DIAL_NUMERALS[n][0] }))
        .filter(({ numeral }) => touches(drawn.box, numeral))
        .map(({ name }) => name)
      expect.soft(hits, `the label (${drawn.anchor}) ${box} over a numeral`).toEqual([])
      const topBar = (-48 + 60 * c.scale + 44) / c.scale
      expect
        .soft(drawn.box.top, `the label ${box} under the top bar`)
        .toBeGreaterThanOrEqual(topBar)
      expect
        .soft(drawn.box.bottom, `the label ${box} over the readout`)
        .toBeLessThanOrEqual(READOUT_TOP)
      expect
        .soft(drawn.box.left, `the label ${box} inside the SVG's left edge`)
        .toBeGreaterThanOrEqual(-OG.ox)
      expect
        .soft(drawn.box.right, `the label ${box} inside the SVG's right edge`)
        .toBeLessThanOrEqual(-OG.ox + OG.w)
    }
  )
})
