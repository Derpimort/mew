import type { NowPanelModel } from './nowPanelModel'

/** The panel names one block. With the dial hidden it carries the dial centre's
    two actions: its title opens that block's card, and a running block can be
    let run in the background. */
export function NowPanel({
  model,
  onOpen,
  onDemote,
}: {
  model: NowPanelModel
  onOpen?: () => void
  onDemote?: () => void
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
      {model.nextLine && <div className="focus-now-next">{model.nextLine}</div>}
    </section>
  )
}
