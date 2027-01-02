import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../../domain/types'
import { useMew } from '../../../state/store'
import { PrivacyModelCard } from '../../../ui/pages/SettingsPage'
import { desktopShellReady, setMcpServerEnabled } from '../../desktop'
import { startMcpBridge } from '../bridge'

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

function fakeDesktop(failFirst = false) {
  const invokes: { cmd: string; args?: Record<string, unknown> }[] = []
  let failed = false
  const listeners = new Map<string, (event: { payload: unknown }) => void>()
  const listen = vi.fn(async (name: string, cb: (event: { payload: unknown }) => void) => {
    listeners.set(name, cb)
    return () => listeners.delete(name)
  })
  vi.stubGlobal('window', {
    __TAURI_INTERNALS__: {},
    __TAURI__: {
      core: {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          invokes.push({ cmd, args })
          if (failFirst && !failed) {
            failed = true
            throw new Error('test shell refusal')
          }
          return { port: 43117 }
        },
      },
      event: { listen },
    },
  })
  return {
    invokes,
    listen,
    emit: (name: string, payload: unknown) => listeners.get(name)?.({ payload }),
  }
}

/* the shell's calls are in (PERF 6: a desktop boot loads them from store
   creation; lazy-desktop.test.ts covers a cold load) */
beforeAll(async () => {
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {} })
  expect(await desktopShellReady()).toBe(true)
  vi.unstubAllGlobals()
})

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

  it('keeps later toggles working after the shell rejects one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { invokes } = fakeDesktop(true)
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
    enabled = false
    changed?.(false)
    await settle()
    enabled = true
    changed?.(true)
    await settle()
    expect(invokes.map((call) => call.args)).toEqual([
      { enabled: true },
      { enabled: false },
      { enabled: true },
    ])
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
    await stop()
  })

  it('uses the exact request event and response command around handleMcp', async () => {
    const capture = vi.fn(() => 'Jotted deck outline.')
    const { invokes, listen, emit } = fakeDesktop()
    const stop = startMcpBridge({
      isEnabled: () => true,
      isHydrated: () => true,
      onEnabledChange: () => () => {},
      onHydrated: () => () => {},
      planMode: () => 'auto',
      execFor: () => ({ capture }) as never,
    })
    await settle()
    expect(listen).toHaveBeenCalledWith('mew://mcp-request', expect.any(Function))
    emit('mew://mcp-request', {
      id: 'request-1',
      caller: { kind: 'child', id: 'turn-1' },
      headers: {},
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'capture_intention', arguments: { title: 'deck outline' } },
      }),
    })
    await settle()
    const reply = invokes.find((call) => call.cmd === 'mcp_respond')
    expect(reply?.args).toMatchObject({ id: 'request-1', status: 200 })
    expect(reply?.args?.body).toContain('Jotted deck outline.')
    expect(capture).toHaveBeenCalledWith('deck outline')
    await stop()
  })

  it('loads the bridge module only behind the desktop check', () => {
    const main = readFileSync(new URL('../../../main.tsx', import.meta.url), 'utf8')
    expect(main).toMatch(/if \(isTauri\(\)\) \{\s*void import\('\.\/adapters\/mcp\/bridge'\)/)
  })

  it('gives the desktop owner a reachable local-server switch', () => {
    fakeDesktop()
    useMew.setState({ settings: DEFAULT_SETTINGS })
    const html = renderToStaticMarkup(createElement(PrivacyModelCard))
    expect(html).toContain('Local tool server')
    expect(html).toMatch(/role="switch"[^>]*aria-checked="true"/)
  })
})
