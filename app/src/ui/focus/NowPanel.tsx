import type { NowPanelModel } from './nowPanel'

export function NowPanel({ model }: { model: NowPanelModel }) {
  return (
    <section className="focus-now" data-kind={model.kind} aria-label="Current time slot">
      <div className="focus-now-eyebrow">{model.eyebrow}</div>
      <h2 className="focus-now-title">{model.title}</h2>
      <div className="focus-now-meta">
        <span className="focus-now-range">{model.range}</span>
        <span aria-hidden="true">·</span>
        <span className="focus-now-left">{model.timeLeft}</span>
      </div>
      <div className="focus-now-next">{model.nextLine}</div>
    </section>
  )
}
