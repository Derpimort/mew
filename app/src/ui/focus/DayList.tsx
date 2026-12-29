import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { DayRow } from './DayRow'
import { nearestRowScroll, windowDayRows, type DayRowModel } from './dayRows'
import { subscribeFocusLink } from './focusLink'

export function DayList({
  rows,
  density,
  label,
  emptyText,
}: {
  rows: DayRowModel[]
  density: 'comfortable' | 'compact'
  label: string
  emptyText: string
}) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const followNow = useRef(true)
  const rowH = density === 'compact' ? 40 : 56
  const [capacity, setCapacity] = useState<number | null>(null)
  const positioned = useRef(false)
  const previousCapacity = useRef<number | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const rowRefs = useRef(new Map<string, HTMLDivElement | null>())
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

  useEffect(
    () =>
      subscribeFocusLink(({ lit }) => {
        const scroller = scrollerRef.current
        if (!scroller) return
        if (!lit) {
          if (followNow.current && anchor.anchorIndex >= 0)
            scroller.scrollTo({ top: anchor.startIndex * rowH, behavior: 'auto' })
          return
        }
        if (lit.source !== 'dial') return
        const index = rows.findIndex((row) => row.id === lit.id)
        if (index < 0) return
        const top = nearestRowScroll(scroller.scrollTop, index * rowH, rowH, scroller.clientHeight)
        if (top !== scroller.scrollTop) scroller.scrollTo({ top, behavior: 'auto' })
      }),
    [anchor.anchorIndex, anchor.startIndex, rowH, rows]
  )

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
    if (!scroller || !followNow.current || capacity === null || anchor.anchorIndex < 0) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const instant = !positioned.current || previousCapacity.current !== capacity
    scroller.scrollTo({
      top: anchor.startIndex * rowH,
      behavior: instant || reduced ? 'auto' : 'smooth',
    })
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
      onWheel={() => {
        followNow.current = false
      }}
      onTouchMove={() => {
        followNow.current = false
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
