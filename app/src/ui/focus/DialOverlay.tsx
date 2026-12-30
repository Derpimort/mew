import { useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react'
import type { Block } from '../../domain/types'
import { fmtDow, fmtTime } from '../../domain/time'
import { isAllDay, isBackground } from '../../domain/week'
import { clockDeg, rArc, rPolar } from '../components/dialGeometry'
import { crossDaySpan, OG } from '../components/orbitGeometry'
import type { DialTextMode } from './focusLayout'
import {
  getFocusLinkSnapshot,
  subscribeFocusLink,
  useFocusLinkSnapshot,
  type FocusLit,
} from './focusLink'
import { numeralBoxes, placeReveal, REVEAL_PAD_X } from './revealPlacement'
import { revealOwnClass, setRevealRules } from './revealSheet'

/** About the callouts' own fade: long enough to cross the gap between two arcs. */
const REVEAL_LET_GO_MS = 160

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
  const reveals = useMemo(() => {
    if (textMode === 'none') return []
    const numerals = numeralBoxes(dialScale, textMode)
    return vis.flatMap((block) => {
      const label = labels.get(block.id)
      if (!label) return []
      const title = block.title.split('—')[0].trim()
      const time = timeNoteFor(block)
      const place = placeReveal(label, title, time, dialScale, numerals)
      return [{ block, time, right: label.right, place }]
    })
  }, [dialScale, labels, textMode, timeNoteFor, vis])
  const litReveal = lit && reveals.some(({ block }) => block.id === lit.id) ? lit.id : null
  const revealing = litReveal !== null
  const revealRef = useRef<HTMLDivElement>(null)
  const letGo = useRef<number | undefined>(undefined)
  /* while a reveal shows, the lit block's resting callout hides and the callouts
     a pointer over the dial brings up step back, so no fragment of a neighbour
     peeks out beside the chip (at rest they stay hidden). An attribute on the
     stage for focus.css's step-back, and a class on the stage that one of
     revealSheet.ts's rules keys on for the own callout: the shipped CSP refuses
     a <style> element, and a hover writes nothing into the dial's svg. Layout
     effects, so both land in the frame the chip shows. */
  useLayoutEffect(() => {
    const stage = revealRef.current?.closest<HTMLElement>('.nx-stage')
    if (!stage) return
    window.clearTimeout(letGo.current)
    if (revealing) {
      stage.dataset.revealLit = 'true'
      return
    }
    if (stage.dataset.revealLit !== 'true') return
    /* a pointer going arc to arc crosses the gaps between them: letting go a
       beat late keeps the other callouts from rising and stepping back again
       (and every callout from restyling) at each gap */
    letGo.current = window.setTimeout(() => {
      stage.dataset.revealLit = 'false'
    }, REVEAL_LET_GO_MS)
  }, [revealing])
  useLayoutEffect(() => {
    const stage = revealRef.current?.closest<HTMLElement>('.nx-stage')
    if (!stage || !litReveal) return
    const own = revealOwnClass(litReveal)
    stage.classList.add(own)
    return () => stage.classList.remove(own)
  }, [litReveal])
  /* the rules change with the day's blocks, never on a hover */
  const revealIds = reveals.map(({ block }) => block.id).join('\n')
  useLayoutEffect(() => {
    setRevealRules(revealIds ? revealIds.split('\n') : [])
  }, [revealIds])
  useEffect(
    () => () => {
      window.clearTimeout(letGo.current)
      setRevealRules([])
    },
    []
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
            /* up while a dial item is lit (hover or keyboard) or a pointer is over
               the dial; a row lights its arc and reveal, not this readout */
            opacity: lit?.source === 'dial' ? 1 : undefined,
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
      <div ref={revealRef} className="focus-dial-reveal" aria-hidden="true">
        {reveals.map(({ block, time, right, place }) => (
          <span
            key={block.id}
            className="focus-dial-reveal-label"
            data-block-id={block.id}
            style={
              {
                left: `calc(${place.anchor + OG.ox}px * var(--dial-s, 1))`,
                top: `calc(${place.centerY}px * var(--dial-s, 1))`,
                opacity: lit?.id === block.id ? 1 : 0,
                /* fades in, leaves at once: one fade per hover, not two */
                transition: lit?.id === block.id ? 'opacity 0.14s ease' : 'none',
                textAlign: right ? 'left' : 'right',
                transform: `translate(${right ? '0' : '-100%'}, -50%)`,
                /* the padding grows the backdrop outward; the text stays on its anchor */
                marginLeft: right ? -REVEAL_PAD_X : REVEAL_PAD_X,
                '--reveal-soft': block.tag === 'work' ? 'var(--ice-soft)' : 'var(--teal-soft)',
              } as CSSProperties
            }
          >
            {place.lines.map((line, index) => (
              <span key={index} className="focus-reveal-line">
                {line}
              </span>
            ))}
            <span className="focus-reveal-line focus-reveal-time">{time}</span>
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
