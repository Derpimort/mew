/* task 162: the Brain row's line with the brain off says where MEW keeps what it
   learns, true to the build. On the desktop with its shell's chunk out, the
   sidecar reads as off, and the line said "nothing leaves this tab": the desktop
   has no tab, and its own sidecar copy says "your device". */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../../domain/types'
import { useMew } from '../../../state/store'
import { SettingsPage } from '../SettingsPage'

/* as settingsSwitchNames.test.tsx: the server render takes the client
   snapshot, and the store's hook reads the live state */
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useSyncExternalStore: <T,>(
      subscribe: Parameters<typeof react.useSyncExternalStore<T>>[0],
      getSnapshot: () => T
    ) => react.useSyncExternalStore(subscribe, getSnapshot, getSnapshot),
  }
})
vi.mock('../../../state/store', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../state/store')>()
  const live = <T,>(selector: (state: ReturnType<typeof real.useMew.getState>) => T) =>
    selector(real.useMew.getState())
  return { ...real, useMew: Object.assign(live, real.useMew) }
})
const shell = vi.hoisted(() => ({ desktop: true }))
vi.mock('../../../adapters/desktop', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../adapters/desktop')>()
  return { ...real, isTauri: () => shell.desktop }
})

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')

/** Settings with the brain off and no sidecar heard from (the shell's chunk out). */
function settingsText(desktop: boolean) {
  shell.desktop = desktop
  useMew.setState({
    settings: { ...DEFAULT_SETTINGS, brainEnabled: false },
    brainSidecar: 'off',
  })
  return text(renderToStaticMarkup(<SettingsPage />))
}

afterEach(() => {
  shell.desktop = true
})

describe("task 162: the Brain row's off line is true to the build", () => {
  it('on the desktop, what MEW learns stays on this device', () => {
    const page = settingsText(true)
    expect(page).toContain('off means nothing leaves this device.')
    expect(page).not.toContain('nothing leaves this tab')
  })

  it('on the web, it stays in this tab', () => {
    expect(settingsText(false)).toContain('off means nothing leaves this tab.')
  })
})
