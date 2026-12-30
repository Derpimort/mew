import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { clockNow, useLive, useMew } from '../../state/store'
import { dayKey, minOfDay } from '../../domain/time'
import type { Tag } from '../../domain/types'
import { blocksForDay, isAllDay, isBackground } from '../../domain/week'
import { FocusOrbit } from '../components/FocusOrbit'
import { ThreadRail } from '../components/ThreadRail'
import { BlockCard } from '../components/BlockCard'
import { DayPicker } from '../components/DayPicker'
import { dayLine, spokenDay, stepDay } from '../components/dialDay'
import { badgeAriaLabel, dialBadges } from '../components/orbitGeometry'
import { DayList } from './DayList'
import { dayRowsFor } from './dayRows'
import { useDrawnPreview } from './drawnPreview'
import { previewRows } from './ghostModel'
import { PreviewLine } from './PreviewLine'
import { NowPanel } from './NowPanel'
import { nowPanelModel, offDayPanelModel } from './nowPanelModel'
import { readFocusMode, writeFocusMode } from './focusPrefs'
import { requestFocusOpen } from './focusOpen'
import { useReturnFocus } from './useReturnFocus'
import { tagTint } from './tagTint'
import {
  focusModeOverride,
  focusScaleOverride,
  focusTextOverride,
  resolveFocusLayout,
  type FocusLayout,
  type FocusModeChoice,
} from './focusLayout'
import './focus.css'

const DIAL_WAITS = 'dial comes back when the window has room'

/* the all-day chips take their block's tint, the one the rows wear */
const chipTint = (tag: Tag) => {
  const tint = tagTint(tag)
  return { '--chip-soft': tint.soft, '--chip-ring': tint.ring } as React.CSSProperties
}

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
        previous.minimised === next.minimised &&
        previous.dialDeferred === next.dialDeferred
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
  /* VIEW 5: while an option is pointed at, the list shows the day it would make */
  const preview = useDrawnPreview()
  const rows = useMemo(
    () =>
      preview
        ? previewRows(blocks, preview, viewDayKey, nowMin, isToday)
        : dayRowsFor(blocks, viewDayKey, nowMin, isToday),
    [blocks, preview, viewDayKey, nowMin, isToday]
  )
  const allDay = useMemo(() => dialBadges(blocks, viewDayKey), [blocks, viewDayKey])
  const mode = layout?.mode
  const dialHidden = mode !== 'dial'
  /* the view's card belongs to the mode it opened in: a resize that changes
     the mode closes it, and the mode coming back leaves it closed */
  const [cardMode, setCardMode] = useState(mode)
  if (cardMode !== mode) {
    setCardMode(mode)
    setOpenId(null)
  }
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
  /* it closes as the dial's does: Escape, or a press anywhere outside it; and
     focus goes back to what opened it */
  useReturnFocus(openBlock ? openBlock.id : null)
  useEffect(() => {
    if (!openBlock) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setOpenId(null)
    }
    const onDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest('.nx-card'))) setOpenId(null)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [openBlock])
  /* the date between the day arrows opens the dial's day picker; a pick or
     Escape hands focus back to the date, a press elsewhere leaves it there */
  const [picking, setPicking] = useState(false)
  const pickRef = useRef<HTMLButtonElement>(null)
  const closePicker = useCallback(() => {
    setPicking(false)
    pickRef.current?.focus()
  }, [])
  const dismissPicker = useCallback(() => setPicking(false), [])
  /* a block let run in the background while it runs: the panel offers it back */
  const resting =
    dialHidden && isToday
      ? blocksForDay(blocks, viewDayKey).find(
          (block) =>
            block.status === 'open' &&
            isBackground(block) &&
            !isAllDay(block) &&
            block.startMin <= nowMin &&
            nowMin < block.endMin
        )
      : undefined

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
            /* an explicit dial the window has no room for says it waits */
            title={option === 'dial' && layout?.dialDeferred ? DIAL_WAITS : undefined}
            aria-describedby={
              option === 'dial' && layout?.dialDeferred ? 'focus-dial-waits' : undefined
            }
            onClick={() => {
              setOpenId(null)
              setChoice(option)
              writeFocusMode(window.localStorage, option)
            }}
          >
            {option}
          </button>
        ))}
        {layout?.dialDeferred && (
          <span id="focus-dial-waits" className="sr-only">
            {DIAL_WAITS}
          </span>
        )}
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
                <span className="focus-list-date">
                  <button
                    ref={pickRef}
                    type="button"
                    className="focus-list-pick"
                    aria-haspopup="dialog"
                    aria-expanded={picking}
                    onClick={() => (picking ? closePicker() : setPicking(true))}
                  >
                    {dayLine(viewDayKey)}
                    <span className="sr-only"> — change day</span>
                  </button>
                  {picking && (
                    /* the dial's picker, in the dial clock's dress */
                    <span className="nx-clock focus-list-dp">
                      <DayPicker
                        viewDayKey={viewDayKey}
                        todayKey={todayKey}
                        triggerRef={pickRef}
                        onClose={closePicker}
                        onDismiss={dismissPicker}
                        onPick={(key) => {
                          stepTo(key === todayKey ? null : key)
                          closePicker()
                        }}
                      />
                    </span>
                  )}
                </span>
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
            resume={
              resting
                ? {
                    title: resting.title.split('—')[0].trim(),
                    onPromote: () => setAttention(resting.id, 'focus'),
                  }
                : undefined
            }
          >
            <PreviewLine viewDayKey={viewDayKey} />
          </NowPanel>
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
