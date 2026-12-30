export type FocusMode = 'dial' | 'list' | 'panel'
export type FocusModeChoice = 'auto' | FocusMode
export type DialTextMode = 'readable' | 'none' | 'all'

export interface FocusLayout {
  mode: FocusMode
  arrangement: 'stack' | 'side'
  dialScale: number
  density: 'comfortable' | 'compact'
  chat: 'column' | 'toggle'
  minimised: boolean
}

export function resolveFocusLayout(
  stageW: number,
  stageH: number,
  choice: FocusModeChoice
): FocusLayout {
  const autoMode: FocusMode =
    stageH <= 420 || (stageW <= 520 && stageH <= 520)
      ? 'panel'
      : stageH < 680 || stageW < 600
        ? 'list'
        : 'dial'
  const mode = choice === 'auto' ? autoMode : choice
  const arrangement = mode === 'dial' && stageW >= 1200 ? 'side' : 'stack'
  const widthScale = stageW >= 1200 ? 0.8 : stageW >= 760 ? 0.62 : 0.5
  const density = stageW < 720 || stageH < 860 ? 'compact' : 'comfortable'
  const rowH = density === 'compact' ? 40 : 56
  const panelH = density === 'compact' ? 100 : 122
  const heightScale = (stageH - 86 - panelH - rowH * 3) / 690
  const dialScale =
    mode !== 'dial' || arrangement === 'side'
      ? widthScale
      : Math.round(Math.max(0.4, Math.min(widthScale, heightScale)) * 100) / 100
  const chat = stageW < 408 ? 'toggle' : 'column'
  const minimised = mode === 'panel' && (stageH <= 420 || stageW <= 520)
  return { mode, arrangement, dialScale, density, chat, minimised }
}

export function focusModeOverride(
  search: string,
  fallback: FocusModeChoice = 'auto'
): FocusModeChoice {
  const mode = new URLSearchParams(search).get('mode')
  return mode === 'dial' || mode === 'list' || mode === 'panel' ? mode : fallback
}

export function focusTextOverride(search: string): DialTextMode {
  const mode = new URLSearchParams(search).get('dialtext')
  return mode === 'none' || mode === 'all' ? mode : 'readable'
}

export function focusScaleOverride(search: string): number | null {
  const raw = new URLSearchParams(search).get('dial')
  if (raw == null || raw.trim() === '') return null
  const value = Number(raw)
  return Number.isFinite(value) ? Math.max(0.4, Math.min(1, value)) : null
}
