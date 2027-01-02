import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { DayRow } from './DayRow'
import { nearestRowScroll, windowDayRows, type DayRowModel } from './dayRows'
import { getFocusLinkSnapshot, subscribeFocusLink } from './focusLink'
import {
  FOLLOWING_NOW,
  isOwnScroll,
  onDialLit,
  onDialReleased,
  OWNER_PLACED,
  type ListFollow,
  type PendingScroll,
} from './listFollow'

export function DayList({
  rows,
  density,
  label,
  emptyText,
  onOpen,
  onPromote,
}: {
  rows: DayRowModel[]
  density: 'comfortable' | 'compact'
  label: string
  emptyText: string
  onOpen: (id: string) => void
  /** Enter on a block running in the background brings it to focus, as on the dial */
  onPromote: (id: string) => void
}) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const follow = useRef<ListFollow>(FOLLOWING_NOW)
  const pending = useRef<PendingScroll | null>(null)
  const rowH = density === 'compact' ? 40 : 56
  const [capacity, setCapacity] = useState<number | null>(null)
  const positioned = useRef(false)
  const previousCapacity = useRef<number | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const rowRefs = useRef(new Map<string, HTMLButtonElement | null>())
  const anchor = windowDayRows(rows, capacity ?? 0)
  const fullAnchor = windowDayRows(rows, rows.length)
  const anchorId = fullAnchor.rows[fullAnchor.anchorIndex]?.id ?? null

  const resolvedActiveId = rows.some((row) => row.id === activeId) ? activeId : anchorId

  const focusRow = (id: string) => {
    setActiveId(id)
    requestAnimationFrame(() => rowRefs.current.get(id)?.focus())
  }
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const current = rows.findIndex((row) => row.id === resolvedActiveId)
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? rows.length - 1
          : (current + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length
    if (rows[next]) focusRow(rows[next].id)
  }

  /* every scroll the list makes itself goes through here, so the scroll event
     it causes is told apart from the owner's */
  const scrollList = (top: number, behavior: ScrollBehavior) => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const target = Math.max(0, Math.min(top, scroller.scrollHeight - scroller.clientHeight))
    if (Math.abs(target - scroller.scrollTop) < 1) return
    pending.current = {
      top: target,
      until: performance.now() + (behavior === 'smooth' ? 900 : 150),
    }
    scroller.scrollTo({ top: target, behavior })
  }
  const onScroll = () => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const asked = pending.current
    if (isOwnScroll(asked, scroller.scrollTop, performance.now())) {
      if (asked && Math.abs(scroller.scrollTop - asked.top) < 1) pending.current = null // arrived
      return
    }
    pending.current = null
    follow.current = OWNER_PLACED
  }

  useEffect(() => {
    /* the hand-back waits a frame: the task that lets go stays small (task 36,
       A5), and a dial item lit before that frame keeps the list where it is */
    let handBack: number | undefined
    const unsubscribe = subscribeFocusLink(({ lit }) => {
      const scroller = scrollerRef.current
      if (!scroller) return
      if (lit?.source === 'dial') {
        window.cancelAnimationFrame(handBack ?? 0)
        handBack = undefined
        const index = rows.findIndex((row) => row.id === lit.id)
        if (index < 0) return
        const want = nearestRowScroll(scroller.scrollTop, index * rowH, rowH, scroller.clientHeight)
        const next = onDialLit(follow.current, scroller.scrollTop, want)
        follow.current = next.state
        if (next.scrollTo !== null) scrollList(next.scrollTo, 'auto')
        return
      }
      if (follow.current.returnTo === null && !(lit === null && follow.current.followNow)) return
      window.cancelAnimationFrame(handBack ?? 0)
      handBack = window.requestAnimationFrame(() => {
        handBack = undefined
        const now = scrollerRef.current
        if (!now) return
        const next = onDialReleased(
          follow.current,
          now.scrollTop,
          anchor.anchorIndex >= 0 ? anchor.startIndex * rowH : null,
          getFocusLinkSnapshot().lit === null
        )
        follow.current = next.state
        if (next.scrollTo !== null) scrollList(next.scrollTo, 'auto')
      })
    })
    return () => {
      window.cancelAnimationFrame(handBack ?? 0)
      unsubscribe()
    }
  }, [anchor.anchorIndex, anchor.startIndex, rowH, rows])

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return
    const observer = new ResizeObserver(([entry]) => {
      setCapacity(Math.max(1, Math.floor(entry.contentRect.height / rowH)))
    })
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [rowH])

  useEffect(() => {
    const scroller = scrollerRef.current
    /* follow now only while the owner hasn't moved the list and no dial item
       holds it; a dial release returns it to the new now anyway */
    const { followNow, returnTo } = follow.current
    if (!scroller || !followNow || returnTo !== null) return
    if (capacity === null || anchor.anchorIndex < 0) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const instant = !positioned.current || previousCapacity.current !== capacity
    scrollList(anchor.startIndex * rowH, instant || reduced ? 'auto' : 'smooth')
    positioned.current = true
    previousCapacity.current = capacity
  }, [anchor.anchorIndex, anchor.startIndex, capacity, rowH])

  return (
    <div
      ref={scrollerRef}
      className="focus-day-list"
      data-faded={capacity !== null && rows.length > capacity ? 'true' : 'false'}
      role="list"
      aria-label={label}
      onKeyDown={onKeyDown}
      onScroll={onScroll}
      onWheel={() => {
        follow.current = OWNER_PLACED
      }}
      onTouchMove={() => {
        follow.current = OWNER_PLACED
      }}
    >
      <div
        className="focus-day-track"
        style={{ height: rows.length * rowH, '--row-h': `${rowH}px` } as CSSProperties}
      >
        {rows.map((row, index) => (
          <DayRow
            key={row.id}
            row={row}
            index={index}
            tabIndex={row.id === resolvedActiveId ? 0 : -1}
            onFocus={() => setActiveId(row.id)}
            onOpen={() => onOpen(row.id)}
            onPromote={() => onPromote(row.id)}
            rowRef={(element) => {
              rowRefs.current.set(row.id, element)
            }}
          />
        ))}
      </div>
      {rows.length === 0 && <p className="focus-day-empty">{emptyText}</p>}
    </div>
  )
}
