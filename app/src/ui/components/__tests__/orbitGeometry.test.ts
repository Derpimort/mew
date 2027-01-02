import { describe, expect, it } from 'vitest'
import type { Block } from '../../../domain/types'
import {
  BAND,
  bandBaseFor,
  calloutFit,
  crossDaySpan,
  DAY_MIN,
  dayFill,
  fitLabel,
  isCommitted,
  LABEL_GAP,
  LABEL_R,
  labelBudget,
  LANE_STEP,
  OG,
  isRunning,
  orbitColor,
  radiiFor,
  resolveLabels,
  revealAnchorX,
  visibleOrbit,
  wrapLabel,
} from '../orbitGeometry'
import { clockDeg } from '../dialGeometry'

const D = '2026-06-09'

function mk(over: Partial<Block>): Block {
  return {
    id: Math.random().toString(36).slice(2),
    title: 'X',
    tag: 'work',
    dayKey: D,
    startMin: 9 * 60,
    endMin: 10 * 60,
    protected: true,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}

describe('clockDeg — the fixed 12-hour face', () => {
  it('12 at the top and never moving; 3/6/9 at right/bottom/left', () => {
    expect(clockDeg(0)).toBe(0) // 12 midnight → top
    expect(clockDeg(12)).toBe(0) // noon → same top (AM/PM share the face)
    expect(clockDeg(3)).toBe(90)
    expect(clockDeg(6)).toBe(180)
    expect(clockDeg(9)).toBe(270)
    expect(clockDeg(15)).toBe(90) // 3 PM lands on 3
    expect(clockDeg(1.5)).toBeCloseTo(45, 5) // 1:30 → 45°
  })
})

describe('visibleOrbit — today, the whole day, open and done', () => {
  it('keeps today open AND done across the whole day; drops other days', () => {
    const morning = mk({ id: 'am', startMin: 8 * 60, endMin: 9 * 60 })
    const doneEarly = mk({ id: 'done', startMin: 7 * 60, endMin: 8 * 60, status: 'done' })
    const evening = mk({ id: 'pm', startMin: 20 * 60, endMin: 21 * 60 })
    const tomorrow = mk({ id: 'tom', dayKey: '2026-06-10' })
    const out = visibleOrbit([morning, doneEarly, evening, tomorrow], D, 9.67)
    expect(out.map((b) => b.id).sort()).toEqual(['am', 'done', 'pm'])
  })

  it('no forward clip — a late-evening block shows even early in the morning', () => {
    const late = mk({ id: 'late', startMin: 20 * 60, endMin: 21 * 60 })
    expect(visibleOrbit([late], D, 8).map((b) => b.id)).toEqual(['late'])
  })

  it('equal-start blocks tie-break on the DRAWN end, so a folded overnight sorts by its painted arc', () => {
    // both start 22:00; the folded one paints to midnight (drawEnd 1440), the
    // short one stops at 22:30 — raw endMin (360) would have wrongly ordered the
    // overnight first.
    const overnight = mk({ id: 'over', startMin: 22 * 60, endMin: 6 * 60 }) // folded, paints [1320,1440]
    const short = mk({ id: 'short', startMin: 22 * 60, endMin: 22 * 60 + 30 })
    expect(visibleOrbit([overnight, short], D, 23).map((b) => b.id)).toEqual(['short', 'over'])
  })
})

describe('isCommitted — held & not background / optional / rest', () => {
  it('a plain held work block is confirmed', () => {
    expect(isCommitted(mk({ tag: 'work' }))).toBe(true)
  })
  it('background, optional, and rest are NOT confirmed (the complement)', () => {
    expect(isCommitted(mk({ attention: 'background' }))).toBe(false)
    expect(isCommitted(mk({ optional: true }))).toBe(false)
    expect(isCommitted(mk({ tag: 'rest' }))).toBe(false)
  })
})

describe('bandBaseFor — four importance bands, centre → out', () => {
  it('AM-confirmed (ri−BAND) < inner ring < AM-bg (ri+BAND) < PM-confirmed (ro−BAND) < outer ring < PM-bg (ro+BAND)', () => {
    const amC = bandBaseFor(mk({ startMin: 9 * 60, tag: 'work' }))
    const amB = bandBaseFor(mk({ startMin: 9 * 60, attention: 'background' }))
    const pmC = bandBaseFor(mk({ startMin: 21 * 60, tag: 'work' }))
    const pmB = bandBaseFor(mk({ startMin: 21 * 60, attention: 'background' }))
    expect([amC, OG.ri, amB, pmC, OG.ro, pmB]).toEqual([
      OG.ri - BAND,
      OG.ri,
      OG.ri + BAND,
      OG.ro - BAND,
      OG.ro,
      OG.ro + BAND,
    ])
    // strictly increasing → the four tiers never reorder
    expect(amC).toBeLessThan(OG.ri)
    expect(OG.ri).toBeLessThan(amB)
    expect(amB).toBeLessThan(pmC)
    expect(pmC).toBeLessThan(OG.ro)
    expect(OG.ro).toBeLessThan(pmB)
  })
})

describe('radiiFor — four tiers: confirmed inside the ring, background outside', () => {
  const amC = mk({ id: 'amC', startMin: 9 * 60, endMin: 11 * 60, tag: 'work' }) // AM confirmed
  const amB = mk({ id: 'amB', startMin: 9 * 60, endMin: 11 * 60, attention: 'background' }) // AM bg, same angle
  const pmC = mk({ id: 'pmC', startMin: 21 * 60, endMin: 22 * 60, tag: 'work' }) // PM confirmed
  const pmB = mk({ id: 'pmB', startMin: 21 * 60, endMin: 22 * 60, tag: 'rest' }) // PM rest → bg tier

  it('each block lands on its tier base: AM-confirmed inside ri, AM-bg outside, PM-confirmed inside ro, PM-bg outside', () => {
    const radii = radiiFor([amC, amB, pmC, pmB], null, 10)
    expect(radii.get('amC')).toBe(OG.ri - BAND)
    expect(radii.get('amB')).toBe(OG.ri + BAND)
    expect(radii.get('pmC')).toBe(OG.ro - BAND)
    expect(radii.get('pmB')).toBe(OG.ro + BAND)
  })

  it('the four tiers stay ordered centre → out (confirmed nearer centre than bg in each half; AM inside PM)', () => {
    const radii = radiiFor([amC, amB, pmC, pmB], null, 10)
    expect(radii.get('amC')!).toBeLessThan(radii.get('amB')!)
    expect(radii.get('amB')!).toBeLessThan(radii.get('pmC')!)
    expect(radii.get('pmC')!).toBeLessThan(radii.get('pmB')!)
  })

  it('confirmed steps INWARD, background steps OUTWARD when same-tier blocks time-overlap', () => {
    // two overlapping AM-confirmed → second lane is closer to centre
    const amC2 = mk({ id: 'amC2', startMin: 9.5 * 60, endMin: 10.5 * 60, tag: 'work' })
    // two overlapping PM-bg → second lane is further out
    const pmB2 = mk({ id: 'pmB2', startMin: 21.2 * 60, endMin: 21.8 * 60, tag: 'rest' })
    const radii = radiiFor([amC, amC2, pmB, pmB2], 'amC', 10)
    expect(radii.get('amC')).toBe(OG.ri - BAND) // focus keeps its band base
    expect(radii.get('amC2')).toBe(OG.ri - BAND - LANE_STEP) // inward
    expect(radii.get('pmB2')).toBe(OG.ro + BAND + LANE_STEP) // outward
  })

  it('focus keeps its band base lane; it never relocates to another tier', () => {
    const radii = radiiFor([amC, amB], 'amC', 10)
    expect(radii.get('amC')).toBe(OG.ri - BAND) // still AM-confirmed base, not pulled out to focus
  })

  it('disjoint same-tier blocks all ride the tier base — compact', () => {
    const spread = Array.from(
      { length: 4 },
      (_, i) => mk({ id: `s${i}`, startMin: (8 + i) * 60, endMin: (8 + i) * 60 + 30, tag: 'work' }) // AM confirmed, disjoint
    )
    const radii = radiiFor(spread, 's0', 9)
    expect(new Set(radii.values())).toEqual(new Set([OG.ri - BAND]))
  })

  it('a 9 AM and a 9 PM event share an angle but never a band/radius', () => {
    const radii = radiiFor([amC, pmC], null, 10)
    expect(radii.get('amC')).not.toBe(radii.get('pmC'))
  })

  it('the AM-bg band and PM-confirmed band do not cross at realistic density (≤2 lanes each)', () => {
    // 2 overlapping AM-bg climb outward; 2 overlapping PM-confirmed climb inward —
    // the deepest of each must still respect AM-bg < PM-confirmed (their seam sits
    // midway between the two divider rings, ri and ro). ri=170 sits closer to that
    // seam than the old 150, so the guarantee is 2 de-collision lanes each, not 3
    // (a deliberate trade for a larger inner ring + tighter inner→outer gap).
    const amBg = Array.from({ length: 2 }, (_, i) =>
      mk({
        id: `ab${i}`,
        startMin: (9 + i * 0.1) * 60,
        endMin: (11 + i * 0.1) * 60,
        attention: 'background',
      })
    )
    const pmCf = Array.from({ length: 2 }, (_, i) =>
      mk({ id: `pc${i}`, startMin: (20 + i * 0.1) * 60, endMin: (22 + i * 0.1) * 60, tag: 'work' })
    )
    const radii = radiiFor([...amBg, ...pmCf], null, 10)
    const maxAmBg = Math.max(...amBg.map((b) => radii.get(b.id)!))
    const minPmCf = Math.min(...pmCf.map((b) => radii.get(b.id)!))
    const seam = (OG.ri + OG.ro) / 2
    expect(maxAmBg).toBeLessThan(seam)
    expect(minPmCf).toBeGreaterThanOrEqual(seam)
    expect(maxAmBg).toBeLessThan(minPmCf)
  })

  it('a folded overnight block lanes against its DRAWN arc, not the collapsed raw interval', () => {
    // 22:00→06:00 stored folded (endMin 360 ≤ startMin) truly overlaps a
    // 20:00→23:00 evening block on [22:00,23:00]. Raw endMin would test as the
    // empty interval [1320,360] and let both sit on the PM-confirmed base ring;
    // clipped to [1320,1440] they collide and the second steps a lane inward.
    const overnight = mk({ id: 'over', startMin: 22 * 60, endMin: 6 * 60, tag: 'work' })
    const evening = mk({ id: 'eve', startMin: 20 * 60, endMin: 23 * 60, tag: 'work' })
    const radii = radiiFor([evening, overnight], null, 22)
    expect(radii.get('eve')).toBe(OG.ro - BAND) // first PM-confirmed keeps the base
    expect(radii.get('over')).toBe(OG.ro - BAND - LANE_STEP) // pushed onto its own ring
    expect(radii.get('over')).not.toBe(radii.get('eve'))
  })

  it('a folded overnight whose DRAWN head is disjoint from a neighbour stays on one ring (no false collision)', () => {
    // both PM-confirmed: 13:00→14:00 paints [780,840]; 23:00→01:00 folds to
    // [1380,1440]. The clipped arcs don't touch, so neither steps a lane —
    // folding must not invent an overlap any more than it hides a real one.
    const afternoon = mk({ id: 'a', startMin: 13 * 60, endMin: 14 * 60, tag: 'work' })
    const fold = mk({ id: 'b', startMin: 23 * 60, endMin: 1 * 60, tag: 'work' })
    const radii = radiiFor([afternoon, fold], null, 13)
    expect(radii.get('a')).toBe(OG.ro - BAND)
    expect(radii.get('b')).toBe(OG.ro - BAND)
  })

  it('a started-yesterday tail (startMin < 0) lanes against its [0, endMin] today head', () => {
    // started 23:00 yesterday, ends 02:00 today → today head [0,120]; collides
    // with an early 00:30→01:30 block, so the tail steps off the base ring.
    const tail = mk({ id: 'tail', startMin: -60, endMin: 2 * 60, tag: 'work' }) // draws [0,120]
    const early = mk({ id: 'early', startMin: 30, endMin: 90, tag: 'work' }) // [30,90] ⊂ [0,120]
    const radii = radiiFor([tail, early], null, 1)
    // both AM-confirmed; the overlap on [30,90] forces a second lane
    expect(new Set(radii.values()).size).toBe(2)
  })

  it('same-day, non-overlapping blocks keep their single-ring assignment (no regression)', () => {
    const spread = Array.from(
      { length: 4 },
      (_, i) =>
        mk({ id: `d${i}`, startMin: (13 + i) * 60, endMin: (13 + i) * 60 + 30, tag: 'work' }) // PM confirmed, disjoint
    )
    const radii = radiiFor(spread, null, 14)
    expect(new Set(radii.values())).toEqual(new Set([OG.ro - BAND]))
  })
})

describe('resolveLabels — per-side callouts at the END clock angle, never overlapping', () => {
  it('a 6-deep pileup ends with every same-side pair ≥ LABEL_GAP apart', () => {
    /* six blocks ending within minutes of each other → labels pile on one side */
    const six = Array.from({ length: 6 }, (_, i) =>
      mk({ id: `p${i}`, startMin: (9 + i * 0.05) * 60, endMin: (14 + i * 0.1) * 60 })
    )
    const radii = radiiFor(six, 'p0', 10)
    const labels = resolveLabels(six, radii)
    const all = [...labels.values()]
    for (const side of [true, false]) {
      const ys = all
        .filter((l) => l.right === side)
        .map((l) => l.y)
        .sort((x, y) => x - y)
      // the sweep guarantees ≥ LABEL_GAP; (x+GAP)-x carries float noise, so allow ε
      for (let i = 1; i < ys.length; i++)
        expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(LABEL_GAP - 1e-6)
    }
  })

  it('a lone label sits at its end angle — de-collision never displaces without cause', () => {
    const lone = mk({ id: 'solo', startMin: 13 * 60, endMin: 15 * 60 }) // ends 3 PM → 90° → y = cy, right
    const labels = resolveLabels([lone], radiiFor([lone], 'solo', 14))
    expect(labels.get('solo')!.y).toBeCloseTo(OG.cy, 5)
    expect(labels.get('solo')!.right).toBe(true)
  })

  it('inner-lane dots get leader lines out to the callout ring (the radial standoff)', () => {
    const twins = [
      mk({ id: 't1', startMin: 9 * 60, endMin: 14 * 60 }),
      mk({ id: 't2', startMin: 9.1 * 60, endMin: 14.05 * 60 }),
    ]
    const labels = resolveLabels(twins, radiiFor(twins, 't1', 10))
    expect(labels.get('t2')!.moved).toBe(true)
  })
})

describe('orbit semantics', () => {
  it('isRunning is window membership, not startedAt', () => {
    expect(isRunning(mk({ startMin: 9 * 60, endMin: 11 * 60 }), 10)).toBe(true)
    expect(isRunning(mk({ startMin: 11 * 60, endMin: 12 * 60 }), 10)).toBe(false)
  })

  it('deadline-background is gold unless focused; tags color the rest', () => {
    const dueBg = mk({ attention: 'background', due: 13 * 60 })
    expect(orbitColor(dueBg, false)).toBe('var(--gold)')
    expect(orbitColor(dueBg, true)).toBe('var(--ice)')
    expect(orbitColor(mk({ tag: 'private' }), false)).toBe('var(--teal)')
  })
})

describe('dayFill — two-stage day progress (inner disk, then outer band)', () => {
  it('midnight: nothing filled', () => {
    expect(dayFill(0)).toEqual({ inner: 0, outer: 0 })
  })
  it('first 12 h fill the inner disk only; outer stays empty', () => {
    expect(dayFill(6 * 60)).toEqual({ inner: 180, outer: 0 }) // 6 AM → inner half-swept
    expect(dayFill(9 * 60)).toEqual({ inner: 270, outer: 0 })
  })
  it('noon: inner full, outer just starting', () => {
    expect(dayFill(12 * 60)).toEqual({ inner: 360, outer: 0 })
  })
  it('second 12 h: inner stays full, outer band sweeps', () => {
    expect(dayFill(18 * 60)).toEqual({ inner: 360, outer: 180 }) // 6 PM
    expect(dayFill(21 * 60)).toEqual({ inner: 360, outer: 270 })
  })
  it('day end: both zones full; out-of-range clamps', () => {
    expect(dayFill(1440)).toEqual({ inner: 360, outer: 360 })
    expect(dayFill(-30)).toEqual({ inner: 0, outer: 0 })
    expect(dayFill(9999)).toEqual({ inner: 360, outer: 360 })
  })
})

describe('crossDaySpan — clip a multi-day block to today, mark the carry', () => {
  it('22:00→06:00 stored UNFOLDED (endMin 1800) clips to [1320,1440] and flags continues', () => {
    const s = crossDaySpan(22 * 60, 30 * 60) // 1320 → 1800
    expect(s.drawStart).toBe(22 * 60)
    expect(s.drawEnd).toBe(DAY_MIN) // arc ends at midnight/top, not 240° around the dial
    expect(s.continuesAfter).toBe(true)
    expect(s.continuesFrom).toBe(false)
    expect(s.endLabelMin).toBe(6 * 60) // the "→ 6:00" cue reads the real end
  })

  it('22:00→06:00 stored FOLDED (endMin 360 ≤ startMin) clips identically — both shapes handled', () => {
    const s = crossDaySpan(22 * 60, 6 * 60) // 1320, 360 (wrapped)
    expect(s.drawStart).toBe(22 * 60)
    expect(s.drawEnd).toBe(DAY_MIN)
    expect(s.continuesAfter).toBe(true)
    expect(s.endLabelMin).toBe(6 * 60)
  })

  it('a block that began yesterday (startMin < 0) draws its today head [0, endMin] with a from-yesterday cue', () => {
    const s = crossDaySpan(-2 * 60, 6 * 60) // started 22:00 yesterday, ends 06:00 today
    expect(s.drawStart).toBe(0)
    expect(s.drawEnd).toBe(6 * 60)
    expect(s.continuesFrom).toBe(true)
    expect(s.continuesAfter).toBe(false)
  })

  it('a same-day block passes through unclipped with no carry (no regression)', () => {
    const s = crossDaySpan(9 * 60, 11 * 60)
    expect(s).toEqual({
      drawStart: 9 * 60,
      drawEnd: 11 * 60,
      continuesAfter: false,
      continuesFrom: false,
      endLabelMin: 11 * 60,
    })
  })

  it('a block ending exactly at 24:00 is same-day, not a cross-day wrap (boundary)', () => {
    const s = crossDaySpan(22 * 60, DAY_MIN) // ends at midnight, no next-day portion
    expect(s.drawEnd).toBe(DAY_MIN)
    expect(s.continuesAfter).toBe(false)
    expect(s.endLabelMin).toBe(0) // 24:00 folds to 0:00
  })
})

/* Labels are SVG <text> and the svg clips at its viewBox — so a callout's
   character budget must shrink to the strip between its anchor and the edge.
   The live bug: hover/focus rendered the FULL title unclamped, so a task near
   3 or 9 o'clock clipped mid-glyph at the boundary (and even the at-rest
   preview clipped once the inline time note was appended). */
describe('labelBudget/fitLabel — callouts never run off the svg edge', () => {
  const rightEdge = -OG.ox + OG.w // 680 with today's constants

  it('a 3 o clock label has only the bezel strip: long titles ellipsize', () => {
    const x = OG.cx + LABEL_R + 9 // the exact anchor resolveLabels emits at 3:00
    const budget = labelBudget(x, true, 13)
    expect(budget).toBeGreaterThan(0)
    // whatever fits must END inside the viewBox at the 13px hover size
    expect(x + budget * 13 * 0.58).toBeLessThanOrEqual(rightEdge)
    const drawn = fitLabel('Platform Technical Demo for Sam', budget)
    expect(drawn.length).toBeLessThanOrEqual(budget)
    expect(drawn.endsWith('…')).toBe(true)
  })

  it('a 9 o clock label mirrors the clamp on the left edge', () => {
    const x = OG.cx - LABEL_R - 9
    const budget = labelBudget(x, false, 13)
    expect(x - budget * 13 * 0.58).toBeGreaterThanOrEqual(-OG.ox)
    expect(fitLabel('Watercolor Club Wednesday Meet', budget).endsWith('…')).toBe(true)
  })

  it('near 12 o clock the run is long — a usual block title fits untouched', () => {
    const budget = labelBudget(OG.cx + 40, true, 13)
    expect(fitLabel('Garden Volunteers Potluck', budget)).toBe('Garden Volunteers Potluck')
  })

  it('the inline time-note reserve shrinks the budget, never below zero', () => {
    const x = OG.cx + LABEL_R + 9
    expect(labelBudget(x, true, 13, 40)).toBeLessThan(labelBudget(x, true, 13))
    expect(labelBudget(rightEdge - 2, true, 13, 200)).toBe(0)
  })

  it('calloutFit uses the rendered SVG fonts directly at every dial scale', () => {
    for (const scale of [0.62, 0.8, 1]) {
      const titleFont = Math.max(11, 11.5 * scale) / scale
      const timeFont = Math.max(10, 9 * scale) / scale
      const fit = calloutFit(OG.cx + 40, true, 'Lunch', '@ 13:00', titleFont, timeFont)
      expect(fit.titleChars).toBe(labelBudget(OG.cx + 40, true, titleFont, 7 * timeFont * 0.62 + 6))
      expect(fit.visible).toBe(true)
    }
  })

  it('calloutFit hides a bare or two-letter ellipsis but keeps a short whole title', () => {
    const titleFont = 11 / 0.62
    const timeFont = 10 / 0.62
    const reserve = 7 * timeFont * 0.62 + 6
    const x = rightEdge - 10 - reserve - 3.5 * titleFont * 0.58
    const lunch = calloutFit(x, true, 'Lunch', '@ 13:00', titleFont, timeFont)
    expect(lunch.titleChars).toBe(3)
    expect(fitLabel('Lunch', lunch.titleChars)).toBe('Lu…')
    expect(lunch.visible).toBe(false)
    expect(calloutFit(x, true, 'Gym', '@ 13:00', titleFont, timeFont).visible).toBe(true)
  })

  it('fitLabel is honest at the extremes', () => {
    expect(fitLabel('standup', 7)).toBe('standup') // exactly fits — untouched
    expect(fitLabel('standup', 0)).toBe('…')
    expect(fitLabel('a very long title', 5)).toBe('a ve…')
  })
})

/* Hover/focus must READ, not truncate (user feedback 2026-07-15: the ellipsis
   "takes away clarity"). The reveal wraps whole words into edge-budget lines;
   only past three lines does a tail ellipsize. */
describe('wrapLabel — the reveal states stack lines instead of eating characters', () => {
  it('wraps whole words and every line respects the budget', () => {
    const lines = wrapLabel('Platform Technical Demo for Sam', 12)
    expect(lines).toEqual(['Platform', 'Technical', 'Demo for Sam'])
    for (const ln of lines) expect(ln.length).toBeLessThanOrEqual(12)
  })

  it('the 3 o clock reveal nudges inward and shows the FULL title across lines', () => {
    const raw = OG.cx + LABEL_R + 9 // the tightest real anchor
    const ax = revealAnchorX(raw, true, 13)
    expect(ax).toBeLessThan(raw) // pulled toward the centre…
    const budget = labelBudget(ax, true, 13)
    expect(budget).toBeGreaterThanOrEqual(14) // …until a line holds real words
    for (const title of ['Watercolor Club Wednesday Meet', 'Platform Technical Demo for Sam']) {
      const lines = wrapLabel(title, budget)
      expect(lines.join(' ')).toBe(title) // nothing lost — the reveal READS
      for (const ln of lines) expect(ln.length).toBeLessThanOrEqual(budget)
    }
  })

  it('a roomy anchor is not nudged — the reveal stays exactly where the callout is', () => {
    expect(revealAnchorX(OG.cx + 40, true, 13)).toBe(OG.cx + 40)
    expect(revealAnchorX(OG.cx - 40, false, 13)).toBe(OG.cx - 40)
  })

  it('short titles stay one line; a monster word hard-breaks instead of clipping', () => {
    expect(wrapLabel('standup', 12)).toEqual(['standup'])
    expect(wrapLabel('antidisestablishment', 8)).toEqual(['antidise', 'stablish', 'ment'])
  })

  it('past maxLines the tail ellipsizes — never a fourth line, never svg clip', () => {
    const lines = wrapLabel('one two three four five six seven eight nine ten', 9, 3)
    expect(lines).toHaveLength(3)
    expect(lines[2].endsWith('…')).toBe(true)
    for (const ln of lines) expect(ln.length).toBeLessThanOrEqual(9)
  })

  it('degenerate budgets stay honest', () => {
    expect(wrapLabel('anything', 1)).toEqual(['…'])
    expect(wrapLabel('   ', 10)).toEqual(['…'])
  })
})
