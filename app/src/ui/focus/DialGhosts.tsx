import { useMemo } from 'react'
import { useLive, useMew } from '../../state/store'
import { dayKey } from '../../domain/time'
import { rArc, rPolar } from '../components/dialGeometry'
import { OG } from '../components/orbitGeometry'
import { useDrawnPreview } from './drawnPreview'
import { dialGhosts, type DialGhost } from './ghostModel'

/** The label a touched block wears, just outside its arc at the arc's middle. */
function labelAt(ghost: DialGhost): [number, number] {
  const end = ghost.d1 < ghost.d0 ? ghost.d1 + 360 : ghost.d1
  return rPolar(OG.cx, OG.cy, ghost.r + 16, (ghost.d0 + end) / 2)
}

/* VIEW 5: the dial's ghosts, while an option is pointed at. Their own
   aria-hidden svg above the dial (the panel's line says the same in words), in
   the dial's coordinates, so the dial's own svg takes no write on a hover. */
export function DialGhosts({
  radii,
  viewDayKey,
}: {
  radii: ReadonlyMap<string, number>
  viewDayKey: string
}) {
  const preview = useDrawnPreview()
  const blocks = useMew((s) => s.blocks)
  const nowMs = useMew((s) => s.nowMs)
  const live = useLive()
  const focusId = viewDayKey === dayKey(new Date(nowMs)) ? (live.current?.id ?? null) : null
  const ghosts = useMemo(
    () => (preview ? dialGhosts(blocks, preview, viewDayKey, radii, focusId) : []),
    [blocks, focusId, preview, radii, viewDayKey]
  )
  return <DialGhostLayer ghosts={ghosts} />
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
