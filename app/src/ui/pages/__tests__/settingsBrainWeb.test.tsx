/* The web Brain row offers only an address its own policy reaches. A blocked
   address says where the brain is reached and keeps the on-device floor true. */
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../../../domain/types'
import { useMew } from '../../../state/store'
import { SettingsPage } from '../SettingsPage'
import { DESKTOP_BRAIN_ORIGINS } from '../brainPolicy'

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

const shell = vi.hoisted(() => ({ desktop: false }))
vi.mock('../../../adapters/desktop', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../adapters/desktop')>()
  return { ...real, isTauri: () => shell.desktop }
})

vi.stubGlobal('location', { origin: 'https://mew.example' })

const initial = useMew.getState().settings
const DESKTOP_DOWNLOAD = 'https://github.com/Derpimort/mew/releases/latest'
const WEB_LINE = 'The desktop app reaches your gbrain; here MEW uses on-device memory.'
const POLICY_LINE =
  "Here MEW uses on-device memory. This gbrain address is outside this build's connection policy."

function brainRow(settings: Partial<Settings>) {
  useMew.setState({ settings: { ...DEFAULT_SETTINGS, brainEnabled: true, ...settings } })
  const html = renderToStaticMarkup(<SettingsPage />)
  const title = html.indexOf('>Brain</div>')
  expect(title).toBeGreaterThan(-1)
  const start = html.lastIndexOf('<div class="set-row fit">', title)
  const end = html.indexOf('<div class="set-row fit">', title)
  return html.slice(start, end)
}

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')

afterEach(() => {
  useMew.setState({ settings: initial })
  shell.desktop = false
})

describe('Settings Brain row on the web', () => {
  it('a policy-blocked address tells the truth and links to the desktop download', () => {
    const row = brainRow({ brainUrl: 'http://localhost:3131' })
    expect(text(row)).toContain(WEB_LINE)
    expect(row).toContain(`href="${DESKTOP_DOWNLOAD}"`)
    expect(row).toContain('>Get the desktop app</a>')
    expect(row).toContain('role="switch"')
    expect(text(row)).not.toContain('Enriching your on-device memory')
    expect(text(row)).not.toContain('Not answering right now')
  })

  it.each(['https://brain.example.com', 'http://localhost:8080'])(
    'an address the desktop policy also blocks makes no desktop promise: %s',
    (brainUrl) => {
      const row = brainRow({ brainUrl })
      expect(text(row)).toContain(POLICY_LINE)
      expect(text(row)).not.toContain('The desktop app reaches your gbrain')
      expect(row).not.toContain(DESKTOP_DOWNLOAD)
    }
  )

  it('a loopback address the desktop policy allows keeps the desktop route', () => {
    const row = brainRow({ brainUrl: 'http://127.0.0.1:8080' })
    expect(text(row)).toContain(WEB_LINE)
    expect(row).toContain(DESKTOP_DOWNLOAD)
  })

  it('an address allowed by connect-src keeps the enriching offer', () => {
    const row = brainRow({ brainUrl: 'http://localhost:11434' })
    expect(text(row)).toContain('Enriching your on-device memory')
    expect(row).not.toContain(DESKTOP_DOWNLOAD)
  })

  it('the desktop row is unchanged for the same local address', () => {
    shell.desktop = true
    const row = brainRow({ brainUrl: 'http://localhost:3131' })
    expect(text(row)).toContain('Enriching your on-device memory')
    expect(row).not.toContain(DESKTOP_DOWNLOAD)
  })

  it('the desktop route mirrors the explicit origins in the desktop connect-src', () => {
    const conf = JSON.parse(
      readFileSync(
        new URL('../../../../../desktop/src-tauri/tauri.conf.json', import.meta.url),
        'utf8'
      )
    ) as { app: { security: { csp: string } } }
    const connect = conf.app.security.csp
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('connect-src '))!
    expect(connect).toContain('http://127.0.0.1:*')
    const origins = connect
      .split(/\s+/)
      .slice(1)
      .filter((source) => source.startsWith('http') && source !== 'http://127.0.0.1:*')
    expect(DESKTOP_BRAIN_ORIGINS).toEqual(origins)
  })
})
