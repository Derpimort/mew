import { rPolar } from '../components/dialGeometry'
import { DIAL_NUMERALS, OG, REVEAL_NUMERAL_OFFSET, wrapLabel } from '../components/orbitGeometry'

/* The reveal is HTML screen text over a scaled dial, so its sizes are screen px
   and the dial's are SVG units; one SVG unit is `scale` screen px. */
export const REVEAL_TITLE_PX = 11
export const REVEAL_TIME_PX = 10
export const REVEAL_TITLE_LINE = 1.35
export const REVEAL_TIME_LINE = 1.5
export const REVEAL_PAD_X = 6
export const REVEAL_PAD_Y = 3
/** screen px kept between a reveal's backdrop and anything it must not cover */
export const REVEAL_CLEAR_PX = 2
/** The top bar (date over time) sits at `-48px + 60px * s` from the stage top
    (components.css .nx-topbar) and is 44 px tall at every scale. */
const TOPBAR_TOP_PX = -48
const TOPBAR_SHIFT_PX = 60
const TOPBAR_HEIGHT_PX = 44
/** the bottom readout's top, in SVG units (DialOverlay's #dial-hint) */
export const READOUT_TOP = OG.h - 42

export interface RevealLabel {
  x: number
  y: number
  right: boolean
}
/** All in SVG units. `anchor`/`centerY` place the text; `box` is the backdrop. */
export interface RevealPlacement {
  anchor: number
  centerY: number
  lines: string[]
  box: { left: number; right: number; top: number; bottom: number }
}
interface Rect {
  left: number
  right: number
  top: number
  bottom: number
}

/** The numeral glyph boxes (SVG units) for the dial's text mode; none when hidden. */
export function numeralBoxes(scale: number, textMode: 'readable' | 'all' | 'none'): Rect[] {
  if (textMode === 'none') return []
  const font = textMode === 'readable' ? Math.max(10, 12 * scale) / scale : 12
  return DIAL_NUMERALS.map(([text, deg]) => {
    const [x, y] = rPolar(OG.cx, OG.cy, OG.num, deg)
    const halfW = (text.length * 0.6 * font) / 2
    const halfH = (1.3 * font) / 2
    return { left: x - halfW, right: x + halfW, top: y - halfH, bottom: y + halfH }
  })
}

const overlaps = (a: Rect, b: Rect, clear: number) =>
  a.left < b.right + clear &&
  a.right > b.left - clear &&
  a.top < b.bottom + clear &&
  a.bottom > b.top - clear

/** Where a hover/keyboard reveal sits: at its callout, then moved just enough
    that its opaque backdrop covers no hour numeral, the top bar or the bottom
    readout, and stays inside the SVG's edge. The box is fitted inside the edge
    first: the anchor moves in from the callout until the time note and 14
    title characters fit, and the title wraps into the room left. Then the 12
    and 6 push it sideways (away from the dial's axis), or past the numeral
    (down from the 12, up from the 6) where the edge leaves no room beside it;
    the 3 and 9 push it up or down; the top bar and readout bound it
    vertically. Text widths are estimated at 0.58em (title) and 0.6em (mono
    time), wider than the rendered glyphs, and the proof measures the real
    boxes. `notePx`: the note's screen size (the dial's ghost label draws its
    whole line at the title's size). */
export function placeReveal(
  label: RevealLabel,
  title: string,
  timeNote: string,
  scale: number,
  numerals: Rect[],
  notePx = REVEAL_TIME_PX
): RevealPlacement {
  const unit = 1 / scale
  const font = REVEAL_TITLE_PX * unit
  const padX = REVEAL_PAD_X * unit
  const clear = REVEAL_CLEAR_PX * unit
  /* the room the text has: the SVG edge, less the clearance and the backdrop's pad */
  const textLeft = -OG.ox + clear + padX
  const textRight = -OG.ox + OG.w - clear - padX
  const noteW = timeNote.length * notePx * unit * 0.6
  const height = (lines: string[]) =>
    (lines.length * REVEAL_TITLE_PX * REVEAL_TITLE_LINE +
      notePx * REVEAL_TIME_LINE +
      2 * REVEAL_PAD_Y) *
    unit
  const layout = (anchor: number, centerY: number): RevealPlacement => {
    const room = label.right ? textRight - anchor : anchor - textLeft
    const lines = wrapLabel(title, Math.max(0, Math.floor(room / (font * 0.58))))
    const textW = Math.max(Math.max(...lines.map((line) => line.length)) * font * 0.58, noteW)
    const h = height(lines)
    const left = label.right ? anchor - padX : anchor - textW - padX
    return {
      anchor,
      centerY,
      lines,
      box: { left, right: left + textW + 2 * padX, top: centerY - h / 2, bottom: centerY + h / 2 },
    }
  }
  const insideEdge = (place: RevealPlacement) =>
    place.box.left >= -OG.ox + clear - 1e-9 && place.box.right <= -OG.ox + OG.w - clear + 1e-9
  const topLimit = (TOPBAR_TOP_PX + TOPBAR_SHIFT_PX * scale + TOPBAR_HEIGHT_PX) * unit + clear
  const bottomLimit = READOUT_TOP - clear
  const bounded = (place: RevealPlacement) => {
    const h = place.box.bottom - place.box.top
    const centerY = Math.min(Math.max(place.centerY, topLimit + h / 2), bottomLimit - h / 2)
    return centerY === place.centerY ? place : layout(place.anchor, centerY)
  }

  /* the callout's x, stepped outward in the upper half (away from the 12),
     then moved in until the note and 14 title characters fit */
  const need = Math.max(Math.ceil(14 * font * 0.58) + 1, noteW)
  const stepped =
    label.y >= OG.cy
      ? label.x
      : label.x + (label.right ? REVEAL_NUMERAL_OFFSET : -REVEAL_NUMERAL_OFFSET)
  const fitted = label.right
    ? Math.min(stepped, textRight - need)
    : Math.max(stepped, textLeft + need)
  let place = bounded(layout(fitted, label.y))
  const [twelve, three, six, nine] = numerals
  for (const numeral of [twelve, six]) {
    if (!numeral || !overlaps(place.box, numeral, clear)) continue
    const anchor = label.right
      ? place.anchor + (numeral.right + clear - place.box.left)
      : place.anchor - (place.box.right - (numeral.left - clear))
    const beside = layout(anchor, place.centerY)
    if (insideEdge(beside)) {
      place = bounded(beside)
      continue
    }
    const h = place.box.bottom - place.box.top
    const centerY =
      numeral === twelve ? numeral.bottom + clear + h / 2 : numeral.top - clear - h / 2
    place = bounded(layout(place.anchor, centerY))
  }
  for (const numeral of [three, nine]) {
    if (!numeral || !overlaps(place.box, numeral, clear)) continue
    const h = place.box.bottom - place.box.top
    const numeralY = (numeral.top + numeral.bottom) / 2
    const centerY =
      place.centerY >= numeralY ? numeral.bottom + clear + h / 2 : numeral.top - clear - h / 2
    place = layout(place.anchor, centerY)
  }
  return place
}
