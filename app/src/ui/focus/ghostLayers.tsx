import { rArc, rPolar } from '../components/dialGeometry'
import { OG } from '../components/orbitGeometry'
import type { DialGhost, PreviewItem } from './ghostModel'
import { numeralBoxes } from './revealPlacement'

/* VIEW 5's drawing: the dial's ghost arcs and the panel's line. They ride the
   ghost chunk (ghostDrawing.ts). */

const NUMERALS = numeralBoxes(1, 'all')
type Box = (typeof NUMERALS)[number]
const CLEAR = 8
const overlaps = (a: Box, b: Box) =>
  a.left < b.right + CLEAR &&
  a.right > b.left - CLEAR &&
  a.top < b.bottom + CLEAR &&
  a.bottom > b.top - CLEAR

/** The label a touched block wears, just outside its arc at the arc's middle,
    shifted clear of any hour numeral its text and 4 px stroke would cover. */
function labelAt(ghost: DialGhost): [number, number] {
  const end = ghost.d1 < ghost.d0 ? ghost.d1 + 360 : ghost.d1
  const [x, startY] = rPolar(OG.cx, OG.cy, ghost.r + 16, (ghost.d0 + end) / 2)
  const right = x >= OG.cx
  const width = `${ghost.title}: ${ghost.label ?? ''}`.length * 11 * 0.62 + 4
  const height = 11 * 1.3 + 4
  let y = startY
  const box = (): Box => ({
    left: right ? x : x - width,
    right: right ? x + width : x,
    top: y - height / 2,
    bottom: y + height / 2,
  })
  for (const [index, numeral] of NUMERALS.entries()) {
    if (!overlaps(box(), numeral)) continue
    if (index === 0) y = numeral.top - CLEAR - height / 2
    else if (index === 2) y = numeral.bottom + CLEAR + height / 2
    else {
      const numeralY = (numeral.top + numeral.bottom) / 2
      y = y >= numeralY ? numeral.bottom + CLEAR + height / 2 : numeral.top - CLEAR - height / 2
    }
  }
  return [x, y]
}

/** The arcs and labels themselves (pure: the ghosts in, the svg out). */
export function DialGhostLayer({ ghosts }: { ghosts: DialGhost[] }) {
  if (!ghosts.length) return null
  return (
    /* a wrapper, so `.nx-stage > svg` stays the dial's own svg for the
       scripts and the styles that read the dial */
    <div className="focus-dial-ghosts" aria-hidden="true">
      <svg width="100%" height="100%" viewBox={`-${OG.ox} 0 ${OG.w} ${OG.h}`}>
        {ghosts.map((ghost) => (
          <path
            key={ghost.key}
            className={`focus-ghost-arc ${ghost.kind} ${ghost.shape} ${ghost.tag === 'work' ? 'work' : 'life'}`}
            data-ghost={ghost.kind}
            data-ghost-shape={ghost.shape}
            d={rArc(OG.cx, OG.cy, ghost.r, ghost.d0, ghost.d1)}
          />
        ))}
        {ghosts
          .filter((ghost) => ghost.label)
          .map((ghost) => {
            const [x, y] = labelAt(ghost)
            return (
              <text
                key={`label:${ghost.key}`}
                className="focus-ghost-label"
                data-ghost-label={ghost.label}
                x={x}
                y={y}
                textAnchor={x < OG.cx ? 'end' : 'start'}
                dominantBaseline="central"
              >
                {`${ghost.title}: ${ghost.label}`}
              </text>
            )
          })}
      </svg>
    </div>
  )
}

/** The line itself (pure: the items in, the markup out), shown only while
    there is something to say. PreviewLine keeps the words' live region. */
export function PreviewItems({ items }: { items: PreviewItem[] }) {
  if (!items.length) return null
  return (
    <div className="focus-preview" aria-hidden="true">
      {items.map((item) => (
        <span
          key={item.key}
          className={`focus-preview-item ${item.kind}`}
          data-ghost={item.kind}
          data-ghost-day={item.day}
        >
          {item.text}
        </span>
      ))}
    </div>
  )
}
