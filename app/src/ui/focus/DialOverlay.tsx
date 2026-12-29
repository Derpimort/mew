import { memo, useEffect, useRef, type ReactNode } from 'react'
import type { Block } from '../../domain/types'
import { fmtDow, fmtTime } from '../../domain/time'
import { isAllDay, isBackground } from '../../domain/week'
import { clockDeg, rArc } from '../components/dialGeometry'
import { crossDaySpan, OG } from '../components/orbitGeometry'
import { getFocusLinkSnapshot, subscribeFocusLink, type FocusLit } from './focusLink'

const ReadoutItem = memo(function ReadoutItem({
  item,
  viewDayKey,
}: {
  item: Block
  viewDayKey: string
}) {
  return (
    <div className="focus-readout-item" data-block-id={item.id} style={{ visibility: 'hidden' }}>
      {readoutContent(item, viewDayKey)}
    </div>
  )
})

function readoutContent(item: Block, viewDayKey: string): ReactNode {
  const title = item.title.split('—')[0].trim()
  if (isAllDay(item)) {
    return (
      <>
        <span className="pri-range">
          all day
          {item.endDayKey && item.endDayKey > viewDayKey && (
            <span className="xd">→ {fmtDow(item.endDayKey).toLowerCase()}</span>
          )}
        </span>
        <span className="pri-sub">{title}</span>
      </>
    )
  }
  const span = crossDaySpan(item.startMin, item.endMin)
  const dueOnly = isBackground(item) && item.due != null
  return (
    <>
      <span className="pri-range">
        {dueOnly ? (
          <>due {fmtTime(item.due!)}</>
        ) : (
          <>
            {fmtTime(item.startMin)}
            <span className="dash">–</span>
            {fmtTime(span.endLabelMin)}
            {span.continuesAfter && <span className="xd">+1d</span>}
          </>
        )}
      </span>
      <span className="pri-sub">{title}</span>
    </>
  )
}

export function DialOverlay({
  vis,
  badges,
  radii,
  viewDayKey,
}: {
  vis: Block[]
  badges: Block[]
  radii: Map<string, number>
  viewDayKey: string
}) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const stage = ref.current?.closest('.nx-stage') as HTMLElement | null
    if (!stage) return
    const groups = stage.querySelectorAll('[data-block-id]')
    const apply = (lit: FocusLit | null) => {
      const id = lit?.id ?? null
      const block = id
        ? (vis.find((item) => item.id === id) ?? badges.find((item) => item.id === id))
        : null
      stage.dataset.focusLitId = id ?? ''
      for (const group of groups) group.removeAttribute('data-focus-lit')
      if (id)
        stage
          .querySelector(`[data-block-id="${CSS.escape(id)}"]`)
          ?.setAttribute('data-focus-lit', '')
      for (const item of stage.querySelectorAll('.focus-readout-item[data-block-id]')) {
        ;(item as HTMLElement).style.visibility =
          item.getAttribute('data-block-id') === id ? 'visible' : 'hidden'
      }
      const idle = stage.querySelector('.focus-readout-idle') as HTMLElement | null
      if (idle) idle.style.visibility = block ? 'hidden' : 'visible'
      const canvas = ref.current
      const context = canvas?.getContext('2d')
      context?.clearRect(0, 0, OG.w, OG.h)
      if (context && block && !isAllDay(block)) {
        const span = crossDaySpan(block.startMin, block.endMin)
        const dueBg = isBackground(block) && block.due != null
        const radius = radii.get(block.id) ?? OG.ro
        const path = new Path2D(
          rArc(
            OG.cx,
            OG.cy,
            radius,
            clockDeg(span.drawStart / 60),
            clockDeg((dueBg ? block.due! : span.drawEnd) / 60)
          )
        )
        context.setTransform(1, 0, 0, 1, OG.ox, 0)
        context.strokeStyle = getComputedStyle(canvas!)
          .getPropertyValue(block.tag === 'work' ? '--ice' : '--teal')
          .trim()
        context.lineWidth = 7
        context.lineCap = 'round'
        context.stroke(path)
      }
    }
    apply(getFocusLinkSnapshot().lit)
    const unsubscribe = subscribeFocusLink(({ lit }) => apply(lit))
    return () => {
      unsubscribe()
      stage.dataset.focusLitId = ''
      for (const group of groups) group.removeAttribute('data-focus-lit')
    }
  }, [badges, radii, vis])

  return (
    <>
      <canvas
        ref={ref}
        className="focus-dial-overlay"
        width={OG.w}
        height={OG.h}
        aria-hidden="true"
      />
      <div
        id="dial-hint"
        className="pri-readout dial-reveal focus-linked-readout"
        style={{
          left: `calc(${OG.cx + OG.ox}px * var(--dial-s, 1))`,
          top: `calc(${OG.h - 42}px * var(--dial-s, 1))`,
          pointerEvents: 'none',
        }}
      >
        <div className="focus-readout-item focus-readout-idle">
          <span className="pri-idle">hover any item for its time · click to open</span>
        </div>
        {[...badges, ...vis].map((item) => (
          <ReadoutItem key={item.id} item={item} viewDayKey={viewDayKey} />
        ))}

        <span className="sr-only">
          Use arrow keys to move between tasks, Enter to bring a task to the centre, Space to open
          its details, Escape to let the centre task run in the background.
        </span>
      </div>
    </>
  )
}
