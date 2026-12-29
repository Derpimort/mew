import { useEffect, useMemo, useRef, type CSSProperties } from 'react'
import type { Block } from '../../domain/types'
import { fmtDow, fmtTime } from '../../domain/time'
import { isAllDay, isBackground } from '../../domain/week'
import { clockDeg, rArc, rPolar } from '../components/dialGeometry'
import {
  crossDaySpan,
  labelBudget,
  OG,
  revealAnchorX,
  wrapLabel,
} from '../components/orbitGeometry'
import type { DialTextMode } from './focusLayout'
import {
  getFocusLinkSnapshot,
  subscribeFocusLink,
  useFocusLinkSnapshot,
  type FocusLit,
} from './focusLink'

type DialLabels = ReadonlyMap<string, { x: number; y: number; right: boolean }>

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

function DialTextOverlay({
  vis,
  badges,
  labels,
  viewDayKey,
  dialScale,
  textMode,
  timeNoteFor,
}: {
  vis: Block[]
  badges: Block[]
  labels: DialLabels
  viewDayKey: string
  dialScale: number
  textMode: DialTextMode
  timeNoteFor: (block: Block) => string
}) {
  const { lit } = useFocusLinkSnapshot()
  const items = useMemo(() => [...vis, ...badges], [vis, badges])
  const readouts = useMemo(
    () => items.map((block) => ({ id: block.id, text: readoutText(block, viewDayKey) })),
    [items, viewDayKey]
  )
  const titleFont = textMode === 'readable' ? Math.max(11, 13 * dialScale) / dialScale : 13
  const reveals = useMemo(
    () =>
      vis.flatMap((block) => {
        const label = labels.get(block.id)
        if (!label) return []
        const fitted = revealAnchorX(label.x, label.right, titleFont)
        const anchor = label.y < OG.cy ? fitted + (label.right ? 4 : -4) : fitted
        return [
          {
            block,
            label,
            anchor,
            lines: wrapLabel(
              block.title.split('—')[0].trim(),
              labelBudget(anchor, label.right, titleFont)
            ),
          },
        ]
      }),
    [labels, titleFont, vis]
  )

  return (
    <>
      <div
        id="dial-hint"
        className="pri-readout dial-reveal"
        style={
          {
            left: `calc(${OG.cx + OG.ox}px * var(--dial-s, 1))`,
            top: `calc(${OG.h - 42}px * var(--dial-s, 1))`,
            '--dial-hover-opacity': 1,
          } as CSSProperties
        }
      >
        <span className="pri-idle" style={{ opacity: lit ? 0 : 1 }} aria-hidden={!!lit}>
          hover any item for its time · click to open
        </span>
        {readouts.map(({ id, text }) => (
          <span
            key={id}
            className="focus-readout-item"
            style={{ opacity: lit?.id === id ? 1 : 0 }}
            aria-hidden={lit?.id !== id}
          >
            <span className="pri-range">{text.range}</span>
            <span className="pri-sub">{text.title}</span>
          </span>
        ))}
        <span className="sr-only">
          Use arrow keys to move between tasks, Enter to bring a task to the centre, Space to open
          its details, Escape to let the centre task run in the background.
        </span>
      </div>
      <div className="focus-dial-reveal" aria-hidden="true">
        {textMode !== 'none' &&
          reveals.map(({ block, label, anchor, lines }) => (
            <span
              key={block.id}
              className="focus-dial-reveal-label"
              style={{
                left: `calc(${anchor + OG.ox}px * var(--dial-s, 1))`,
                top: `calc(${label.y}px * var(--dial-s, 1))`,
                opacity: lit?.id === block.id ? 1 : 0,
                color: 'var(--ink)',
                fontFamily: "'Hanken Grotesk',sans-serif",
                fontSize:
                  textMode === 'readable'
                    ? 'calc(max(11px, 13px * var(--dial-s, 1)) / var(--dial-s, 1))'
                    : '13px',
                fontWeight: 760,
                lineHeight: 1.35,
                textAlign: label.right ? 'left' : 'right',
                transform: `translate(${label.right ? '0' : '-100%'}, -50%)`,
                textShadow: '0 0 3px var(--bg), 1px 0 2px var(--bg), -1px 0 2px var(--bg)',
              }}
            >
              {lines.map((line, index) => (
                <span key={index} className="focus-reveal-line">
                  {line}
                </span>
              ))}
              <span
                className="focus-reveal-line"
                style={{
                  color: 'var(--muted)',
                  fontFamily: "'JetBrains Mono',monospace",
                  fontSize:
                    textMode === 'readable'
                      ? 'calc(max(10px, 9px * var(--dial-s, 1)) / var(--dial-s, 1))'
                      : '9px',
                  lineHeight: 1.5,
                }}
              >
                {timeNoteFor(block)}
              </span>
            </span>
          ))}
      </div>
    </>
  )
}

export function DialOverlay({
  vis,
  badges,
  radii,
  labels,
  viewDayKey,
  dialScale,
  textMode,
  timeNoteFor,
}: {
  vis: Block[]
  badges: Block[]
  radii: Map<string, number>
  labels: DialLabels
  viewDayKey: string
  dialScale: number
  textMode: DialTextMode
  timeNoteFor: (block: Block) => string
}) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let colors = { ice: '', teal: '' }
    const readColors = () => {
      const style = getComputedStyle(canvas)
      colors = {
        ice: style.getPropertyValue('--ice').trim(),
        teal: style.getPropertyValue('--teal').trim(),
      }
    }
    readColors()
    const draw = (selected: FocusLit | null) => {
      const item = selected
        ? (vis.find((candidate) => candidate.id === selected.id) ??
          badges.find((candidate) => candidate.id === selected.id))
        : null
      const context = canvas.getContext('2d')
      if (!context) return
      context.setTransform(1, 0, 0, 1, 0, 0)
      context.clearRect(0, 0, canvas.width, canvas.height)
      if (!item || isAllDay(item)) return

      const scaleX = canvas.width / OG.w
      const scaleY = canvas.height / OG.h
      context.setTransform(scaleX, 0, 0, scaleY, OG.ox * scaleX, 0)
      const span = crossDaySpan(item.startMin, item.endMin)
      const dueBg = isBackground(item) && item.due != null
      const radius = radii.get(item.id) ?? OG.ro
      const endDeg = clockDeg((dueBg ? item.due! : span.drawEnd) / 60)
      const path = new Path2D(rArc(OG.cx, OG.cy, radius, clockDeg(span.drawStart / 60), endDeg))
      const color = item.tag === 'work' ? colors.ice : colors.teal
      context.strokeStyle = color
      context.lineWidth = 7
      context.lineCap = 'round'
      context.stroke(path)
      const [x, y] = rPolar(OG.cx, OG.cy, radius, endDeg)
      context.fillStyle = color
      context.beginPath()
      context.arc(x, y, 5, 0, Math.PI * 2)
      context.fill()
    }
    draw(getFocusLinkSnapshot().lit)
    const unsubscribe = subscribeFocusLink((state) => draw(state.lit))
    const observer = new ResizeObserver(([entry]) => {
      const ratio = Math.max(1, window.devicePixelRatio || 1)
      const width = Math.max(1, Math.round(entry.contentRect.width * ratio))
      const height = Math.max(1, Math.round(entry.contentRect.height * ratio))
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      draw(getFocusLinkSnapshot().lit)
    })
    observer.observe(canvas)
    const theme = canvas.closest('.stl') ?? document.documentElement
    const themeObserver = new MutationObserver(readColors)
    themeObserver.observe(theme, { attributes: true, attributeFilter: ['class', 'style'] })
    return () => {
      unsubscribe()
      observer.disconnect()
      themeObserver.disconnect()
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
      <DialTextOverlay
        vis={vis}
        badges={badges}
        labels={labels}
        viewDayKey={viewDayKey}
        dialScale={dialScale}
        textMode={textMode}
        timeNoteFor={timeNoteFor}
      />
    </>
  )
}
