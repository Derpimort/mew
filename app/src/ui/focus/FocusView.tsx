import { useEffect, useMemo, useRef, useState } from 'react'
import { clockNow, useLive, useMew } from '../../state/store'
import { dayKey, minOfDay } from '../../domain/time'
import { FocusOrbit } from '../components/FocusOrbit'
import { dayLine, spokenDay, stepDay } from '../components/dialDay'
import { DayList } from './DayList'
import { dayRowsFor } from './dayRows'
import { NowPanel } from './NowPanel'
import { nowPanelModel, offDayPanelModel } from './nowPanelModel'
import {
  focusModeOverride,
  focusScaleOverride,
  focusTextOverride,
  resolveFocusLayout,
  type FocusLayout,
} from './focusLayout'
import './focus.css'

export function FocusView() {
  const blocks = useMew((s) => s.blocks)
  const nowMs = useMew((s) => s.nowMs)
  const focusedDayKey = useMew((s) => s.focusedDayKey)
  const focusDay = useMew((s) => s.focusDay)
  const live = useLive()
  const rootRef = useRef<HTMLDivElement>(null)
  const choice = focusModeOverride(window.location.search)
  const scaleOverride = focusScaleOverride(window.location.search)
  const textMode = focusTextOverride(window.location.search)
  const [activeScale, setActiveScale] = useState(scaleOverride ?? 0.62)
  const [layout, setLayout] = useState<FocusLayout>(() => resolveFocusLayout(1024, 900, choice))

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const resize = () => {
      const next = resolveFocusLayout(root.clientWidth, root.clientHeight, choice)
      const effectiveScale = scaleOverride ?? next.dialScale
      setActiveScale(effectiveScale)
      root.style.setProperty('--dial-s', String(effectiveScale))
      setLayout((previous) =>
        previous.mode === next.mode &&
        previous.arrangement === next.arrangement &&
        previous.density === next.density &&
        previous.chat === next.chat
          ? previous
          : next
      )
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(root)
    return () => observer.disconnect()
  }, [choice, scaleOverride])

  const now = new Date(Math.max(nowMs, clockNow()))
  const todayKey = dayKey(now)
  const viewDayKey = focusedDayKey ?? todayKey
  const isToday = viewDayKey === todayKey
  const isPast = viewDayKey < todayKey
  const nowMin = isToday ? minOfDay(now) : isPast ? 1440 : 0
  const panel = isToday
    ? nowPanelModel(live, nowMin)
    : offDayPanelModel(blocks, viewDayKey, isPast ? 'past' : 'future')
  const rows = useMemo(
    () => dayRowsFor(blocks, viewDayKey, nowMin, isToday),
    [blocks, viewDayKey, nowMin, isToday]
  )

  return (
    <div
      ref={rootRef}
      className="focus-view"
      data-mode={layout.mode}
      data-arrangement={layout.arrangement}
      data-density={layout.density}
      data-chat={layout.chat}
      data-dial-text={textMode}
      style={{ '--dial-s': activeScale } as React.CSSProperties}
    >
      {layout.mode === 'dial' && (
        <div className="focus-dial">
          <FocusOrbit dialScale={activeScale} textMode={textMode} />
        </div>
      )}
      <div className="focus-day">
        {layout.mode !== 'dial' && (
          <nav className="focus-list-day" aria-label="Choose day">
            <button
              type="button"
              aria-label={`previous day — ${spokenDay(stepDay(viewDayKey, -1))}`}
              onClick={() => focusDay(stepDay(viewDayKey, -1))}
            >
              ‹
            </button>
            <span>{dayLine(viewDayKey)}</span>
            <button
              type="button"
              aria-label={`next day — ${spokenDay(stepDay(viewDayKey, 1))}`}
              onClick={() => focusDay(stepDay(viewDayKey, 1))}
            >
              ›
            </button>
            {!isToday && (
              <button type="button" className="focus-list-today" onClick={() => focusDay(null)}>
                back to today
              </button>
            )}
          </nav>
        )}
        <NowPanel model={panel} />
        {layout.mode !== 'panel' && (
          <DayList
            key={viewDayKey}
            rows={rows}
            density={layout.density}
            label={`Blocks for ${isToday ? 'today' : viewDayKey}`}
            emptyText={isPast ? 'A clear day.' : 'A clear day — room for what matters.'}
          />
        )}
      </div>
    </div>
  )
}
