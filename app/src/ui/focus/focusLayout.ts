export type FocusMode = 'dial' | 'list' | 'panel'
export type FocusModeChoice = 'auto' | FocusMode

export interface FocusLayout {
  mode: FocusMode
  arrangement: 'stack' | 'side'
  dialScale: number
  density: 'comfortable' | 'compact'
  chat: 'column' | 'toggle'
}

export function resolveFocusLayout(
  stageW: number,
  stageH: number,
  choice: FocusModeChoice
): FocusLayout {
  const autoMode: FocusMode =
    stageW <= 520 && stageH <= 520 ? 'panel' : stageW < 600 ? 'list' : 'dial'
  const mode = choice === 'auto' ? autoMode : choice
  const arrangement = mode === 'dial' && stageW >= 1200 ? 'side' : 'stack'
  const dialScale = stageW >= 1200 ? 0.8 : stageW >= 760 ? 0.62 : 0.5
  const density = stageW < 720 || stageH < 860 ? 'compact' : 'comfortable'
  const chat = stageW < 408 ? 'toggle' : 'column'
  return { mode, arrangement, dialScale, density, chat }
}

export function focusModeOverride(search: string): FocusModeChoice {
  const mode = new URLSearchParams(search).get('mode')
  return mode === 'dial' || mode === 'list' || mode === 'panel' ? mode : 'auto'
}

export function focusScaleOverride(search: string): number | null {
  const raw = new URLSearchParams(search).get('dial')
  if (raw == null || raw.trim() === '') return null
  const value = Number(raw)
  return Number.isFinite(value) ? Math.max(0.4, Math.min(1, value)) : null
}
