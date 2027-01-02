import type { ReactNode } from 'react'
import type { NowPanelModel } from './nowPanelModel'

/** The panel names one block. With the dial hidden it carries the dial centre's
    actions: its title opens that block's card, a running block can be let run in
    the background, and a block running in the background can be brought back
    to focus (`resume` names it). */
export function NowPanel({
  model,
  onOpen,
  onDemote,
  resume,
  children,
}: {
  model: NowPanelModel
  onOpen?: () => void
  onDemote?: () => void
  resume?: { title: string; onPromote: () => void }
  /** VIEW 5: the line under the panel that says what a pointed-at option does */
  children?: ReactNode
}) {
  return (
    <section className="focus-now" data-kind={model.kind} aria-label="Current time slot">
      <div className="focus-now-eyebrow">{model.eyebrow}</div>
      <h2 className="focus-now-title">
        {onOpen ? (
          <button
            type="button"
            className="focus-now-open"
            aria-haspopup="dialog"
            aria-label={`${model.title} — open details`}
            onClick={onOpen}
          >
            {model.title}
          </button>
        ) : (
          model.title
        )}
      </h2>
      {(model.range || model.timeLeft) && (
        <div className="focus-now-meta">
          <span className="focus-now-range">{model.range}</span>
          {model.timeLeft && (
            <>
              <span aria-hidden="true">·</span>
              <span className="focus-now-left">{model.timeLeft}</span>
            </>
          )}
          {onDemote && (
            <button
              type="button"
              className="focus-now-demote"
              aria-label={`let ${model.title} run in background`}
              onClick={onDemote}
            >
              ↓ run in background
            </button>
          )}
        </div>
      )}
      {resume && (
        <button
          type="button"
          className="focus-now-resume"
          aria-label={`bring ${resume.title} back to focus`}
          onClick={resume.onPromote}
        >
          ↑ bring {resume.title} back to focus
        </button>
      )}
      {model.nextLine && <div className="focus-now-next">{model.nextLine}</div>}
      {children}
    </section>
  )
}
