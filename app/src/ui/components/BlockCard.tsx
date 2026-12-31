/* The block detail card — shared by both views (DESIGN_LANGUAGE §3).
   Actions resolve through the store; external (calendar) events get no
   move/hold until their owner takes a copy. An all-day entry (#27) is a label on the day:
   no clock line, no Done (a holiday isn't a mew), nothing that starts, moves
   or holds it — only Remove, when the label is MEW's own. */

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useMew } from '../../state/store'
import type { Block } from '../../domain/types'
import { fmtDow, fmtTime } from '../../domain/time'
import { duration, isAllDay } from '../../domain/week'
import { carriedBy } from '../../domain/calendarLinks'
import type { DockAct } from './weekKeys'

export function BlockCard({
  block,
  isNow,
  style,
  onClose,
  variant,
  pinned,
  offDay,
  onStep,
  onActed,
}: {
  block: Block
  isNow: boolean
  style?: CSSProperties
  onClose: () => void
  /** 'center' = docked in the dial face; 'dock' = the week view's footer strip.
      Docked cards live in reserved space, so they never cover other blocks. */
  variant?: 'center' | 'dock'
  /** Clicked-and-held selection: hover stops mattering, the × explains why. */
  pinned?: boolean
  /** The dial is showing another day (#23): time-relative actions (Start now,
      Interrupt, Move — which re-places into today/tomorrow) mean nothing there.
      A lived day ('past') keeps Done, Hold and Remove; a day ahead ('future')
      keeps Hold and Remove only — a mew is credited when a block is finished,
      never before it happens, exactly as today and Week never offer Done for an
      upcoming block. */
  offDay?: 'past' | 'future'
  /** The Week dock's 'longer' and 'shorter' (task 89): one step of the grid's
      snap at the block's end. Returns why the block holds, or null when it
      changed. Only a view that passes it shows the two buttons. */
  onStep?: (dir: 1 | -1) => string | null
  /** Each action, once the store has acted (task 92): the Week reads it out in
      its status line. `before` is the block as the card showed it. */
  onActed?: (before: Block, act: DockAct) => void
}) {
  const toggleComplete = useMew((s) => s.toggleComplete)
  const reopenBlock = useMew((s) => s.reopenBlock)
  const startNow = useMew((s) => s.startNow)
  const interruptBlock = useMew((s) => s.interruptBlock)
  const moveToNextFree = useMew((s) => s.moveToNextFree)
  const toggleProtected = useMew((s) => s.toggleProtected)
  const removeBlock = useMew((s) => s.removeBlock)
  const makeOwnCopy = useMew((s) => s.makeOwnCopy)
  const splitInTwo = useMew((s) => s.splitInTwo)
  /* a meeting on more than one calendar names them (#80); read only then */
  const carried = useMew((s) =>
    block.external?.alsoOn?.length ? carriedBy(block, s.settings.calendars) : null
  )

  const done = block.status === 'done'
  const allDay = isAllDay(block)
  const life = block.tag !== 'work'
  const act = (fn: () => void, kind: DockAct) => () => {
    fn()
    onActed?.(block, kind)
    onClose()
  }

  /* the remove affordance (#334): a one-line confirm, then delete. On a done
     block this deletes the block AND its mew (undoable) — the same confirm path
     the chat proposal's "remove it" chip runs (store.removeBlock). External
     (calendar) events aren't ours to delete, so they never show it. */
  const [confirming, setConfirming] = useState(false)

  /* task 89: a step the block could not take says why, in the tag's place,
     while the block is as it was when the button held */
  const [held, setHeld] = useState<{
    id: string
    startMin: number
    endMin: number
    why: string
  } | null>(null)
  const holdLine =
    held && held.id === block.id && held.startMin === block.startMin && held.endMin === block.endMin
      ? held.why
      : null
  const step = (dir: 1 | -1) => () => {
    const why = onStep?.(dir) ?? null
    setHeld(why ? { id: block.id, startMin: block.startMin, endMin: block.endMin, why } : null)
  }
  const copyControl =
    variant === 'dock' && block.external && !done && !allDay ? (
      <button type="button" className="ca sec" onClick={act(() => makeOwnCopy(block.id), 'copy')}>
        make it my own copy
      </button>
    ) : null
  const splitControl =
    variant === 'dock' && !done && !allDay ? (
      <button type="button" className="ca sec" onClick={act(() => splitInTwo(block.id), 'split')}>
        split in two
      </button>
    ) : null

  /* the confirm takes the place of "Remove", so it takes its focus too, and
     cancel hands focus back (task 91): never to the page's body */
  const confirmRef = useRef<HTMLButtonElement>(null)
  const removeRef = useRef<HTMLButtonElement>(null)
  const asked = useRef(false)
  useEffect(() => {
    if (confirming) {
      asked.current = true
      confirmRef.current?.focus()
    } else if (asked.current) {
      asked.current = false
      removeRef.current?.focus()
    }
  }, [confirming])
  const removeControl = block.external ? null : confirming ? (
    <>
      <button
        ref={confirmRef}
        type="button"
        className="ca pri"
        onClick={act(() => removeBlock(block.id), 'remove')}
      >
        {done ? 'Remove the mew?' : 'Remove?'}
      </button>
      <button type="button" className="ca sec" onClick={() => setConfirming(false)}>
        cancel
      </button>
    </>
  ) : (
    <button
      ref={removeRef}
      type="button"
      className="ca sec"
      title={
        done
          ? 'delete this completed block and its mew — undoable'
          : 'delete this block from the week — undoable'
      }
      onClick={() => setConfirming(true)}
    >
      Remove
    </button>
  )

  return (
    <div
      className={'nx-card' + (variant ? ` ${variant}` : '')}
      style={style}
      onClick={(e) => e.stopPropagation()}
    >
      {pinned && (
        <button type="button" className="cx" aria-label="close" title="deselect" onClick={onClose}>
          ×
        </button>
      )}
      <div className="cbody">
        <div className="ct">{block.title}</div>
        {/* the calendars' full names are the line's title: a long pair ends in
            an ellipsis on the narrow card (#80) */}
        <div className="cm" title={carried ?? undefined}>
          {allDay ? (
            <>
              all day
              {block.endDayKey ? ` · ${fmtDow(block.dayKey)} – ${fmtDow(block.endDayKey)}` : ''}
            </>
          ) : (
            <>
              {fmtTime(block.startMin)} – {fmtTime(block.endMin)} · {duration(block)} min
            </>
          )}
          {block.protected && !allDay ? ' · held' : ''}
          {done ? ' · done' : ''}
          {block.optional ? " · tentative — doesn't hold the time" : ''}
          {carried ? ` · ${carried}` : ''}
        </div>
        {holdLine ? (
          <div className="cwhy" title={holdLine}>
            {holdLine}
          </div>
        ) : (
          <span className={'ctag' + (life ? ' life' : '')}>
            {block.external
              ? allDay
                ? 'calendar · all day'
                : 'calendar'
              : allDay
                ? 'all day'
                : block.tag === 'work'
                  ? 'work'
                  : block.tag === 'rest'
                    ? 'rest · earned'
                    : 'life'}
            {block.optional ? ' · optional' : ''}
          </span>
        )}
      </div>
      {/* the pointer's other way to resize: one grid step through the same
          dragMove rule, with any overlap named and a way back */}
      {onStep && !done && !allDay && !block.external && (
        <div className="csteps" role="group" aria-label="length">
          <button
            type="button"
            className="ca step"
            title="end it 5 minutes later; undo that takes it back"
            onClick={step(1)}
          >
            longer
          </button>
          <button
            type="button"
            className="ca step"
            title="end it 5 minutes sooner; undo that takes it back"
            onClick={step(-1)}
          >
            shorter
          </button>
        </div>
      )}
      {/* an all-day label holds no clock: Remove for MEW's own, take a copy for a calendar's */}
      {allDay && !done && !block.external && <div className="cacts">{removeControl}</div>}
      {allDay && !done && block.external && <div className="cacts">{copyControl}</div>}
      {!done && !allDay && (
        <div className="cacts">
          {copyControl}
          {splitControl}
          {offDay === 'past' ? (
            <button
              type="button"
              className="ca pri"
              onClick={act(() => toggleComplete(block.id), 'done')}
            >
              Done — a mew
            </button>
          ) : offDay === 'future' ? null : isNow || block.startedAt != null ? (
            <>
              <button
                type="button"
                className="ca pri"
                onClick={act(() => toggleComplete(block.id), 'done')}
              >
                Done — a mew
              </button>
              {!block.external && (
                <button
                  type="button"
                  className="ca sec"
                  title="stop here; the remaining minutes roll to the next free slot"
                  onClick={act(() => interruptBlock(block.id), 'interrupt')}
                >
                  Interrupt — finish later
                </button>
              )}
            </>
          ) : (
            !block.external && (
              <button
                type="button"
                className="ca pri"
                onClick={act(() => startNow(block.id), 'start')}
              >
                Start now
              </button>
            )
          )}
          {!block.external && (
            <>
              {!offDay && (
                <button
                  type="button"
                  className="ca sec"
                  title="re-place this block in the next free slot"
                  onClick={act(() => moveToNextFree(block.id), 'move')}
                >
                  Move
                </button>
              )}
              <button
                type="button"
                className="ca sec"
                title={
                  block.protected
                    ? 'held = protected. Release lets MEW move it when right-sizing, and frees the slot.'
                    : 'Hold protects this block: MEW never moves it, and calendars show you as busy.'
                }
                onClick={act(() => toggleProtected(block.id), block.protected ? 'release' : 'hold')}
              >
                {block.protected ? 'Release hold' : 'Hold (protect)'}
              </button>
              {removeControl}
            </>
          )}
        </div>
      )}
      {/* a done block keeps its ✓ but is no longer walled off (#334): the same
          remove control, one-line confirm, deletes the block and its mew.
          Task 88: "Open again" takes the mew back with a receipt, and "undo
          that" marks it done again */}
      {done && (
        <div className="cacts">
          <button
            type="button"
            className="ca sec"
            title="takes its mew back and opens the block again; undo that marks it done again"
            onClick={act(() => reopenBlock(block.id), 'reopen')}
          >
            Open again
          </button>
          {!block.external && removeControl}
        </div>
      )}
    </div>
  )
}
