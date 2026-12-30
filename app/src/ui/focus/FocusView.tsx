import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { clockNow, useLive, useMew } from '../../state/store'
import { dayKey, minOfDay } from '../../domain/time'
import type { Tag } from '../../domain/types'
import { FocusOrbit } from '../components/FocusOrbit'
import { ThreadRail } from '../components/ThreadRail'
import { BlockCard } from '../components/BlockCard'
import { dayLine, spokenDay, stepDay } from '../components/dialDay'
import { badgeAriaLabel, dialBadges } from '../components/orbitGeometry'
import { DayList } from './DayList'
import { dayRowsFor } from './dayRows'
import { NowPanel } from './NowPanel'
import { nowPanelModel, offDayPanelModel } from './nowPanelModel'
import { readFocusMode, writeFocusMode } from './focusPrefs'
import { requestFocusOpen } from './focusOpen'
import {
  focusModeOverride,
  focusScaleOverride,
  focusTextOverride,
  resolveFocusLayout,
  type FocusLayout,
  type FocusModeChoice,
} from './focusLayout'
import './focus.css'

/* the all-day chips take their block's tint, the way the rows do */
const chipTint = (tag: Tag) =>
  ({
    '--chip-soft': tag === 'work' ? 'var(--ice-soft)' : 'var(--teal-soft)',
    '--chip-accent': tag === 'work' ? 'var(--ice-bd)' : 'var(--teal)',
  }) as React.CSSProperties

export function FocusView() {
  const blocks = useMew((s) => s.blocks)
  const nowMs = useMew((s) => s.nowMs)
  const focusedDayKey = useMew((s) => s.focusedDayKey)
  const focusDay = useMew((s) => s.focusDay)
  const noteReferent = useMew((s) => s.noteReferent)
  const setAttention = useMew((s) => s.setAttention)
  const live = useLive()
  const rootRef = useRef<HTMLDivElement>(null)
  const [choice, setChoice] = useState<FocusModeChoice>(() =>
    focusModeOverride(window.location.search, readFocusMode(window.localStorage))
  )
  const scaleOverride = focusScaleOverride(window.location.search)
  const textMode = focusTextOverride(window.location.search)
  const [activeScale, setActiveScale] = useState(scaleOverride ?? 0.62)
  /* null until the stage is measured: measured before paint, so a cold load
     in a narrow window never mounts the dial only to drop it */
  const [layout, setLayout] = useState<FocusLayout | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    const resize = () => {
      const next = resolveFocusLayout(root.clientWidth, root.clientHeight, choice)
      const effectiveScale = scaleOverride ?? next.dialScale
      setActiveScale(effectiveScale)
      root.style.setProperty('--dial-s', String(effectiveScale))
      setLayout((previous) =>
        previous &&
        previous.mode === next.mode &&
        previous.arrangement === next.arrangement &&
        previous.density === next.density &&
        previous.minimised === next.minimised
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
  const allDay = useMemo(() => dialBadges(blocks, viewDayKey), [blocks, viewDayKey])
  const mode = layout?.mode
  const dialHidden = mode !== 'dial'
  /* every route to a card lands on the same one: the dial's own when it is on
     screen, else this view's */
  const open = (id: string) => {
    if (requestFocusOpen(id)) return
    setOpenId(id)
    noteReferent(id) // tapping a block makes it the conversational "it" (#320)
  }
  const openBlock = dialHidden && openId ? blocks.find((block) => block.id === openId) : undefined
  /* this view's card belongs to the day and the mode it was opened in */
  const stepTo = (key: string | null) => {
    setOpenId(null)
    focusDay(key)
  }

  return (
    <div
      ref={rootRef}
      className="focus-view"
      data-mode={mode}
      data-arrangement={layout?.arrangement}
      data-density={layout?.density}
      data-minimised={layout?.minimised}
      data-dial-text={textMode}
      style={{ '--dial-s': activeScale } as React.CSSProperties}
    >
      {/* first in tab order, as it is first on screen (top left) */}
      <div className="focus-mode-switch" role="group" aria-label="Focus view mode">
        {(['auto', 'dial', 'list', 'panel'] as const).map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={choice === option}
            onClick={() => {
              setOpenId(null)
              setChoice(option)
              writeFocusMode(window.localStorage, option)
            }}
          >
            {option}
          </button>
        ))}
      </div>
      {mode === 'dial' && (
        <div className="focus-dial">
          <FocusOrbit dialScale={activeScale} textMode={textMode} />
        </div>
      )}
      {layout && (
        <div className="focus-day">
          {dialHidden && (
            <div className="focus-list-head">
              <nav className="focus-list-day" aria-label="Choose day">
                <button
                  type="button"
                  aria-label={`previous day — ${spokenDay(stepDay(viewDayKey, -1))}`}
                  onClick={() => stepTo(stepDay(viewDayKey, -1))}
                >
                  ‹
                </button>
                <span>{dayLine(viewDayKey)}</span>
                <button
                  type="button"
                  aria-label={`next day — ${spokenDay(stepDay(viewDayKey, 1))}`}
                  onClick={() => stepTo(stepDay(viewDayKey, 1))}
                >
                  ›
                </button>
                {!isToday && (
                  <button type="button" className="focus-list-today" onClick={() => stepTo(null)}>
                    back to today
                  </button>
                )}
              </nav>
              {/* the dial's loose-threads rail, for when the dial is hidden */}
              <div className="focus-threads">
                <ThreadRail onOpen={open} />
              </div>
              {allDay.length > 0 && (
                <div
                  className="focus-allday"
                  role="group"
                  aria-label={
                    isToday
                      ? "today's all-day labels"
                      : `all-day labels for ${spokenDay(viewDayKey)}`
                  }
                >
                  {allDay.map((block) => (
                    <button
                      key={block.id}
                      type="button"
                      className={`focus-allday-chip${block.status === 'done' ? ' done' : ''}`}
                      style={chipTint(block.tag)}
                      aria-haspopup="dialog"
                      aria-label={badgeAriaLabel(block, viewDayKey)}
                      title={block.title}
                      onClick={() => open(block.id)}
                    >
                      {block.title.split('—')[0].trim()}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <NowPanel
            model={panel}
            onOpen={panel.blockId ? () => open(panel.blockId!) : undefined}
            /* the dial's centre chip, for when the dial is hidden */
            onDemote={
              dialHidden && isToday && live.current
                ? () => setAttention(live.current!.id, 'background')
                : undefined
            }
          />
          {mode !== 'panel' && (
            <DayList
              key={viewDayKey}
              rows={rows}
              density={layout.density}
              label={`Blocks for ${isToday ? 'today' : viewDayKey}`}
              emptyText={isPast ? 'A clear day.' : 'A clear day — room for what matters.'}
              onOpen={open}
              onPromote={(id) => setAttention(id, 'focus')}
            />
          )}
        </div>
      )}
      {openBlock && (
        <BlockCard
          variant="center"
          block={openBlock}
          isNow={isToday && openBlock.id === live.current?.id}
          offDay={isToday ? undefined : isPast ? 'past' : 'future'}
          pinned
          onClose={() => setOpenId(null)}
          style={{ left: '50%', top: '50%' }}
        />
      )}
    </div>
  )
}
