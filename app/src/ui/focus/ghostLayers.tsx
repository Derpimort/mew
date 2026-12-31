import { rArc, rPolar } from '../components/dialGeometry'
import { OG } from '../components/orbitGeometry'
import type { DialTextMode } from './focusLayout'
import type { DialGhost, PreviewItem } from './ghostModel'
import { numeralBoxes, placeReveal, REVEAL_TITLE_PX } from './revealPlacement'

/* VIEW 5's drawing: the dial's ghost arcs and the panel's line. They ride the
   ghost chunk (ghostDrawing.ts). */

/** The label a touched block wears, just outside its arc at the arc's middle,
    placed by the same reader as the dial's own reveals: real numeral sizes,
    the top bar and the readout all stay clear. */
function labelAt(ghost: DialGhost, scale: number, textMode: DialTextMode): [number, number] {
  const end = ghost.d1 < ghost.d0 ? ghost.d1 + 360 : ghost.d1
  const [x, y] = rPolar(OG.cx, OG.cy, ghost.r + 16, (ghost.d0 + end) / 2)
  const place = placeReveal(
    { x, y, right: x >= OG.cx },
    '',
    `${ghost.title}: ${ghost.label ?? ''}`,
    scale,
    numeralBoxes(scale, textMode)
  )
  return [place.anchor, place.centerY]
}

/** The arcs and labels themselves (pure: the ghosts in, the svg out). */
export function DialGhostLayer({
  ghosts,
  scale = 1,
  textMode = 'all',
}: {
  ghosts: DialGhost[]
  scale?: number
  textMode?: DialTextMode
}) {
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
            const [x, y] = labelAt(ghost, scale, textMode)
            return (
              <text
                key={`label:${ghost.key}`}
                className="focus-ghost-label"
                data-ghost-label={ghost.label}
                fontSize={REVEAL_TITLE_PX / scale}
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
