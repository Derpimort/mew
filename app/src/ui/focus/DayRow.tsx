import type { CSSProperties } from 'react'
import type { DayRowModel } from './dayRows'
import { clearFocusLit, letGoFocusLit, setFocusLit, useFocusLinkSelected } from './focusLink'

export function DayRow({
  row,
  index,
  tabIndex,
  onFocus,
  rowRef,
}: {
  row: DayRowModel
  index: number
  tabIndex: number
  onFocus: () => void
  rowRef: (element: HTMLDivElement | null) => void
}) {
  const style = {
    transform: `translateY(calc(${index} * var(--row-h)))`,
    '--row-accent': row.tag === 'work' ? 'var(--ice)' : 'var(--teal)',
    '--row-soft': row.tag === 'work' ? 'var(--ice-soft)' : 'var(--teal-soft)',
  } as CSSProperties
  const current = row.relation === 'current'
  const lit = useFocusLinkSelected(row.id)
  return (
    <div
      className={`focus-row ${row.relation}${lit ? ' lit' : ''}`}
      style={style}
      role="listitem"
      tabIndex={tabIndex}
      ref={rowRef}
      onFocus={() => {
        onFocus()
        setFocusLit(row.id, 'row', 'focused')
      }}
      onBlur={() => clearFocusLit(row.id, 'row', 'focused')}
      onMouseEnter={() => setFocusLit(row.id, 'row', 'pointer')}
      onMouseLeave={() => letGoFocusLit(row.id, 'row')}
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
