import { useEffect, useRef } from 'react'
import type { Block } from '../../domain/types'
import { fmtDow, fmtTime } from '../../domain/time'
import { isAllDay, isBackground } from '../../domain/week'
import { clockDeg, rArc } from '../components/dialGeometry'
import { crossDaySpan, OG } from '../components/orbitGeometry'
import { getFocusLinkSnapshot, subscribeFocusLink, type FocusLit } from './focusLink'

function readoutText(item: Block, viewDayKey: string) {
  const title = item.title.split('—')[0].trim()
  if (isAllDay(item)) {
    return {
      range: `all day${item.endDayKey && item.endDayKey > viewDayKey ? ` → ${fmtDow(item.endDayKey).toLowerCase()}` : ''}`,
      title,
    }
  }
  const span = crossDaySpan(item.startMin, item.endMin)
  const dueOnly = isBackground(item) && item.due != null
  return {
    range: dueOnly
      ? `due ${fmtTime(item.due!)}`
      : `${fmtTime(item.startMin)}–${fmtTime(span.endLabelMin)}${span.continuesAfter ? ' +1d' : ''}`,
    title,
  }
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
  const hintRef = useRef<HTMLDivElement>(null)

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
      const canvas = ref.current
      const context = canvas?.getContext('2d')
      if (!context) return
      context.setTransform(1, 0, 0, 1, 0, 0)
      context.clearRect(0, 0, OG.w, OG.h)
      context.setTransform(1, 0, 0, 1, OG.ox, 0)
      if (block && !isAllDay(block)) {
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
        context.strokeStyle = getComputedStyle(canvas!)
          .getPropertyValue(block.tag === 'work' ? '--ice' : '--teal')
          .trim()
        context.lineWidth = 7
        context.lineCap = 'round'
        context.stroke(path)
      }
      if (hintRef.current) {
        const text = block
          ? readoutText(block, viewDayKey)
          : { range: 'hover any item for its time · click to open', title: '' }
        hintRef.current.setAttribute('aria-label', `${text.title}, ${text.range}`)
        const range = hintRef.current.querySelector('.pri-range')
        if (range) range.textContent = text.range
        const title = hintRef.current.querySelector('.pri-sub')
        if (title) title.textContent = text.title
      }
      if (block || stage.dataset.dialHover === 'true') {
        const { range, title } = block
          ? readoutText(block, viewDayKey)
          : { range: 'hover any item for its time · click to open', title: '' }
        context.textAlign = 'center'
        context.fillStyle = getComputedStyle(canvas!).getPropertyValue('--ink').trim()
        context.font = '600 14px "JetBrains Mono"'
        context.fillText(range, OG.cx + OG.ox, OG.h - 42)
        if (title) {
          context.fillStyle = getComputedStyle(canvas!).getPropertyValue('--muted').trim()
          context.font = '600 11.5px "Hanken Grotesk"'
          context.fillText(title, OG.cx + OG.ox, OG.h - 26)
        }
      }
    }
    apply(getFocusLinkSnapshot().lit)
    const unsubscribe = subscribeFocusLink(({ lit }) => apply(lit))
    return () => {
      unsubscribe()
      stage.dataset.focusLitId = ''
      for (const group of groups) group.removeAttribute('data-focus-lit')
    }
  }, [badges, radii, viewDayKey, vis])

  return (
    <>
      <canvas
        ref={ref}
        className="focus-dial-overlay"
        width={OG.w}
        height={OG.h}
        aria-hidden="true"
      />
      <div ref={hintRef} id="dial-hint" className="sr-only pri-readout">
        <span className="pri-range" hidden />
        <span className="pri-sub" hidden />
        Use arrow keys to move between tasks, Enter to bring a task to the centre, Space to open its
        details, Escape to let the centre task run in the background.
      </div>
    </>
  )
}
