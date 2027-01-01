/* Task 297: Settings names MEW's version, the one the desktop shell's config
   holds (desktop/src-tauri/tauri.conf.json), on the web build and in the desktop
   app, as the page's last line. In the app the shell's own answer (the app
   namespace's getVersion) is the one the line settles on once it comes; the web
   build asks nothing of anyone. */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as desktop from '../../../adapters/desktop'
import * as desktopShell from '../../../adapters/desktopShell'
import * as page from '../SettingsPage'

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

const shell = vi.hoisted(() => ({ desktop: false }))
vi.mock('../../../adapters/desktop', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../adapters/desktop')>()
  return { ...real, isTauri: () => shell.desktop }
})

const here = dirname(fileURLToPath(import.meta.url)) // app/src/ui/pages/__tests__
const REPO = resolve(here, '../../../../..')
const CONFIG_VERSION: string = JSON.parse(
  readFileSync(resolve(REPO, 'desktop/src-tauri/tauri.conf.json'), 'utf8')
).version

/* written before the fix, so each call is read by name inside its row and
   the rows compile on the code they are red on (a mocked module throws on a
   name it does not have) */
type Ask = () => Promise<string | null>
type Settle = (build: string, read: () => Promise<string | null>) => Promise<string>
const named = <T,>(mod: object, key: string): T | undefined =>
  key in mod ? (mod as Record<string, T | undefined>)[key] : undefined

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')

afterEach(() => {
  shell.desktop = false
  vi.unstubAllGlobals()
})

describe("task 297: Settings names MEW's version", () => {
  it.each([
    ['the web build', false],
    ['the desktop app, before the shell answers', true],
  ])('on %s, the last line reads MEW and the version the config holds', (_, inShell) => {
    shell.desktop = inShell
    const html = renderToStaticMarkup(<page.SettingsPage />)
    const line = `MEW ${CONFIG_VERSION}`
    expect(text(html)).toContain(line)
    /* after every card: the page's last line */
    expect(html.lastIndexOf(line)).toBeGreaterThan(html.lastIndexOf('class="set-card"'))
  })

  it("the line settles on the shell's own answer; with none, or a refused call, the build's stands", async () => {
    const settleVersion = named<Settle>(page, 'settleVersion')
    expect(typeof settleVersion).toBe('function')
    const settle = settleVersion!
    expect(await settle('2026.12.1', async () => '2027.1.0')).toBe('2027.1.0')
    expect(await settle('2026.12.1', async () => null)).toBe('2026.12.1')
    expect(await settle('2026.12.1', () => Promise.reject(new Error('refused')))).toBe('2026.12.1')
  })

  it("inside the shell, the version is the app namespace's getVersion; a shell without it answers null", async () => {
    const shellVersion = named<Ask>(desktopShell, 'shellVersion')
    expect(typeof shellVersion).toBe('function')
    shell.desktop = true
    const getVersion = vi.fn(async () => '2026.12.1')
    vi.stubGlobal('window', { __TAURI__: { app: { getVersion } } })
    expect(await shellVersion!()).toBe('2026.12.1')
    expect(getVersion).toHaveBeenCalledTimes(1)
    vi.stubGlobal('window', { __TAURI__: {} })
    expect(await shellVersion!()).toBeNull()
  })

  it('on the web build the call asks nothing and answers null', async () => {
    const askShell = named<Ask>(desktop, 'shellVersion')
    expect(typeof askShell).toBe('function')
    expect(await askShell!()).toBeNull()
  })
})
