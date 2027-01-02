/* Week — seven time-true columns over the FULL day (00→24), S1 solid material.
   Today/selected is 2.3× wider with full detail and the glowing now-line;
   other days are shapes. ‹ › pages week by week; the summary line carries the
   pending-nudge teaser. */

import { Fragment, memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { aggregatesOf, livedMemory, useMew, useLive } from '../../state/store'
import type { Block } from '../../domain/types'
import {
  dayKey,
  fmtDow,
  fmtDowLong,
  fmtShortDate,
  fmtTime,
  fromDayKey,
  minOfDay,
  weekKeys,
  addDaysKey,
} from '../../domain/time'
import { duration, isAllDay } from '../../domain/week'
import { blocksByDay } from '../../domain/blocksByDay'
import {
  dayLoadAria,
  dayLoadAssessment,
  dayLoadLevel,
  dayThroughputMin,
} from '../../domain/insights'
import { findHeavyDay } from '../../domain/nudges/engine'
import { weekDoor } from '../../domain/nudges/weekDoor'
import { clockDeg, nxwY, rPolar, sector } from './dialGeometry'
import { sidePlacement, type Rect } from './hoverPreview'
import { layoutLanes } from './lanes'
import { useGridDrag } from './useGridDrag'
import { rovingFocusId } from './orbitGeometry'
import {
  applyWeekKey,
  blockAriaLabel,
  commitAnnouncement,
  dockAnnouncement,
  dockStep,
  weekFocusOrder,
  weekKeyIntent,
  type DockAct,
} from './weekKeys'
import { BlockCard } from './BlockCard'
import { neighbourOf, useLayer } from '../layers'
import { WEEK_W } from './weekWidth'
import { WeekGhosts } from '../focus/WeekGhosts'
import {
  LANE_LINE_PX,
  laneBoxPx,
  laneSpacePx,
  layoutAllDay,
  viewAllDay,
  type AllDayLaneView,
} from './allDayLane'

/** the 'with a note' chip's height, as .wk-ghost-chip draws it */
const GHOST_CHIP_H = 14

/* the week body's height: the time-true grid, less whatever the all-day lane takes */
const WEEK_H = 560

/* Hover preview card box (must match .wk-preview in components.css so
   sidePlacement positions the real footprint). */
const PREVIEW_W = 196
const PREVIEW_H = 92
/* Mini focus-clock thumbnail: a ~52px face echoing the FocusOrbit dial. Local
   SVG coords — the block's single arc rides one ring at its real clock angle. */
const MC = { size: 52, cx: 26, cy: 26, r: 19, band: 5 }

/** a day with no timed blocks */
const NO_BLOCKS: readonly Block[] = []

type Preview = { block: Block; rect: Rect }

/** The hover preview, held outside React state (PERF 13): hovering a block
    re-renders the card alone, never the grid under it. */
function previewSlot() {
  let value: Preview | null = null
  const listeners = new Set<() => void>()
  return {
    get: (): Preview | null => value,
    set(next: Preview | null) {
      if (next === value) return
      value = next
      for (const fn of listeners) fn()
    },
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
  }
}
type PreviewSlot = ReturnType<typeof previewSlot>

/* task 89: a grip is one 24 px target straddling its edge. GRIP_IN_PX of it lie
   inside the tile (.nxb-resize, above the body) and GRIP_OUT_PX beyond it
   (.nxb-grip-out, under every tile, so it reaches only free space). Neighbours
   split a shared band at its midpoint. A tile shorter than GRIP_TILE_MIN keeps
   its whole body for the carry and the click, and resizes by Alt+arrows */
const GRIP_IN_PX = 6
const GRIP_OUT_PX = 24 - GRIP_IN_PX
const GRIP_TILE_MIN = 3 * GRIP_IN_PX

/** keys that only modify the next one: they claim nothing on a block */
const CHORD_MODIFIERS = new Set(['Shift', 'Alt', 'Control', 'Meta', 'AltGraph'])

export function WeekColumns() {
  const allBlocks = useMew((s) => s.blocks)
  /* all-day entries are day labels, not time (#27): the timed grid — its
     lanes, totals and tiles — never sees one; the all-day lane draws them */
  const blocks = useMemo(() => allBlocks.filter((b) => !isAllDay(b)), [allBlocks])
  /* task 103: the history read through the owner's rules (the usual, the best) */
  const memory = useMew(livedMemory)
  const noteReferent = useMew((s) => s.noteReferent)
  const nowMs = useMew((s) => s.nowMs)
  const focusedDayKey = useMew((s) => s.focusedDayKey)
  const focusDay = useMew((s) => s.focusDay)
  const weekOffset = useMew((s) => s.weekOffset)
  const setWeekOffset = useMew((s) => s.setWeekOffset)
  const live = useLive()
  const wrapRef = useRef<HTMLDivElement>(null)

  const now = new Date(nowMs)
  const todayKey = dayKey(now)
  const nowH = minOfDay(now) / 60
  const anchor = new Date(nowMs)
  anchor.setDate(anchor.getDate() + weekOffset * 7)
  /* PERF 13: the week's days change with the anchor's day, not with each
     tick or pointer move, so everything keyed on them holds between */
  const anchorKey = dayKey(anchor)
  const keys = useMemo(() => weekKeys(fromDayKey(anchorKey)), [anchorKey])
  /* selection: explicit pick if it's in this week; else today; else Monday */
  const selectedKey =
    focusedDayKey && keys.includes(focusedDayKey)
      ? focusedDayKey
      : keys.includes(todayKey)
        ? todayKey
        : keys[0]

  /* PERF 10: the day's one fold, read again on a new day or a new history */
  const agg = useMemo(() => aggregatesOf(memory, fromDayKey(todayKey)), [memory, todayKey])
  const heavy = useMemo(
    () => findHeavyDay(blocks, todayKey, agg.realisticBestH),
    [blocks, todayKey, agg.realisticBestH]
  )

  /* the day-load density tint (#301): each day still being planned, against
     the user's demonstrated throughput — renders from local memory alone.
     Under the data floor the map stays empty: no tint, no claims from noise.
     The a11y label carries the hours the wash only hints at. */
  const dayLoads = useMemo(() => {
    const out = new Map<string, { level: 1 | 2 | 3; aria: string }>()
    const throughput = dayThroughputMin(memory, agg, todayKey)
    if (throughput == null) return out
    for (const k of keys) {
      if (k < todayKey) continue // lived days aren't being planned
      const a = dayLoadAssessment(blocks, k, throughput)
      if (!a) continue
      const level = dayLoadLevel(a.plannedMin, a.throughputMin)
      if (level) out.set(k, { level, aria: dayLoadAria(a) })
    }
    return out
  }, [blocks, memory, agg, todayKey, keys])

  /* the all-day lane (#27): the week's day labels on a strip between the date
     header and 0:00. The grid gives up exactly the height the strip takes, so a
     week with holidays keeps the page's height. "Show all" is remembered per
     week — paging away folds a crowded lane back. */
  const [laneOpenWeek, setLaneOpenWeek] = useState<string | null>(null)
  const laneOpen = laneOpenWeek === keys[0]
  const lane = useMemo(
    () => viewAllDay(layoutAllDay(allBlocks, keys), laneOpen),
    [allBlocks, keys, laneOpen]
  )
  const H = WEEK_H - laneSpacePx(lane.lines)

  /* PERF 13: each day's timed blocks and their lanes, worked out once per
     change of the blocks, the week or the grid's height, not in every render.
     A block is laid out by what its tile draws (task 89): a tile is never
     shorter than its 10 px line, or the half hour less 1 px the CSS keeps
     (.nxb-blk.thin), and leaves 1 px clear after it, so a block shorter than
     that takes that much of its day, and the block right after it sits beside
     it, never under its tile. */
  const byDay = useMemo(() => blocksByDay(blocks), [blocks])
  const drawnMin = Math.ceil(((Math.max(10, Math.min(12, H / 48 - 1)) + 1) * 24 * 60) / H - 1e-9)
  const dayLanes = useMemo(
    () =>
      new Map(
        keys.map((k) => {
          const day = byDay.get(k) ?? []
          const slots = layoutLanes(
            day,
            (b) => b.startMin,
            (b) => Math.max(b.endMin, b.startMin + drawnMin),
            (b) => b.id
          )
          return [k, { day, slots }] as const
        })
      ),
    [byDay, keys, drawnMin]
  )

  /* Clicking a block pins its interactive details in the footer dock — reserved
     space, so the pinned card never sits on top of other blocks. */
  const [card, setCard] = useState<Block | null>(null)
  const [pinnedId, setPinnedId] = useState<string | null>(null)
  /* Hover pops a read-only preview BESIDE the block (a tiny block can't show its
     name+time inline). It's pointer-events:none and floats above the grid, so it
     never steals hover from the blocks underneath. Swaps only after a short dwell
     (crossing blocks en route won't churn it); a pin freezes hover. */
  const [slot] = useState(previewSlot)
  const dwellTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hoverPreview = (b: Block, el: HTMLElement) => {
    if (pinnedId) return
    if (dwellTimer.current) clearTimeout(dwellTimer.current)
    const wrap = wrapRef.current
    if (!wrap) return
    const wr = wrap.getBoundingClientRect()
    const br = el.getBoundingClientRect()
    const rect: Rect = {
      left: br.left - wr.left,
      top: br.top - wr.top,
      width: br.width,
      height: br.height,
    }
    const next = { block: b, rect }
    const preview = slot.get()
    if (preview && preview.block.id !== b.id) {
      dwellTimer.current = setTimeout(() => slot.set(next), 150)
    } else {
      slot.set(next)
    }
  }
  /* task 92 (F): what a pointer's dwell shows, a key's focus shows too. A
     frame later, so a focus that scrolled its tile into view places the card
     where the tile ended (the scroll clears a card placed before it); only
     for focus the keyboard gave, as a click pins its card instead. Anything
     that clears the card (a pin, a drag) drops a frame still to come */
  const focusFrame = useRef(0)
  const clearPreview = () => {
    if (dwellTimer.current) clearTimeout(dwellTimer.current)
    cancelAnimationFrame(focusFrame.current)
    slot.set(null)
  }
  const previewOnFocus = (b: Block, el: HTMLElement) => {
    cancelAnimationFrame(focusFrame.current)
    focusFrame.current = requestAnimationFrame(() => {
      if (document.activeElement === el && el.matches(':focus-visible')) hoverPreview(b, el)
    })
  }
  const clearPreviewOf = (id: string) => {
    if (slot.get()?.block.id === id) clearPreview()
  }
  useEffect(
    () => () => {
      if (dwellTimer.current) clearTimeout(dwellTimer.current)
      cancelAnimationFrame(focusFrame.current)
    },
    []
  )
  /* the scrubber follows the pointer through refs (PERF 13): a move over the
     grid redraws the line and its time, never the grid */
  const scrubLine = useRef<HTMLDivElement>(null)
  const scrubTag = useRef<HTMLSpanElement>(null)
  const scrubTo = (y: number | null) => {
    const line = scrubLine.current
    const tag = scrubTag.current
    if (!line || !tag) return
    const shown = y == null ? 'none' : ''
    line.style.display = shown
    tag.style.display = shown
    if (y == null) return
    line.style.top = `${y}px`
    tag.style.top = `${y - 9}px`
    tag.textContent = fmtTime(Math.round(((y / H) * 24 * 60) / 5) * 5)
  }

  const [kbFocus, setKbFocus] = useState<string | null>(null)

  /* drag-to-reschedule (#158): grab a block, slide it across the time-true grid,
     drop it. All gesture/geometry lives in useGridDrag; the store's dragMove is
     the only mutation path. The view just wires the handlers/refs and renders the
     ghost + the 'lands with a note' glow — staying a thin skin. */
  const {
    drag,
    ghostBox,
    dragNoted,
    dragOffWindow,
    gridRef,
    beginPress,
    beginResize,
    consumeSuppressedClick,
  } = useGridDrag(
    H,
    (id) => {
      clearPreview()
      setKbFocus(id)
    },
    byDay
  )

  /* Only the source and its noted neighbours change while the ghost moves.
     Paint those two classes without rebuilding every tile in the week. */
  useEffect(() => {
    for (const el of gridRef.current?.querySelectorAll<HTMLElement>('[data-block-id]') ?? []) {
      const id = el.dataset.blockId
      el.classList.toggle('drag-src', id === drag?.id)
      el.classList.toggle('noted', id != null && dragNoted.has(id))
    }
  })

  /* keyboard-first week (#303 — the dial's #253 grammar on the grid): one
     roving tab stop for all tiles, arrows walk them in visual order, Shift/Alt
     chords nudge/resize through the SAME dragMove door the drop above uses.
     All rules are pure (weekKeys.ts); this is just the wiring. */
  const dragMove = useMew((s) => s.dragMove)
  /* what the polite live region reads after an attempt — a moved block says
     where it landed; an immovable one says why it stays (never a silent no-op).
     Task 92: a dock action says what it did too, and a line about a block
     that is gone from the week (removed from the chat, say) is not kept */
  const [announce, setAnnounce] = useState<{ id: string | null; line: string }>({
    id: null,
    line: '',
  })
  const announceGone = announce.id != null && !allBlocks.some((b) => b.id === announce.id)
  const dockActed = (before: Block, act: DockAct) => {
    const after = useMew.getState().blocks.find((b) => b.id === before.id)
    setAnnounce({ id: after ? before.id : null, line: dockAnnouncement(before, after, act) })
  }
  /* what the keyboard walks is exactly what's drawn: the lane's visible chips,
     then the timed tiles (a chip behind "+N more" is not a stop) */
  const navBlocks = useMemo(() => [...lane.visible.map((c) => c.block), ...blocks], [lane, blocks])
  const focusOrder = useMemo(() => weekFocusOrder(navBlocks, keys), [navBlocks, keys])
  const rovingId = rovingFocusId(focusOrder, kbFocus, live.current?.id ?? null)
  const blockRefs = useRef(new Map<string, HTMLDivElement>())
  const refFor = (id: string) => (el: HTMLDivElement | null) => {
    // never let a day-hop's unmount(null) erase the remounted tile
    if (el) blockRefs.current.set(id, el)
    else if (!blockRefs.current.get(id)?.isConnected) blockRefs.current.delete(id)
  }
  /* a press on a grip's outer part hands focus to its tile at once, as a press
     on the tile does (task 89) */
  const focusTileNow = (id: string) => blockRefs.current.get(id)?.focus({ preventScroll: true })
  const focusBlock = (id: string | null) => {
    if (!id) return
    setKbFocus(id)
    // next frame: a day-hopped tile remounts in its new column before rAF fires
    requestAnimationFrame(() => {
      const el = blockRefs.current.get(id)
      if (el?.isConnected) el.focus()
    })
  }
  /* task 92 (F): a day hop that stopped at the shown week's edge arms that
     block; the same hop again, a new press, takes it into the next (or
     previous) week and the view pages there. Any other key, or a blur, drops
     the arm */
  const edgeArm = useRef<string | null>(null)
  const onBlockKeyDown = (b: Block) => (e: React.KeyboardEvent) => {
    /* a chord's own modifier comes down first, as a key of its own (and
       repeats while held): it keeps the arm for the arrow it brings */
    if (CHORD_MODIFIERS.has(e.key)) return
    const armed = edgeArm.current
    edgeArm.current = null
    const intent = weekKeyIntent(e.key, { shift: e.shiftKey, alt: e.altKey })
    if (!intent) return // unclaimed (Tab, characters, Alt+←/→…) — keep bubbling
    e.preventDefault()
    e.stopPropagation()
    applyWeekKey(navBlocks, keys, b, intent, {
      dragMove, // the store's drag door — keyboard commits get no second path
      moveFocus: focusBlock,
      announce: (line) => setAnnounce({ id: b.id, line }),
      crossWeek: {
        /* a held key's repeats stop at the edge: crossing takes a new press */
        armed: (id, edge) => !e.repeat && armed === `${id} ${edge}`,
        arm: (id, edge) => {
          edgeArm.current = `${id} ${edge}`
        },
        page: (dir) => setWeekOffset(weekOffset + dir),
      },
    })
  }
  /* the dock's longer/shorter: the pointer's other way to resize through the
     same dragMove door. Consecutive taps on one block update one receipt; the
     live region speaks each result, and a hold hands its reason to the card */
  const stepDocked = (id: string) => (dir: 1 | -1) => {
    const b = allBlocks.find((x) => x.id === id)
    if (!b) return null
    const step = dockStep(b, dir, blocks)
    if (step.kind === 'hold') {
      setAnnounce({ id: b.id, line: step.line })
      return step.why
    }
    setAnnounce({
      id: b.id,
      line: commitAnnouncement(
        b,
        step,
        dragMove(b.id, b.dayKey, b.startMin, step.toDurationMin, `dock:${b.id}`)
      ),
    })
    return null
  }

  /* the dock is a layer that pins over the week (task 91): Escape closes it,
     from inside it or from the grid; focus goes back to the block it showed, or,
     when an action took that block away (Remove), to its nearest neighbour in
     the grid's own walking order, never to the page's body */
  const dockRef = useRef<HTMLDivElement>(null)
  const closeDock = () => {
    setPinnedId(null)
    setCard(null)
  }
  useLayer(!!card, {
    root: () => dockRef.current,
    close: closeDock,
    scope: () => [wrapRef.current],
    returnTo: () => {
      if (!card) return null
      const there = (id: string) => !!blockRefs.current.get(id)?.isConnected
      const to = neighbourOf(focusOrder, card.id, focusOrder.filter(there))
      return to ? (blockRefs.current.get(to) ?? null) : null
    },
  })

  /* the week's true hours: timed blocks only — an all-day label holds none */
  const plannedH = useMemo(() => {
    const total = keys.reduce(
      (sum, k) => sum + (byDay.get(k) ?? NO_BLOCKS).reduce((s, b) => s + duration(b), 0),
      0
    )
    return Math.round(total / 30) / 2
  }, [byDay, keys])

  const restKept = useMemo(() => {
    const floor = addDaysKey(todayKey, -7)
    let kept = 0
    let total = 0
    for (const e of memory) {
      if (
        (e.kind === 'rest_kept' || e.kind === 'rest_skipped') &&
        e.dayKey >= floor &&
        e.dayKey < todayKey
      ) {
        total++
        if (e.kind === 'rest_kept') kept++
      }
    }
    return total ? `${kept}/${total}` : null
  }, [memory, todayKey])

  /* the summary's door (task 317): one nudge gives its words and its target */
  const heavyDay = heavy?.dayKey ?? null
  const doorId = useMew((s) => weekDoor(s.chat, heavyDay)?.id ?? null)
  const doorDay = useMew((s) => weekDoor(s.chat, heavyDay)?.dayKey ?? null)

  const cols = '34px ' + keys.map((k) => (k === selectedKey ? '2.3fr' : '1fr')).join(' ')

  /* tile, chip and keyboard all open the same pinned card in the dock */
  const openCard = (b: Block) => {
    clearPreview()
    setKbFocus(b.id)
    setPinnedId(pinnedId === b.id ? null : b.id)
    setCard(b)
    noteReferent(b.id) // tapping a block makes it the conversational "it" (#320)
  }

  const weekLabel =
    weekOffset === 0 ? 'this week' : `week of ${fmtShortDate(keys[0]).toLowerCase()}`

  return (
    <div
      ref={wrapRef}
      className="nxs1"
      style={{ width: WEEK_W, position: 'relative' }}
      onClick={() => {
        setPinnedId(null)
        setCard(null)
      }}
    >
      <div className="week-nav">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            setWeekOffset(weekOffset - 1)
          }}
          aria-label="previous week"
        >
          ‹
        </button>
        <button
          type="button"
          className="wk-label"
          title={weekOffset === 0 ? undefined : 'back to this week'}
          onClick={(e) => {
            e.stopPropagation()
            setWeekOffset(0)
          }}
        >
          {weekLabel}
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            setWeekOffset(weekOffset + 1)
          }}
          aria-label="next week"
        >
          ›
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 10 }}>
        <span />
        {keys.map((k) => {
          const isToday = k === todayKey
          const isSel = k === selectedKey
          const load = dayLoads.get(k)
          return (
            <button
              type="button"
              key={k}
              className={'nxb-dl' + (isSel ? ' today' : '')}
              /* the tint's meaning, spoken: day + the hours (#301). Absent
                 when the column carries no tint — the visible text speaks. */
              aria-label={load ? `${fmtDow(k)} ${fmtShortDate(k)} — ${load.aria}` : undefined}
              onClick={(e) => {
                e.stopPropagation()
                focusDay(isToday ? null : k)
              }}
            >
              <div className="d">{fmtDow(k)}</div>
              <div className="n">
                {fmtShortDate(k).toLowerCase()}
                {heavy?.dayKey === k && <span className="heavy"> · {heavy.plannedH}h</span>}
              </div>
            </button>
          )
        })}
      </div>

      {lane.lines > 0 && (
        <AllDayLane
          cols={cols}
          weekDayKeys={keys}
          todayKey={todayKey}
          lane={lane}
          open={laneOpen}
          rovingId={rovingId}
          chipRef={refFor}
          onOpen={openCard}
          onFocusChip={setKbFocus}
          onChipKey={(b, e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              e.stopPropagation()
              openCard(b)
              return
            }
            onBlockKeyDown(b)(e)
          }}
          onToggle={(open) => setLaneOpenWeek(open ? keys[0] : null)}
        />
      )}

      <div
        ref={gridRef}
        className={
          drag ? 'wk-grid dragging' + (drag.mode === 'resize' ? ' resizing' : '') : 'wk-grid'
        }
        /* role=application, like the dial (#253): a 2-D widget with its own
           arrow-key model, so AT hands keystrokes to the grid instead of the
           virtual cursor. The hint teaches the grammar once, on entry. */
        role="application"
        aria-label="week grid: the week's blocks, by day and hour"
        aria-describedby="wk-hint"
        style={{ display: 'grid', gridTemplateColumns: cols, gap: 10, position: 'relative' }}
        onMouseMove={(e) => {
          if (drag) return // a live drag owns the pointer; the scrubber steps aside
          const r = e.currentTarget.getBoundingClientRect()
          const y = e.clientY - r.top
          scrubTo(y >= 0 && y <= H ? y : null)
        }}
        onMouseLeave={() => {
          scrubTo(null)
          clearPreview()
        }}
      >
        <div style={{ position: 'relative' }}>
          {[0, 3, 6, 9, 12, 15, 18, 21].map((h) => (
            <span
              key={h}
              className="nxb-hl"
              style={{ position: 'absolute', top: nxwY(h, H) - 5, right: 2 }}
            >
              {h}:00
            </span>
          ))}
        </div>
        <WeekDays
          keys={keys}
          todayKey={todayKey}
          selectedKey={selectedKey}
          dayLanes={dayLanes}
          dayLoads={dayLoads}
          H={H}
          nowH={nowH}
          liveId={live.current?.id ?? null}
          rovingId={rovingId}
          navBlocks={navBlocks}
          weekOffset={weekOffset}
          pinnedId={pinnedId}
          actions={{
            gridRef,
            focusDay,
            consumeSuppressedClick,
            beginPress,
            beginResize,
            openCard,
            onBlockKeyDown,
            refFor,
            focusTileNow,
            previewOnFocus,
            clearPreviewOf,
            hoverPreview,
            setKbFocus,
            edgeArm,
          }}
        />
        {/* drawn by scrubTo, hidden until the pointer is over the grid */}
        <div ref={scrubLine} className="scrub-line" style={{ display: 'none' }} />
        <span ref={scrubTag} className="scrub-tag" style={{ display: 'none' }} />
        {/* drag ghost — a 50%-opacity dashed echo of the block at its candidate
            drop, spanning the full target column so a multi-lane landing reads
            honestly. A drop beside held time takes the calm amber 'lands with a
            note' tint (PLANNER 1b: it lands, and the reply names the overlap); a
            protected block carries a 'held' cue so its fixed nature stays visible
            (#158). */}
        {drag &&
          ghostBox &&
          (() => {
            const b = byDay.get(drag.fromDayKey)?.find((x) => x.id === drag.id)
            if (!b) return null
            /* it lands with a note beside held time, or for a meal outside
               its window (the drop's reply names either) */
            const noted = dragNoted.size > 0 || dragOffWindow
            const beside = (byDay.get(drag.toDayKey) ?? [])
              .filter((x) => dragNoted.has(x.id))
              .map((x) => x.title.split('—')[0].trim())
            const top = nxwY(drag.toStartMin / 60, H) + 1.5
            const height = Math.max(
              10,
              nxwY(Math.min((drag.toStartMin + drag.durationMin) / 60, 24), H) -
                nxwY(drag.toStartMin / 60, H) -
                4
            )
            /* the chip rides the ghost's top edge; at the top of the day it
               rides the bottom edge instead */
            const chipTop = top >= GHOST_CHIP_H ? top - GHOST_CHIP_H + 3 : top + height - 3
            return (
              <>
                <div
                  className={
                    'wk-ghost ' + b.tag + (noted ? ' noted' : '') + (b.external ? ' external' : '')
                  }
                  style={{ top, height, left: ghostBox.left, width: ghostBox.width }}
                  role="status"
                  aria-label={`${drag.mode === 'resize' ? 'Resizing' : 'Moving'} ${b.title} to ${fmtTime(drag.toStartMin)}–${fmtTime(drag.toStartMin + drag.durationMin)}${noted ? `, lands with a note${beside.length ? ` beside ${beside.join(' and ')}` : ''}` : ''}${b.external ? ', becomes your own copy' : ''}`}
                >
                  <div className="wk-ghost-t">{b.title}</div>
                  <div className="wk-ghost-m">
                    {fmtTime(drag.toStartMin)}–{fmtTime(drag.toStartMin + drag.durationMin)}
                    {b.external ? ' · becomes your own copy' : b.protected ? ' · held' : ''}
                  </div>
                </div>
                {noted && (
                  <span
                    className="wk-ghost-chip"
                    aria-hidden="true"
                    style={{ top: chipTop, left: ghostBox.left + 6 }}
                  >
                    with a note
                  </span>
                )}
              </>
            )
          })()}
      </div>

      {/* the keyboard grammar, spoken once on grid entry (aria-describedby) */}
      <span id="wk-hint" className="sr-only">
        arrows move between blocks. shift with an arrow nudges a block 15 minutes, or a day left and
        right; at the week's edge, the same keys again take it to the next or last week. alt with up
        or down resizes its end, and shift with alt and up or down moves its start. enter opens its
        card.
      </span>
      {/* what a keyboard attempt did — where a block landed, or why it stays
          (a calendar block announces itself; nothing is ever a silent no-op) */}
      <span className="sr-only" role="status" aria-live="polite" data-wk-live>
        {announceGone ? '' : announce.line}
      </span>

      {/* hover preview — read-only, beside the block, never over it. pointer-events
          none keeps every block underneath hoverable (preserves the dock's old
          invariant for a now-safe floating card). */}
      <WeekHoverCard slot={slot} H={H} todayKey={todayKey} liveId={live.current?.id ?? null} />

      {/* the dock: pinned details live HERE on click, never floating over the grid */}
      <div className="wk-dock" ref={dockRef}>
        {card ? (
          <BlockCard
            variant="dock"
            /* task 88: the dock shows the block as it is now, so a Done
               tapped here turns the card to the done block's own actions */
            block={allBlocks.find((b) => b.id === card.id) ?? card}
            isNow={live.current?.id === card.id}
            pinned={pinnedId === card.id}
            onStep={stepDocked(card.id)}
            onClose={closeDock}
            onActed={dockActed}
          />
        ) : (
          <span className="wk-dock-hint">choose a block — its details and actions land here</span>
        )}
      </div>

      <div className="week-summary">
        {plannedH}h planned
        {restKept && (
          <>
            {' '}
            · rest kept <span className="life">{restKept}</span>
          </>
        )}
        {doorId ? (
          <>
            {' '}
            ·{' '}
            {doorDay
              ? `${fmtDow(doorDay).toLowerCase()} wants a kinder shape`
              : 'something is waiting'}{' '}
            —{' '}
            <button
              type="button"
              className="att"
              onClick={(e) => {
                e.stopPropagation()
                useMew.setState({ scrollToMsgId: doorId })
              }}
            >
              nudge in chat
            </button>
          </>
        ) : (
          <> · the shape looks kind</>
        )}
      </div>
    </div>
  )
}

type WeekDayActions = {
  gridRef: React.RefObject<HTMLDivElement | null>
  focusDay: (key: string | null) => void
  consumeSuppressedClick: () => boolean
  beginPress: (b: Block, e: React.MouseEvent) => void
  beginResize: (b: Block, edge: 'top' | 'bottom', e: React.MouseEvent) => void
  openCard: (b: Block) => void
  onBlockKeyDown: (b: Block) => (e: React.KeyboardEvent) => void
  refFor: (id: string) => (el: HTMLDivElement | null) => void
  focusTileNow: (id: string) => void
  previewOnFocus: (b: Block, el: HTMLElement) => void
  clearPreviewOf: (id: string) => void
  hoverPreview: (b: Block, el: HTMLElement) => void
  setKbFocus: (id: string) => void
  edgeArm: { current: string | null }
}

type WeekDaysProps = {
  keys: string[]
  todayKey: string
  selectedKey: string
  dayLanes: Map<string, { day: Block[]; slots: ReturnType<typeof layoutLanes> }>
  dayLoads: Map<string, { level: 1 | 2 | 3; aria: string }>
  H: number
  nowH: number
  liveId: string | null
  rovingId: string | null
  navBlocks: Block[]
  weekOffset: number
  pinnedId: string | null
  actions: WeekDayActions
}

/* Drag state deliberately stays outside this subtree. Its two tile classes are
   painted by the parent, so a moving ghost reconciles no unchanged day columns. */
const WeekDays = memo(
  function WeekDays({
    keys,
    todayKey,
    selectedKey,
    dayLanes,
    dayLoads,
    H,
    nowH,
    liveId,
    rovingId,
    actions,
  }: WeekDaysProps) {
    const {
      gridRef,
      focusDay,
      consumeSuppressedClick,
      beginPress,
      beginResize,
      openCard,
      onBlockKeyDown,
      refFor,
      focusTileNow,
      previewOnFocus,
      clearPreviewOf,
      hoverPreview,
      setKbFocus,
      edgeArm,
    } = actions
    return keys.map((k) => {
      const isToday = k === todayKey
      const isSel = k === selectedKey
      const isPast = k < todayKey
      const { day, slots } = dayLanes.get(k)!
      const loadLevel = dayLoads.get(k)?.level
      return (
        <div
          key={k}
          data-daykey={k}
          className={
            'nxb-col' +
            (isSel ? ' today' : '') +
            (isPast ? ' past' : '') +
            (loadLevel ? ` wk-load${loadLevel}` : '')
          }
          style={{ height: H }}
          onClick={(e) => {
            /* the click that trails a drag dropped here is the drag's: it picks no
               day and closes no card */
            if (consumeSuppressedClick()) {
              e.stopPropagation()
              return
            }
            if (!isSel) {
              e.stopPropagation()
              focusDay(isToday ? null : k)
            }
          }}
        >
          {/* every outer grip precedes every tile: tree order, not a column
              stacking context, keeps the tiles and the drag ghost above them */}
          {day.map((b) => {
            const done = b.status === 'done'
            const blkH = Math.max(10, nxwY(b.endMin / 60, H) - nxwY(b.startMin / 60, H) - 4)
            if (b.external || done || blkH < GRIP_TILE_MIN) return null
            const { lane, lanes } = slots.get(b.id) ?? { lane: 0, lanes: 1 }
            const tileTop = nxwY(b.startMin / 60, H) + 1.5
            const previousEnd = day.reduce(
              (end, o) => (o.id !== b.id && o.endMin <= b.startMin ? Math.max(end, o.endMin) : end),
              -Infinity
            )
            const nextStart = day.reduce(
              (start, o) =>
                o.id !== b.id && o.startMin >= b.endMin ? Math.min(start, o.startMin) : start,
              Infinity
            )
            const topShare =
              previousEnd === -Infinity
                ? GRIP_OUT_PX
                : Math.max(0, (nxwY(b.startMin / 60, H) - nxwY(previousEnd / 60, H) + 4) / 2)
            const bottomShare =
              nextStart === Infinity
                ? GRIP_OUT_PX
                : Math.max(0, (nxwY(nextStart / 60, H) - nxwY(b.endMin / 60, H) + 4) / 2)
            const outTop = Math.max(0, Math.min(GRIP_OUT_PX, tileTop, topShare))
            const outBottom = Math.max(0, Math.min(GRIP_OUT_PX, H - tileTop - blkH, bottomShare))
            const gripBox = {
              left: `calc(${(lane / lanes) * 100}% + 4px)`,
              width: `calc(${100 / lanes}% - ${lanes > 1 ? 6 : 8}px)`,
            }
            const gripClick = (e: React.MouseEvent) => {
              e.stopPropagation()
              if (consumeSuppressedClick()) return
              openCard(b)
            }
            /* each band reaches 1 px into its own tile: the matching inner grip
               already owns that pixel, so a subpixel seam cannot change the target */
            return (
              <Fragment key={`${b.id}:grips`}>
                <div
                  className="nxb-grip-out top"
                  data-grip={`${b.id}:top`}
                  aria-hidden="true"
                  style={{ ...gripBox, top: tileTop - outTop, height: outTop + 1 }}
                  onMouseDown={(e) => {
                    if (e.button !== 0) return
                    focusTileNow(b.id)
                    beginResize(b, 'top', e)
                  }}
                  onClick={gripClick}
                />
                <div
                  className="nxb-grip-out bottom"
                  data-grip={`${b.id}:bottom`}
                  aria-hidden="true"
                  style={{ ...gripBox, top: tileTop + blkH - 1, height: outBottom + 1 }}
                  onMouseDown={(e) => {
                    if (e.button !== 0) return
                    focusTileNow(b.id)
                    beginResize(b, 'bottom', e)
                  }}
                  onClick={gripClick}
                />
              </Fragment>
            )
          })}
          {day.map((b) => {
            const sH = b.startMin / 60
            const eH = Math.min(b.endMin / 60, 24)
            const isNow = isToday && liveId === b.id
            const done = b.status === 'done'
            const { lane, lanes } = slots.get(b.id) ?? { lane: 0, lanes: 1 }
            // px height drives what fits, like Google: every block shows its title
            // (clipped to its box), centred; the time gets its own line once two lines
            // fit, else rides inline ahead of the title when a wide single line has room.
            const blkH = Math.max(10, nxwY(eH, H) - nxwY(sH, H) - 4)
            const twoLine = blkH >= 24
            const tiny = blkH < 15
            const inlineTime = !twoLine && !tiny && lanes === 1
            /* edge handles ride owned, open blocks with room to grab (a
               sliver would swallow its own body); external blocks aren't
               ours to resize, and a resize past the keyboard floor is the
               Alt+arrow alternative. */
            const resizable = !b.external && !done && blkH >= GRIP_TILE_MIN
            const openBlock = () => openCard(b)
            const tileTop = nxwY(sH, H) + 1.5
            return (
              <Fragment key={b.id}>
                <div
                  className={
                    'nxb-blk ' +
                    b.tag +
                    (isNow ? ' now' : '') +
                    (done ? ' done' : '') +
                    (b.optional ? ' optional' : '') +
                    (twoLine ? '' : ' thin')
                  }
                  data-block-id={b.id}
                  style={{
                    top: tileTop,
                    height: blkH,
                    left: `calc(${(lane / lanes) * 100}% + 4px)`,
                    width: `calc(${100 / lanes}% - ${lanes > 1 ? 6 : 8}px)`,
                    right: 'auto',
                  }}
                  /* a keyboard-reachable block (#303): ONE roving tab stop for
                   the whole grid — Tab lands on the live block (else the
                   first in visual order), arrows walk the rest, Shift/Alt
                   chords nudge/resize through the drag door. Enter/Space
                   opens its detail card — the same thing a click does.
                   aria-label speaks title, time, and nature (calendar/held)
                   so a screen reader knows a fixed block before trying it. */
                  role="button"
                  tabIndex={rovingId === b.id ? 0 : -1}
                  aria-label={blockAriaLabel(b)}
                  ref={refFor(b.id)}
                  onFocus={(e) => {
                    if (e.currentTarget.matches(':focus-visible')) setKbFocus(b.id)
                    previewOnFocus(b, e.currentTarget)
                  }}
                  onBlur={() => {
                    edgeArm.current = null
                    clearPreviewOf(b.id)
                  }}
                  onMouseDown={(e) => {
                    if (e.button !== 0) return // left button only
                    beginPress(b, e)
                  }}
                  onMouseEnter={(e) => {
                    if (!gridRef.current?.classList.contains('dragging'))
                      hoverPreview(b, e.currentTarget)
                  }}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (consumeSuppressedClick()) return // this click trailed a drag — swallow it
                    openBlock()
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      e.stopPropagation()
                      openBlock()
                      return
                    }
                    onBlockKeyDown(b)(e)
                  }}
                >
                  {/* resize grips (#347): drag an edge to change duration. The
                    top edge moves the start, the bottom the end; both commit
                    through the SAME dragMove door the move gesture and the
                    keyboard Alt+arrows use. Pointer-only + aria-hidden — the
                    keyboard alternative owns a11y, so these add no tab stop
                    and no text for the overlap gate to see. Each grip is one
                    target straddling its edge (task 89): this inner part, and
                    an outer part rendered before every tile. A click on either
                    without a drag opens the block, as a click on it does. */}
                  {resizable && (
                    <>
                      <div
                        className="nxb-resize top"
                        data-grip={`${b.id}:top`}
                        aria-hidden="true"
                        onMouseDown={(e) => beginResize(b, 'top', e)}
                      />
                      <div
                        className="nxb-resize bottom"
                        data-grip={`${b.id}:bottom`}
                        aria-hidden="true"
                        onMouseDown={(e) => beginResize(b, 'bottom', e)}
                      />
                    </>
                  )}
                  <div
                    className={
                      't' +
                      (isSel ? '' : ' small') +
                      (tiny ? ' tiny' : '') +
                      (inlineTime ? ' timed' : '')
                    }
                  >
                    {inlineTime ? (
                      /* the title first in the line's order, so when the start time
                       and the title do not both fit, the time is the one that goes
                       (.t.timed, task 89) */
                      <>
                        <span className="tt">
                          {done ? '✓ ' : ''}
                          {b.title}
                        </span>
                        <span className="ti">{fmtTime(b.startMin)}</span>
                      </>
                    ) : (
                      <>
                        {done ? '✓ ' : ''}
                        {b.title}
                      </>
                    )}
                  </div>
                  {twoLine && (
                    <div className="m">
                      {fmtTime(b.startMin)}–{fmtTime(b.endMin)}
                      {b.protected ? ' · held' : ''}
                      {isNow ? ' · now' : ''}
                    </div>
                  )}
                </div>
              </Fragment>
            )
          })}
          {/* VIEW 5: the day a pointed-at option would make, on this day */}
          <WeekGhosts dayKey={k} H={H} />
          {isToday && <div className="nxb-now" style={{ top: nxwY(nowH, H) }} />}
        </div>
      )
    })
  },
  (a, b) =>
    /* Handlers are omitted: every value their closures read is compared here. */
    a.keys === b.keys &&
    a.todayKey === b.todayKey &&
    a.selectedKey === b.selectedKey &&
    a.dayLanes === b.dayLanes &&
    a.dayLoads === b.dayLoads &&
    a.H === b.H &&
    a.nowH === b.nowH &&
    a.liveId === b.liveId &&
    a.rovingId === b.rovingId &&
    a.navBlocks === b.navBlocks &&
    a.weekOffset === b.weekOffset &&
    a.pinnedId === b.pinnedId
)

/** The hover preview card (read-only, beside the block, never over it). It
    reads the preview from its slot, so a hover re-renders this card alone
    (PERF 13). pointer-events none keeps every block underneath hoverable. */
function WeekHoverCard({
  slot,
  H,
  todayKey,
  liveId,
}: {
  slot: PreviewSlot
  /** the grid's height, for where the card fits */
  H: number
  todayKey: string
  /** the block live now, if any */
  liveId: string | null
}) {
  const preview = useSyncExternalStore(slot.subscribe, slot.get, slot.get)
  /* a scroll moves the blocks but not the captured rect — clear so the preview
     never strands away from its block. (A pin already clears at the click site,
     and hover early-returns while pinned, so no preview survives a pin.) */
  useEffect(() => {
    if (!preview) return
    const onScroll = () => slot.set(null)
    window.addEventListener('scroll', onScroll, { passive: true, capture: true })
    return () =>
      window.removeEventListener('scroll', onScroll, { capture: true } as EventListenerOptions)
  }, [preview, slot])
  if (!preview) return null
  const b = preview.block
  const place = sidePlacement(
    preview.rect,
    { width: PREVIEW_W, height: PREVIEW_H },
    { width: WEEK_W, height: H }
  )
  const life = b.tag !== 'work'
  const stroke = life ? 'var(--teal)' : 'var(--ice)'
  const isNow = todayKey === b.dayKey && liveId === b.id
  // single-block arc at its real clock angle (clockDeg); a thin annular
  // wedge (sector) between two mini-rings — no new geometry.
  const d0 = clockDeg(b.startMin / 60)
  const d1 = clockDeg(Math.min(b.endMin, 24 * 60) / 60)
  const arc = sector(MC.cx, MC.cy, MC.r - MC.band, MC.r, d0, d1 <= d0 ? d0 + 2 : d1)
  const [tx, ty] = rPolar(MC.cx, MC.cy, MC.r + 1, 0) // 12-o'clock tick
  const state = b.protected
    ? ' · held'
    : isNow
      ? ' · now'
      : b.due != null
        ? ` · due ${fmtTime(b.due)}`
        : b.optional
          ? ' · optional'
          : ''
  return (
    <div
      className={'wk-preview' + (life ? ' life' : '')}
      style={{ left: place.x, top: place.y, width: PREVIEW_W }}
    >
      <svg
        className="wk-preview-clock"
        width={MC.size}
        height={MC.size}
        viewBox={`0 0 ${MC.size} ${MC.size}`}
      >
        <circle cx={MC.cx} cy={MC.cy} r={MC.r} fill="none" stroke="var(--line)" strokeWidth="1.2" />
        <circle
          cx={MC.cx}
          cy={MC.cy}
          r={MC.r - MC.band}
          fill="none"
          stroke="var(--line2)"
          strokeWidth="1"
        />
        <line x1={tx} y1={ty} x2={tx} y2={ty - 3} stroke="var(--faint)" strokeWidth="1.4" />
        <path d={arc} fill={stroke} opacity={0.9} />
      </svg>
      <div className="wk-preview-body">
        <div className="wk-preview-t">
          {b.status === 'done' ? '✓ ' : ''}
          {b.title}
        </div>
        <div className="wk-preview-m">
          {fmtTime(b.startMin)}–{fmtTime(b.endMin)}
          {state}
        </div>
      </div>
    </div>
  )
}

/** The all-day lane (#27): the week's day labels on a strip between the date
    header and 0:00 — one chip per entry, spanning the days it covers, packed
    into rows, and folded to "+N more" per column when crowded. Props in,
    markup out: WeekColumns owns the state, the chips join its single roving
    tab stop and open the same pinned card in the dock. */
export function AllDayLane({
  cols,
  weekDayKeys,
  todayKey,
  lane,
  open,
  rovingId,
  chipRef,
  onOpen,
  onFocusChip,
  onChipKey,
  onToggle,
}: {
  /** the week grid's column template, so every chip lines up with its days */
  cols: string
  weekDayKeys: readonly string[]
  todayKey: string
  lane: AllDayLaneView
  /** "show all" is on for this week */
  open: boolean
  /** the grid's single tab stop — a chip holds it when it's the focus */
  rovingId: string | null
  chipRef?: (id: string) => (el: HTMLDivElement | null) => void
  onOpen?: (b: Block) => void
  onFocusChip?: (id: string) => void
  onChipKey?: (b: Block, e: React.KeyboardEvent) => void
  onToggle?: (open: boolean) => void
}) {
  return (
    <div
      className="wk-allday"
      /* the grid's sibling application (#303 grammar): arrows walk chips and
         tiles as one reading order; the same hint teaches it */
      role="application"
      aria-label="all-day: the week's day labels — holidays, time off, birthdays"
      aria-describedby="wk-hint"
      style={{
        gridTemplateColumns: cols,
        gridTemplateRows: `repeat(${lane.lines}, ${LANE_LINE_PX}px)`,
        height: laneBoxPx(lane.lines),
      }}
    >
      {lane.visible.map((c) => {
        const b = c.block
        const past = weekDayKeys[c.col + c.span - 1] < todayKey
        return (
          <div
            key={b.id}
            ref={chipRef?.(b.id)}
            className={
              'wk-allday-chip' +
              (past ? ' past' : '') +
              (b.status === 'done' ? ' done' : '') +
              (c.clippedStart ? ' cont-l' : '') +
              (c.clippedEnd ? ' cont-r' : '')
            }
            /* +2: the hour gutter is column 1 — one chip across its whole span */
            style={{ gridColumn: `${c.col + 2} / span ${c.span}`, gridRow: c.row + 1 }}
            role="button"
            tabIndex={rovingId === b.id ? 0 : -1}
            aria-label={blockAriaLabel(b)}
            title={b.title}
            onFocus={() => onFocusChip?.(b.id)}
            onClick={(e) => {
              e.stopPropagation()
              onOpen?.(b)
            }}
            onKeyDown={(e) => onChipKey?.(b, e)}
          >
            <span className="t">{b.title}</span>
          </div>
        )
      })}
      {lane.more.map((m) => (
        <button
          type="button"
          key={`more-${m.col}`}
          className="wk-allday-more"
          style={{ gridColumn: m.col + 2, gridRow: lane.lines }}
          aria-expanded={false}
          aria-label={`${m.count} more all-day on ${fmtDowLong(weekDayKeys[m.col]).toLowerCase()} — show them all`}
          onClick={(e) => {
            e.stopPropagation()
            onToggle?.(true)
          }}
        >
          +{m.count} more
        </button>
      ))}
      {open && lane.collapsible && (
        <button
          type="button"
          className="wk-allday-less"
          style={{ gridColumn: 1, gridRow: lane.lines }}
          aria-expanded={true}
          aria-label="show fewer all-day labels"
          onClick={(e) => {
            e.stopPropagation()
            onToggle?.(false)
          }}
        >
          less
        </button>
      )}
    </div>
  )
}
