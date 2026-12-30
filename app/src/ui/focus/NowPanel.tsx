import type { NowPanelModel } from './nowPanelModel'

export function NowPanel({ model }: { model: NowPanelModel }) {
  return (
    <section className="focus-now" data-kind={model.kind} aria-label="Current time slot">
      <div className="focus-now-eyebrow">{model.eyebrow}</div>
      <h2 className="focus-now-title">{model.title}</h2>
      {(model.range || model.timeLeft) && (
        <div className="focus-now-meta">
          <span className="focus-now-range">{model.range}</span>
          {model.timeLeft && (
            <>
              <span aria-hidden="true">·</span>
              <span className="focus-now-left">{model.timeLeft}</span>
            </>
          )}
        </div>
      )}
      {model.nextLine && <div className="focus-now-next">{model.nextLine}</div>}
    </section>
  )
}
