import type { CSSProperties } from 'react'
import type { DayRowModel } from './dayRows'

export function DayRow({ row, index }: { row: DayRowModel; index: number }) {
  const style = {
    transform: `translateY(calc(${index} * var(--row-h)))`,
    '--row-accent': row.tag === 'work' ? 'var(--ice)' : 'var(--teal)',
    '--row-soft': row.tag === 'work' ? 'var(--ice-soft)' : 'var(--teal-soft)',
  } as CSSProperties
  const current = row.relation === 'current'
  return (
    <div
      className={`focus-row ${row.relation}`}
      style={style}
      role="listitem"
      tabIndex={0}
      aria-current={current ? 'time' : undefined}
      aria-label={`${row.title}, ${row.range}${current ? ', now' : ''}${row.note ? `, ${row.note}` : ''}`}
      data-block-id={row.id}
    >
      <span className={`focus-row-chip chip-${row.chip.kind}`}>{row.range}</span>
      <span className="focus-row-copy">
        <span className="focus-row-title">{row.title}</span>
        {row.note && <span className="focus-row-note">{row.note}</span>}
      </span>
      {current && <span className="focus-now-pill">NOW</span>}
      {row.relation === 'next' && <span className="focus-next-pill">NEXT</span>}
    </div>
  )
}
