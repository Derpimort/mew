import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../../domain/types'
import { startMcpBridge } from '../bridge'

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

afterEach(() => vi.unstubAllGlobals())

describe('local tool server lifecycle', () => {
  it('defaults on and closes the listener when Settings switches it off', async () => {
    expect(DEFAULT_SETTINGS.mcpServer).toBe(true)
    const invokes: { cmd: string; args?: Record<string, unknown> }[] = []
    vi.stubGlobal('window', {
      __TAURI_INTERNALS__: {},
      __TAURI__: {
        core: {
          invoke: async (cmd: string, args?: Record<string, unknown>) => {
            invokes.push({ cmd, args })
            return { port: 43117 }
          },
        },
        event: { listen: async () => () => {} },
      },
    })
    let enabled = true
    let changed: ((enabled: boolean) => void) | undefined
    const stop = startMcpBridge({
      isEnabled: () => enabled,
      onEnabledChange: (cb) => {
        changed = cb
        return () => {}
      },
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

  it('opens no listener in the web build', async () => {
    vi.stubGlobal('window', {})
    const stop = startMcpBridge({
      isEnabled: () => true,
      onEnabledChange: () => () => {},
      planMode: () => 'auto',
    })
    await stop()
  })
})
