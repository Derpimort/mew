import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { DayRow } from './DayRow'
import { windowDayRows, type DayRowModel } from './dayRows'

export function DayList({
  rows,
  density,
  label,
}: {
  rows: DayRowModel[]
  density: 'comfortable' | 'compact'
  label: string
}) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const followNow = useRef(true)
  const rowH = density === 'compact' ? 40 : 56
  const [capacity, setCapacity] = useState<number | null>(null)
  const positioned = useRef(false)
  const previousCapacity = useRef<number | null>(null)
  const anchor = windowDayRows(rows, capacity ?? 0)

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
          <DayRow key={row.id} row={row} index={index} />
        ))}
      </div>
      {rows.length === 0 && <p className="focus-day-empty">A clear day — room for what matters.</p>}
    </div>
  )
}
