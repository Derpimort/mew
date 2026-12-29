import { useEffect, useMemo, useRef, useState } from 'react'
import { clockNow, useLive, useMew } from '../../state/store'
import { liveNow } from '../../domain/liveNow'
import { dayKey, minOfDay } from '../../domain/time'
import { FocusOrbit } from '../components/FocusOrbit'
import { DayList } from './DayList'
import { dayRowsFor } from './dayRows'
import { NowPanel } from './NowPanel'
import { nowPanelModel } from './nowPanel'
import {
  focusModeOverride,
  focusScaleOverride,
  resolveFocusLayout,
  type FocusLayout,
} from './focusLayout'
import './focus.css'

export function FocusView() {
  const blocks = useMew((s) => s.blocks)
  const nowMs = useMew((s) => s.nowMs)
  const focusedDayKey = useMew((s) => s.focusedDayKey)
  const live = useLive()
  const rootRef = useRef<HTMLDivElement>(null)
  const choice = focusModeOverride(window.location.search)
  const scaleOverride = focusScaleOverride(window.location.search)
  const [layout, setLayout] = useState<FocusLayout>(() => resolveFocusLayout(1024, 900, choice))

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const resize = () => {
      const next = resolveFocusLayout(root.clientWidth, root.clientHeight, choice)
      root.style.setProperty('--dial-s', String(scaleOverride ?? next.dialScale))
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
  const nowMin = isToday ? minOfDay(now) : viewDayKey < todayKey ? 1440 : 0
  const panel = isToday
    ? nowPanelModel(live, nowMin)
    : nowPanelModel(liveNow(blocks, viewDayKey, nowMin), nowMin)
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
      style={{ '--dial-s': scaleOverride ?? layout.dialScale } as React.CSSProperties}
    >
      {layout.mode === 'dial' && (
        <div className="focus-dial">
          <FocusOrbit />
        </div>
      )}
      <div className="focus-day">
        <NowPanel model={panel} />
        {layout.mode !== 'panel' && (
          <DayList
            rows={rows}
            density={layout.density}
            label={`Blocks for ${isToday ? 'today' : viewDayKey}`}
          />
        )}
      </div>
    </div>
  )
}
