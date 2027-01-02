import { useMemo } from 'react'
import { nxwY } from '../components/dialGeometry'
import { crossDaySpan } from '../components/orbitGeometry'
import { useDrawnPreview } from './drawnPreview'
import { spanText, weekGhostsForDay, type WeekGhost } from './ghostModel'
import './ghostWeek.css'

/* VIEW 5: the Week grid's ghost layer, one per day column. Each column
   subscribes to the pointed-at option itself, so a hover on a chip renders
   these seven layers and leaves the grid as it is. */
export function WeekGhosts({ dayKey, H }: { dayKey: string; H: number }) {
  const preview = useDrawnPreview()
  const ghosts = useMemo(
    () => (preview ? weekGhostsForDay(preview, dayKey) : []),
    [preview, dayKey]
  )
  return <WeekGhostLayer ghosts={ghosts} H={H} />
}

/** The ghosts themselves (pure: the day's ghosts in, the boxes out), placed
    as the grid places a block. aria-hidden: the panel's line and the chat
    carry the words. */
export function WeekGhostLayer({ ghosts, H }: { ghosts: WeekGhost[]; H: number }) {
  if (!ghosts.length) return null
  return (
    <div className="wk-preview-ghosts" aria-hidden="true">
      {ghosts.map((ghost) => {
        const sH = ghost.startMin / 60
        const eH = Math.min(crossDaySpan(ghost.startMin, ghost.endMin).drawEnd / 60, 24)
        const top = nxwY(sH, H) + 1.5
        const height = Math.max(10, nxwY(eH, H) - nxwY(sH, H) - 4)
        return (
          <div
            key={ghost.key}
            className={`wk-preview-ghost ${ghost.kind} ${ghost.shape} ${ghost.tag === 'work' ? 'work' : 'life'}${height < 24 ? ' thin' : ''}${height < 15 ? ' tiny' : ''}`}
            data-ghost={ghost.kind}
            data-ghost-shape={ghost.shape}
            style={{ top, height }}
          >
            <span className="wk-preview-title">{ghost.title}</span>
            {height >= 24 && (
              <span className="wk-preview-time">
                {ghost.label ?? spanText(ghost.startMin, ghost.endMin)}
              </span>
            )}
            {/* a window's words read whole at every width: a column too
                narrow for them shows the same window as its two times
                (ghostWeek.css picks one by the column's width) */}
            {height >= 24 && ghost.label && (
              <span className="wk-preview-time wk-preview-short">
                {spanText(ghost.startMin, ghost.endMin)}
              </span>
            )}
          </div>
        )
      })}
    </div>
  )
}
