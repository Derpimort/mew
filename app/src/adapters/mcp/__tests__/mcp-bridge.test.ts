import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../../domain/types'
import { setMcpServerEnabled } from '../../desktop'
import { startMcpBridge } from '../bridge'

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function fakeDesktop() {
  const invokes: { cmd: string; args?: Record<string, unknown> }[] = []
  const listen = vi.fn(async () => () => {})
  vi.stubGlobal('window', {
    __TAURI_INTERNALS__: {},
    __TAURI__: {
      core: {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          invokes.push({ cmd, args })
          return { port: 43117 }
        },
      },
      event: { listen },
    },
  })
  return { invokes, listen }
}

afterEach(() => vi.unstubAllGlobals())

describe('local tool server lifecycle', () => {
  it('defaults on after hydration and closes the listener when Settings switches it off', async () => {
    expect(DEFAULT_SETTINGS.mcpServer).toBe(true)
    const { invokes } = fakeDesktop()
    let enabled = true
    let changed: ((enabled: boolean) => void) | undefined
    const stop = startMcpBridge({
      isEnabled: () => enabled,
      isHydrated: () => true,
      onEnabledChange: (cb) => {
        changed = cb
        return () => {}
      },
      onHydrated: () => () => {},
      planMode: () => 'auto',
    })
    await settle()
    expect(invokes).toContainEqual({ cmd: 'mcp_server_set_enabled', args: { enabled: true } })

    enabled = false
    changed?.(false)
    await settle()
    expect(invokes).toContainEqual({ cmd: 'mcp_server_set_enabled', args: { enabled: false } })
    await stop()
  })

  it('never opens the listener before hydration, including for a saved off profile', async () => {
    const { invokes } = fakeDesktop()
    let hydrated = false
    let ready: (() => void) | undefined
    const stop = startMcpBridge({
      isEnabled: () => false,
      isHydrated: () => hydrated,
      onEnabledChange: () => () => {},
      onHydrated: (cb) => {
        ready = cb
        return () => {}
      },
      planMode: () => 'auto',
    })
    await settle()
    expect(invokes).toEqual([])

    hydrated = true
    ready?.()
    await settle()
    expect(invokes).toEqual([{ cmd: 'mcp_server_set_enabled', args: { enabled: false } }])
    await stop()
  })

  it('opens no listener and calls no shell API in the web build', async () => {
    const invoke = vi.fn()
    const listen = vi.fn()
    vi.stubGlobal('window', { __TAURI__: { core: { invoke }, event: { listen } } })
    const stop = startMcpBridge({
      isEnabled: () => true,
      isHydrated: () => true,
      onEnabledChange: () => () => {},
      onHydrated: () => () => {},
      planMode: () => 'auto',
    })
    await settle()
    await expect(setMcpServerEnabled(true)).resolves.toBeNull()
    expect(invoke).not.toHaveBeenCalled()
    expect(listen).not.toHaveBeenCalled()
    await stop()
  })

  it('loads the bridge module only behind the desktop check', () => {
    const main = readFileSync(new URL('../../../main.tsx', import.meta.url), 'utf8')
    expect(main).toMatch(/if \(isTauri\(\)\) \{\s*void import\('\.\/adapters\/mcp\/bridge'\)/)
  })

  it('gives the desktop owner a reachable local-server switch', () => {
    const settings = readFileSync(
      new URL('../../../ui/pages/SettingsPage.tsx', import.meta.url),
      'utf8'
    )
    expect(settings).toContain('t="Local tool server"')
    expect(settings).toContain('on={settings.mcpServer}')
    expect(settings).toContain('updateSettings({ mcpServer: !settings.mcpServer })')
  })
})
