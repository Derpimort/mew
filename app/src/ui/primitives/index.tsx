import { useContext } from 'react'
import { SwitchLabelContext } from './switchLabel'

export { Button, type ButtonProps } from './Button'

/** Task 87: the mark on anything of the sample week: a sample block's card,
    every line said about the sample, and every surface that reads its
    history while it is here. A tinted rounded chip that says so. */
export function SampleMark({ label = 'sample' }: { label?: string }) {
  return <span className="sample-mark">{label}</span>
}

export function Tgl({
  on,
  lock,
  cap,
  onToggle,
  title,
}: {
  on?: boolean
  lock?: boolean
  cap?: string
  onToggle?: () => void
  title?: string
}) {
  const labelledBy = useContext(SwitchLabelContext)
  return (
    <div className="rc" style={{ display: 'flex', alignItems: 'center' }}>
      {lock && cap && <span className="lockcap">{cap}</span>}
      {/* a real keyboard switch: tabbable and flipped by Space/Enter (WCAG §2.1.1).
          A locked principle is inert — there is nothing to change (ARCHITECTURE D7,
          acceptance #9) — so it's not in the tab order and takes no key handler. */}
      <div
        className={'tg' + (on ? ' on' : '') + (lock ? ' lock' : '')}
        onClick={lock ? undefined : onToggle}
        role={lock ? undefined : 'switch'}
        aria-labelledby={lock ? undefined : labelledBy}
        aria-checked={lock ? true : !!on}
        tabIndex={lock ? undefined : 0}
        onKeyDown={
          lock
            ? undefined
            : (e) => {
                if (e.key === ' ' || e.key === 'Enter') {
                  e.preventDefault()
                  onToggle?.()
                }
              }
        }
        title={
          title ??
          (lock ? 'This one does not toggle. It is a principle, not a preference.' : undefined)
        }
      >
        <span className="kn">
          {lock && (
            <svg className="knlock" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M8 10V7a4 4 0 0 1 8 0v3"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
              <rect x="5.5" y="10" width="13" height="9.5" rx="2.2" fill="currentColor" />
            </svg>
          )}
        </span>
      </div>
    </div>
  )
}

/* A choice of one among a few: the app's one segmented control. As buttons it is a
   named group of toggle buttons: the group takes the Settings row's title as its name
   (or `label` where no row gives one), and the chosen button says it is pressed, so a
   screen reader hears "Model access, group; My plan, toggle button, pressed" and not
   only the gold fill. The pressed look (the fill and a solid ring all round) is one
   rule in primitives.css on the `on` this sets beside aria-pressed, so a control built
   here shows and says its state the same way. `look="nav"` is the larger pill of the
   top bar (Focus / Week). */
export function Segc({
  options,
  value,
  onChange,
  label,
  look = 'row',
}: {
  options: { id: string; label: string }[]
  value: string
  onChange?: (id: string) => void
  /** the group's name where no Settings row names it */
  label?: string
  look?: 'row' | 'nav'
}) {
  const labelledBy = useContext(SwitchLabelContext)
  return (
    <span
      className={look === 'nav' ? 'seg2' : 'segc'}
      role={onChange ? 'group' : undefined}
      aria-label={onChange ? label : undefined}
      aria-labelledby={onChange && !label ? labelledBy : undefined}
    >
      {options.map((o) =>
        onChange ? (
          <button
            key={o.id}
            type="button"
            className={value === o.id ? 'on' : ''}
            aria-pressed={value === o.id}
            onClick={() => onChange(o.id)}
          >
            {o.label}
          </button>
        ) : (
          <span key={o.id} className={value === o.id ? 'on' : ''}>
            {o.label}
          </span>
        )
      )}
    </span>
  )
}
