import type { CSSProperties } from 'react'
import { isBackground } from '../../domain/week'
import type { DayRowModel } from './dayRows'
import { clearFocusLit, setFocusLit, useFocusLinkSelected } from './focusLink'

export function DayRow({
  row,
  index,
  tabIndex,
  onFocus,
  onOpen,
  onPromote,
  rowRef,
}: {
  row: DayRowModel
  index: number
  tabIndex: number
  onFocus: () => void
  onOpen: () => void
  onPromote: () => void
  rowRef: (element: HTMLDivElement | null) => void
}) {
  const style = {
    transform: `translateY(calc(${index} * var(--row-h)))`,
    '--row-accent': row.tag === 'work' ? 'var(--ice)' : 'var(--teal)',
    '--row-soft': row.tag === 'work' ? 'var(--ice-soft)' : 'var(--teal-soft)',
  } as CSSProperties
  const current = row.relation === 'current'
  const lit = useFocusLinkSelected(row.id)
  const background = isBackground(row.block)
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
      onMouseLeave={() => clearFocusLit(row.id, 'row', 'pointer')}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        /* the dial's grammar: Enter brings a background block to focus, Space opens */
        if (event.key === 'Enter' && background) onPromote()
        else onOpen()
      }}
      aria-current={current ? 'time' : undefined}
      aria-haspopup="dialog"
      aria-label={`${row.title}, ${row.range}${current ? ', now' : ''}${row.note ? `, ${row.note}` : ''}${background ? ', in the background — Enter brings it to focus' : ''}`}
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
