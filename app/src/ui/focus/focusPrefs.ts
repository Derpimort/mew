import type { FocusModeChoice } from './focusLayout'

export const FOCUS_MODE_KEY = 'mew.focus.mode'

type ModeStorage = Pick<Storage, 'getItem' | 'setItem'>

export function readFocusMode(storage: ModeStorage | null): FocusModeChoice {
  try {
    const value = storage?.getItem(FOCUS_MODE_KEY)
    return value === 'dial' || value === 'list' || value === 'panel' || value === 'auto'
      ? value
      : 'auto'
  } catch {
    return 'auto'
  }
}

export function writeFocusMode(storage: ModeStorage | null, choice: FocusModeChoice): void {
  try {
    storage?.setItem(FOCUS_MODE_KEY, choice)
  } catch {
    // The choice still applies for this view when storage is unavailable.
  }
}
