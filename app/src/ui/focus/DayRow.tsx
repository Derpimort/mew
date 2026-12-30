import type { CSSProperties } from 'react'
import { isBackground } from '../../domain/week'
import { rowKeyAction, type DayRowModel } from './dayRows'
import { clearFocusLit, letGoFocusLit, setFocusLit, useFocusLinkSelected } from './focusLink'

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
  rowRef: (element: HTMLButtonElement | null) => void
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
      data-block-id={row.id}
    >
      {/* the row is pressable: one button carries the tab stop, the keys and
          the card it opens */}
      <button
        type="button"
        className="focus-row-hit"
        tabIndex={tabIndex}
        ref={rowRef}
        onFocus={() => {
          onFocus()
          setFocusLit(row.id, 'row', 'focused')
        }}
        onBlur={() => clearFocusLit(row.id, 'row', 'focused')}
        onMouseEnter={() => setFocusLit(row.id, 'row', 'pointer')}
        onMouseLeave={() => letGoFocusLit(row.id, 'row')}
        onClick={onOpen}
        onKeyDown={(event) => {
          const action = rowKeyAction(event.key, background)
          if (!action) return
          event.preventDefault()
          if (action === 'promote') onPromote()
          else onOpen()
        }}
        aria-current={current ? 'time' : undefined}
        aria-haspopup="dialog"
        aria-label={`${row.title}, ${row.range}${current ? ', now' : ''}${row.note ? `, ${row.note}` : ''}${background ? ', in the background — Enter brings it to focus' : ''}`}
      >
        <span className={`focus-row-chip chip-${row.chip.kind}`}>{row.range}</span>
        <span className="focus-row-copy">
          <span className="focus-row-title">{row.title}</span>
          {row.note && <span className="focus-row-note">{row.note}</span>}
        </span>
        {current && <span className="focus-now-pill">NOW</span>}
        {row.relation === 'next' && <span className="focus-next-pill">NEXT</span>}
      </button>
    </div>
  )
}
