import { useEffect, useState } from 'react'
import { claudeProbe, isTauri, type AgentProbe } from '../../adapters/desktop'
import { claudeProbeFix } from '../../adapters/model/claudeProbe'
import { useMew } from '../../state/store'

const PLAN_MODELS = [
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'opus', label: 'Opus' },
  { id: 'fable', label: 'Fable' },
]

export interface ClaudePlanAccessCardProps {
  desktop: boolean
  checked: boolean
  probe: AgentProbe | null
  selectedModel: string
  onModel: (model: string) => void
}

export function ClaudePlanAccessCard({
  desktop,
  checked,
  probe,
  selectedModel,
  onModel,
}: ClaudePlanAccessCardProps) {
  const fix = checked ? claudeProbeFix(desktop, probe ?? undefined) : null
  /* A restored backup can hold a model this list does not offer: show it as unchosen, so
     picking any model is a change that saves. */
  const listed = PLAN_MODELS.some((model) => model.id === selectedModel)
  return (
    <section className="set-card" aria-label="Use your Claude plan">
      <h2>Use your Claude plan</h2>
      <div className="sub">Runs your installed Claude Code, signed in by you.</div>
      {!checked ? (
        <p className="rs" role="status">
          Checking your Claude Code install…
        </p>
      ) : fix ? (
        <p className="rs" role="status">
          {fix}
        </p>
      ) : (
        <p className="rs">
          Claude Code {probe?.version} · signed in with {probe?.authMethod ?? 'your account'}.
        </p>
      )}
      <label className="rs plan-model">
        Model
        <select
          className="modelsel"
          aria-label="Claude plan model"
          value={selectedModel}
          onChange={(event) => onModel(event.target.value)}
        >
          {!listed && (
            <option value={selectedModel} disabled>
              Choose a model
            </option>
          )}
          {PLAN_MODELS.map((model) => (
            <option key={model.id} value={model.id}>
              {model.label}
            </option>
          ))}
        </select>
      </label>
    </section>
  )
}

export function ClaudePlanAccess() {
  const updateSettings = useMew((state) => state.updateSettings)
  const selectedModel = useMew((state) => state.settings.claudePlanModel)
  const [checked, setChecked] = useState(() => !isTauri())
  const [probe, setProbe] = useState<AgentProbe | null>(null)

  useEffect(() => {
    let alive = true
    if (!isTauri()) return
    void claudeProbe()
      .then((result) => {
        if (alive) {
          setProbe(result)
          setChecked(true)
        }
      })
      .catch(() => {
        if (alive) setChecked(true)
      })
    return () => {
      alive = false
    }
  }, [])

  return (
    <ClaudePlanAccessCard
      desktop={isTauri()}
      checked={checked}
      probe={probe}
      selectedModel={selectedModel}
      onModel={(claudePlanModel) => updateSettings({ claudePlanModel })}
    />
  )
}
