export type FocusMode = 'dial' | 'list' | 'panel'
export type FocusModeChoice = 'auto' | FocusMode
export type DialTextMode = 'readable' | 'none' | 'all'

export interface FocusLayout {
  mode: FocusMode
  arrangement: 'stack' | 'side'
  dialScale: number
  density: 'comfortable' | 'compact'
  minimised: boolean
  /** an explicit dial the window has no room for: MEW draws what auto would,
      keeps the choice, and the switch says the dial comes back with room */
  dialDeferred: boolean
}

/** Task 69: the smallest window the Focus layouts hold in, VIEW 4's proof at
    520×360. auto draws the minimised panel strip there, and the strip keeps its
    all-day chips (from 300 px of height) and its next line (from 240 px). The
    desktop window's minimum (tauri.conf.json) is this size, pinned by
    desktopWindow.test.ts. */
export const FOCUS_HOLDS = { width: 520, height: 360 } as const

/* the smallest stage an explicit dial holds in: below 600 px wide the mode
   switch sits over the centre's callout, and below a 0.5 scale the labels drop
   under 10 px and the panel is pushed off screen */
const DIAL_MIN_W = 600
const DIAL_MIN_SCALE = 0.5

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
  const widthScale = stageW >= 1200 ? 0.8 : stageW >= 760 ? 0.62 : 0.5
  const density = stageW < 720 || stageH < 860 ? 'compact' : 'comfortable'
  const rowH = density === 'compact' ? 40 : 56
  const panelH = density === 'compact' ? 100 : 122
  const heightScale = (stageH - 86 - panelH - rowH * 3) / 690
  /* the dial stacked over the panel and three rows, or beside them (the side
     arrangement's 100 px head and 12 px foot) */
  const stackScale = Math.round(Math.max(0.4, Math.min(widthScale, heightScale)) * 100) / 100
  const side = stageW >= 1200
  const sideScale = Math.round(Math.min(widthScale, (stageH - 112) / 690) * 100) / 100
  const dialHolds = stageW >= DIAL_MIN_W && (side ? sideScale : stackScale) >= DIAL_MIN_SCALE
  const dialDeferred = choice === 'dial' && !dialHolds
  const mode = choice === 'auto' || dialDeferred ? autoMode : choice
  const arrangement = mode === 'dial' && side ? 'side' : 'stack'
  const dialScale = mode !== 'dial' ? widthScale : side ? sideScale : stackScale
  const minimised = mode === 'panel' && (stageH <= 420 || stageW <= 520)
  return { mode, arrangement, dialScale, density, minimised, dialDeferred }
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
