/* The model the user picks must reach the adapter. selectAdapters' job is to
   choose the provider and thread the chosen (or default) model id to the unified
   AI-SDK adapter factory; the SDK's job — id → request → wire — is covered by the
   wire pins (contract.test.ts) and the live smoke (smoke.live.test.ts), not by
   mocking SDK transport here. So we spy the factory and assert the wiring + the
   empty→stable-default fallback, for all three providers (#152). */

import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../../../domain/types'
import type { AiAdapterSpec } from '../aiAdapter'
import type { ConverseChunk, ToolExecutor, WeekContext } from '../types'

/* Spy the unified factory. vi.mock is hoisted, so it also intercepts the dynamic
   import('./aiAdapter') inside selectAdapters' lazy wrapper. The spy records the
   spec the wrapper forwards — provider, credential, model, and the pre-tool
   reasoning flag (#166) — so the impl only needs `provider` to mint a stub. */
const createAiAdapter = vi.fn((spec: AiAdapterSpec) => ({
  id: spec.provider,
  async *converse(): AsyncGenerator<ConverseChunk> {},
}))
vi.mock('../aiAdapter', () => ({
  createAiAdapter: (spec: AiAdapterSpec) => createAiAdapter(spec),
}))

const shell = vi.hoisted(() => {
  const lineListeners = new Set<(event: { id: string; line: string }) => void>()
  const exitListeners = new Set<
    (event: { id: string; code: number | null; reason: string }) => void
  >()
  return {
    desktop: true,
    probe: vi.fn(),
    start: vi.fn(),
    send: vi.fn(),
    stop: vi.fn(),
    sequence: 0,
    started: [] as string[],
    emitLine(id: string, line: unknown) {
      for (const listener of lineListeners) {
        listener({ id, line: typeof line === 'string' ? line : JSON.stringify(line) })
      }
    },
    emitExit(id: string) {
      for (const listener of exitListeners) listener({ id, code: 0, reason: 'test' })
    },
    lineListeners,
    exitListeners,
  }
})

vi.mock('../../desktop', () => ({
  isTauri: () => shell.desktop,
  claudeProbe: shell.probe,
  claudeStart: shell.start,
  claudeSend: shell.send,
  claudeStop: shell.stop,
  onClaudeLine: (listener: (event: { id: string; line: string }) => void) => {
    shell.lineListeners.add(listener)
    return () => shell.lineListeners.delete(listener)
  },
  onClaudeExit: (
    listener: (event: { id: string; code: number | null; reason: string }) => void
  ) => {
    shell.exitListeners.add(listener)
    return () => shell.exitListeners.delete(listener)
  },
  onMcpRequest: () => () => {},
  mcpRespond: vi.fn(),
  setMcpServerEnabled: vi.fn(),
}))

const { selectAdapters } = await import('../index')

const NOW = () => new Date(2026, 5, 9, 9, 40)
const ctx = {
  todayKey: '2026-06-09',
  todayLabel: 'Tuesday, June 9',
  nowLabel: '9:40',
  weekSummary: [],
  realisticBestH: null,
  mewsToday: 0,
  insightLines: [],
  prefLines: [],
  recallLines: [],
  brainOn: false,
} as WeekContext
const exec = {} as ToolExecutor
const READY = {
  installed: true,
  version: '2.1.336 (Claude Code)',
  supported: true,
  loggedIn: true,
  authMethod: 'claude.ai',
}

function settings(patch: Partial<Settings>): Settings {
  return { ...DEFAULT_SETTINGS, modelLocation: 'remote', ...patch }
}

/* the adapter is lazy — createAiAdapter only fires on the first converse, so
   drain a turn to trigger the dynamic import before asserting. */
async function drain(it: AsyncIterable<ConverseChunk>): Promise<void> {
  for await (const _ of it) void _
}

beforeEach(() => {
  shell.desktop = true
  shell.probe.mockReset().mockResolvedValue(READY)
  shell.start.mockReset().mockImplementation(async () => {
    const id = `child-${++shell.sequence}`
    shell.started.push(id)
    return { caller: { kind: 'child', id } }
  })
  shell.send.mockReset().mockResolvedValue(undefined)
  shell.stop.mockReset().mockImplementation(async (id: string) => shell.emitExit(id))
})

afterEach(async () => {
  createAiAdapter.mockClear()
  for (const id of shell.started) shell.emitExit(id)
  shell.started = []
  const { clearSearchRefusals } = await import('../searchRefusals')
  clearSearchRefusals()
})

describe('selectAdapters threads the chosen model to the unified adapter', () => {
  it('Anthropic: the picked model id reaches the factory', async () => {
    const [adapter] = selectAdapters(
      settings({
        remoteProvider: 'anthropic',
        anthropicKey: 'sk-ant-x',
        anthropicModel: 'claude-custom-9',
      }),
      NOW
    )
    expect(adapter.id).toBe('anthropic')
    await drain(adapter.converse([{ role: 'user', text: 'hi' }], ctx, exec))
    // reasoning off by default ⇒ the flag rides as false (#166)
    expect(createAiAdapter).toHaveBeenCalledWith({
      provider: 'anthropic',
      apiKey: 'sk-ant-x',
      model: 'claude-custom-9',
      reasoning: false,
      planMode: 'auto',
      webResearch: true,
    })
  })

  it('Anthropic: empty model falls back to the stable default (not Fable)', async () => {
    const [adapter] = selectAdapters(
      settings({ remoteProvider: 'anthropic', anthropicKey: 'sk-ant-x', anthropicModel: '' }),
      NOW
    )
    await drain(adapter.converse([{ role: 'user', text: 'hi' }], ctx, exec))
    expect(createAiAdapter).toHaveBeenCalledWith({
      provider: 'anthropic',
      apiKey: 'sk-ant-x',
      model: 'claude-sonnet-5',
      reasoning: false,
      planMode: 'auto',
      webResearch: true,
    })
  })

  it('OpenAI: the picked model id reaches the factory', async () => {
    const [adapter] = selectAdapters(
      settings({ remoteProvider: 'openai', openaiKey: 'sk-x', openaiModel: 'gpt-test-9' }),
      NOW
    )
    expect(adapter.id).toBe('openai')
    await drain(adapter.converse([{ role: 'user', text: 'hi' }], ctx, exec))
    expect(createAiAdapter).toHaveBeenCalledWith({
      provider: 'openai',
      apiKey: 'sk-x',
      model: 'gpt-test-9',
      reasoning: false,
      planMode: 'auto',
      webResearch: true,
    })
  })

  it('OpenAI: empty model falls back to the current default', async () => {
    const [adapter] = selectAdapters(
      settings({ remoteProvider: 'openai', openaiKey: 'sk-x', openaiModel: '' }),
      NOW
    )
    await drain(adapter.converse([{ role: 'user', text: 'hi' }], ctx, exec))
    expect(createAiAdapter).toHaveBeenCalledWith({
      provider: 'openai',
      apiKey: 'sk-x',
      model: 'gpt-5.4-mini',
      reasoning: false,
      planMode: 'auto',
      webResearch: true,
    })
  })

  it('the stable default ships in DEFAULT_SETTINGS', () => {
    expect(DEFAULT_SETTINGS.anthropicModel).toBe('claude-sonnet-5')
  })

  it('showReasoning threads through to the factory as the reasoning flag (#166)', async () => {
    const [adapter] = selectAdapters(
      settings({ remoteProvider: 'anthropic', anthropicKey: 'sk-ant-x', showReasoning: true }),
      NOW
    )
    await drain(adapter.converse([{ role: 'user', text: 'hi' }], ctx, exec))
    expect(createAiAdapter).toHaveBeenCalledWith({
      provider: 'anthropic',
      apiKey: 'sk-ant-x',
      model: 'claude-sonnet-5',
      reasoning: true,
      planMode: 'auto',
      webResearch: true,
    })
  })

  it('the web research switch threads through: off reaches the factory as false (PLANNER 4)', async () => {
    const [adapter] = selectAdapters(
      settings({ remoteProvider: 'openai', openaiKey: 'sk-x', webResearch: 'off' }),
      NOW
    )
    await drain(adapter.converse([{ role: 'user', text: 'hi' }], ctx, exec))
    expect(createAiAdapter).toHaveBeenCalledWith(expect.objectContaining({ webResearch: false }))
  })
})

describe('Ollama routes through the same unified adapter (#152)', () => {
  it('local mode: the user URL + picked model reach the factory; rules floor follows', async () => {
    const chain = selectAdapters(
      settings({
        modelLocation: 'local',
        ollamaUrl: 'http://box.local:11434',
        ollamaModel: 'qwen3',
      }),
      NOW
    )
    expect(chain.map((a) => a.id)).toEqual(['ollama', 'rules'])
    await drain(chain[0].converse([{ role: 'user', text: 'hi' }], ctx, exec))
    expect(createAiAdapter).toHaveBeenCalledWith({
      provider: 'ollama',
      baseUrl: 'http://box.local:11434',
      model: 'qwen3',
      reasoning: false,
      planMode: 'auto',
      webResearch: true,
    })
  })

  it('local mode: empty model falls back to the contract default', async () => {
    const [adapter] = selectAdapters(settings({ modelLocation: 'local', ollamaModel: '' }), NOW)
    await drain(adapter.converse([{ role: 'user', text: 'hi' }], ctx, exec))
    expect(createAiAdapter).toHaveBeenCalledWith({
      provider: 'ollama',
      baseUrl: DEFAULT_SETTINGS.ollamaUrl,
      model: 'llama3.2',
      reasoning: false,
      planMode: 'auto',
      webResearch: true,
    })
  })
})

describe('Claude Code plan selection', () => {
  function planSettings(patch: Partial<Settings> = {}): Settings {
    return settings({
      remoteProvider: 'anthropic',
      modelAccess: 'plan',
      anthropicKey: '',
      claudePlanModel: 'sonnet',
      ...patch,
    })
  }

  async function expectFallback(patch: Partial<Settings>, note: string): Promise<void> {
    const chain = selectAdapters(planSettings(patch), NOW)
    expect(chain.map((adapter) => adapter.id)).toEqual(['anthropic', 'rules'])
    await expect(
      drain(chain[0].converse([{ role: 'user', text: 'hi' }], ctx, exec))
    ).rejects.toMatchObject({ mewNote: note })
    expect(chain[1].id).toBe('rules')
  }

  it('uses the installed Claude Code and the selected plan model on desktop', async () => {
    shell.send.mockImplementation(async (id: string) => {
      queueMicrotask(() => {
        shell.emitLine(id, {
          type: 'system',
          subtype: 'init',
          mcp_servers: [{ name: 'mew', status: 'connected' }],
        })
        shell.emitLine(id, {
          type: 'stream_event',
          event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'done.' } },
        })
        shell.emitLine(id, { type: 'result', subtype: 'success', is_error: false })
      })
    })
    const chain = selectAdapters(planSettings({ claudePlanModel: 'opus' }), NOW)
    const chunks: ConverseChunk[] = []
    for await (const chunk of chain[0].converse([{ role: 'user', text: 'hi' }], ctx, exec)) {
      chunks.push(chunk)
    }
    expect(chunks).toEqual(['done.'])
    /* Web research is on by default: the child gets WebSearch and the research rules */
    expect(shell.start).toHaveBeenCalledWith(
      'opus',
      expect.stringContaining('You are MEW'),
      true,
      false
    )
    /* the webview hands Rust the turn's text; Rust builds the user line (SEC 4) */
    const sent: string = shell.send.mock.calls[0][1]
    expect(sent).toContain('hi')
    expect(sent).not.toMatch(/"type"\s*:\s*"user"|parent_tool_use_id/)
    expect(createAiAdapter).not.toHaveBeenCalled()
  })

  it('keeps the web build on the keyless floor with the desktop fixing step', async () => {
    shell.desktop = false
    await expectFallback({}, 'Open MEW on your desktop to use your installed Claude Code.')
  })

  it('keeps a missing install on the floor with the install step and where it comes from', async () => {
    shell.probe.mockResolvedValue({ ...READY, installed: false })
    await expectFallback(
      {},
      'Install Claude Code from code.claude.com/docs/en/setup, then come back to MEW.'
    )
  })

  /* task 314: the shell names the install it found, and the line gives that install's own
     command, as the owner runs it */
  const NATIVE_MAC = {
    system: 'mac' as const,
    install: {
      kind: 'native' as const,
      place: '~/.local/bin/claude',
      run: '~/.local/bin/claude',
      update: '~/.local/bin/claude update',
      signIn: '~/.local/bin/claude auth login',
      powershell: false,
    },
    others: [],
    looked: ['~/.local/bin', '/opt/homebrew/bin', '/usr/local/bin'],
  }

  it('keeps a signed-out install on the floor with the sign-in command', async () => {
    shell.probe.mockResolvedValue({ ...READY, ...NATIVE_MAC, loggedIn: false })
    await expectFallback(
      {},
      'Claude Code 2.1.336 at `~/.local/bin/claude` is signed out. Sign in with `~/.local/bin/claude auth login` in a terminal, then come back to MEW.'
    )
  })

  it('keeps a version below the MCP wait support on the floor with the update command', async () => {
    shell.probe.mockResolvedValue({
      ...READY,
      ...NATIVE_MAC,
      version: '2.1.220',
      supported: false,
    })
    await expectFallback(
      {},
      'Claude Code 2.1.220 at `~/.local/bin/claude` is older than MEW needs: 2.1.221 or newer. Update it with `~/.local/bin/claude update` in a terminal, then come back to MEW.'
    )
  })

  it.each([
    'claude-3-5-haiku',
    'sonnet[1m]',
    'Sonnet 4.5',
    'sonnet&calc',
    'haiku',
    '--bare',
    '--dangerously-skip-permissions',
    '-p',
  ])('never starts a turn with a model outside the card’s list: %s', async (claudePlanModel) => {
    await expectFallback(
      { claudePlanModel },
      'Choose a model under Use your Claude plan in Settings, and your next message uses it.'
    )
    expect(shell.start).not.toHaveBeenCalled()
  })

  it('an unset model starts the default, Sonnet', async () => {
    answerEveryTurn()
    const chain = selectAdapters(planSettings({ claudePlanModel: '' }), NOW)
    await drain(chain[0].converse([{ role: 'user', text: 'hi' }], ctx, exec))
    expect(shell.start).toHaveBeenCalledWith('sonnet', expect.any(String), true, false)
  })

  it('keeps the card’s model list the same as Rust’s allow-list', async () => {
    const { CLAUDE_PLAN_MODELS } = await import('../claudeProbe')
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..')
    const rust = readFileSync(
      resolve(root, 'desktop/src-tauri/crates/mew-agent/src/lib.rs'),
      'utf8'
    )
    const list = rust.match(/pub const PLAN_MODELS: &\[&str\] = &\[([^\]]*)\];/)?.[1]
    expect(list).toBeDefined()
    const ids = [...(list ?? '').matchAll(/"([^"]+)"/g)].map((match) => match[1])
    expect(ids).toEqual(CLAUDE_PLAN_MODELS.map((model) => model.id))
    /* a name after --model that starts with '-' would read as a flag */
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]/i)
  })

  it('with Web research on, the child gets WebSearch and MEW’s research rules', async () => {
    answerEveryTurn()
    const chain = selectAdapters(planSettings({ webResearch: 'on' }), NOW)
    await drain(chain[0].converse([{ role: 'user', text: 'hi' }], ctx, exec))
    const [, voice, webSearch] = shell.start.mock.calls[0]
    expect(webSearch).toBe(true)
    expect(voice).toContain('You are MEW')
    expect(voice).toContain('up to 3 searches a turn')
    expect(voice).toContain('Keep names, calendar details and private notes inside MEW')
    expect(voice).toContain('several trials agree')
  })

  it('with Web research off, the child has MEW’s tools only and a plain voice', async () => {
    answerEveryTurn()
    const chain = selectAdapters(planSettings({ webResearch: 'off' }), NOW)
    await drain(chain[0].converse([{ role: 'user', text: 'hi' }], ctx, exec))
    const [, voice, webSearch] = shell.start.mock.calls[0]
    expect(webSearch).toBe(false)
    expect(voice).toContain('You are MEW')
    expect(voice).not.toContain('Web research is on')
  })

  it('switching Web research starts a fresh child with the new tools', async () => {
    answerEveryTurn()
    const on = selectAdapters(planSettings({ webResearch: 'on' }), NOW)
    await drain(on[0].converse([{ role: 'user', text: 'hi' }], ctx, exec))
    const off = selectAdapters(planSettings({ webResearch: 'off' }), NOW)
    await drain(off[0].converse([{ role: 'user', text: 'and again' }], ctx, exec))
    expect(shell.start.mock.calls.map((call) => call[2])).toEqual([true, false])
    expect(shell.stop).toHaveBeenCalledWith(shell.started[0])
  })

  /* task 195, the ruling on review round 2: the owner's tap in Settings is the one thing that
     starts Claude Code with the key or token in MEW's environment set aside. The probe and
     the start both carry the switch, and a change of it starts a fresh child */
  it('the plan-here switch reaches the probe and the start, and a change starts a fresh child', async () => {
    answerEveryTurn()
    const asIs = selectAdapters(planSettings(), NOW)
    await drain(asIs[0].converse([{ role: 'user', text: 'hi' }], ctx, exec))
    const aside = selectAdapters(planSettings({ claudeKeysAside: true }), NOW)
    await drain(aside[0].converse([{ role: 'user', text: 'and again' }], ctx, exec))
    expect(shell.probe.mock.calls.map((call) => call[0])).toEqual([false, true])
    expect(shell.start.mock.calls.map((call) => call[3])).toEqual([false, true])
    expect(shell.stop).toHaveBeenCalledWith(shell.started[0])
  })

  it('after Claude Code turns web search away, the next child starts without it and Settings says so', async () => {
    const { webResearchNote } = await import('../contract')
    shell.send.mockImplementation(async (id: string) => {
      queueMicrotask(() => {
        shell.emitLine(id, {
          type: 'system',
          subtype: 'init',
          mcp_servers: [{ name: 'mew', status: 'connected' }],
        })
        shell.emitLine(id, {
          type: 'assistant',
          message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'WebSearch' }] },
        })
        shell.emitLine(id, {
          type: 'user',
          message: {
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'toolu_1',
                is_error: true,
                content: 'Web search is not enabled for this organization',
              },
            ],
          },
        })
        shell.emitLine(id, { type: 'result', subtype: 'success', is_error: false, result: 'ok' })
      })
    })
    const settings = planSettings({ webResearch: 'on' })
    const before = webResearchNote(settings)
    const chain = selectAdapters(settings, NOW)
    await drain(chain[0].converse([{ role: 'user', text: 'what does research say' }], ctx, exec))
    expect(webResearchNote(settings)).not.toBe(before)
    expect(webResearchNote(settings)).toContain('Claude Code turned web search away')
    answerEveryTurn()
    await drain(chain[0].converse([{ role: 'user', text: 'and now' }], ctx, exec))
    expect(shell.start.mock.calls.map((call) => call[2])).toEqual([true, false])
  })

  it('a research question carries the evidence table’s entry to Claude Code', async () => {
    answerEveryTurn()
    const chain = selectAdapters(planSettings(), NOW)
    await drain(
      chain[0].converse(
        [{ role: 'user', text: 'does task switching hurt focus? what does research say' }],
        ctx,
        exec
      )
    )
    const sent: string = shell.send.mock.calls[0][1]
    expect(sent).toContain('<evidence>')
  })

  it('falls back with one tool-server fix when init lacks mew', async () => {
    shell.send.mockImplementation(async (id: string) => {
      queueMicrotask(() => shell.emitLine(id, { type: 'system', subtype: 'init', mcp_servers: [] }))
    })
    const chain = selectAdapters(planSettings(), NOW)
    await expect(
      drain(chain[0].converse([{ role: 'user', text: 'hi' }], ctx, exec))
    ).rejects.toMatchObject({
      mewNote: expect.stringContaining('Turn Local tool server off and on'),
    })
    expect(chain[1].id).toBe('rules')
  })

  function answerEveryTurn(): void {
    shell.send.mockImplementation(async (id: string) => {
      queueMicrotask(() => {
        shell.emitLine(id, {
          type: 'system',
          subtype: 'init',
          mcp_servers: [{ name: 'mew', status: 'connected' }],
        })
        shell.emitLine(id, { type: 'result', subtype: 'success', is_error: false, result: 'ok' })
      })
    })
  }

  it('probes only when a child has to start, not on every turn of a warm child', async () => {
    answerEveryTurn()
    const chain = selectAdapters(planSettings(), NOW)
    await drain(chain[0].converse([{ role: 'user', text: 'hi' }], ctx, exec))
    await drain(chain[0].converse([{ role: 'user', text: 'and again' }], ctx, exec))
    expect(shell.probe).toHaveBeenCalledOnce()
    expect(shell.start).toHaveBeenCalledOnce()
    expect(shell.send).toHaveBeenCalledTimes(2)
  })

  it.each([
    'Choose a model under Use your Claude plan in Settings, and your next message uses it.',
    'Turn on Local tool server in Settings, and your next message uses it.',
    'Sign in to Claude Code with the command under Use your Claude plan in Settings, then come back to MEW.',
    'Update Claude Code to 2.1.221 or newer with the command under Use your Claude plan in Settings, then come back to MEW.',
  ])('passes Rust’s start fix line through as written: %s', async (fix) => {
    // Tauri rejects a command's Err(String) with the bare string.
    shell.start.mockRejectedValue(fix)
    await expectFallback({}, fix)
  })

  it('answers any other start failure with the restart step', async () => {
    shell.start.mockRejectedValue('The system cannot find the file specified. (os error 2)')
    await expectFallback(
      {},
      'Claude Code failed to start. Restart MEW, and your next message starts it fresh.'
    )
  })

  it('keeps each start fix line the same text Rust sends', async () => {
    const { CLAUDE_START_FIX, CLAUDE_START_FIXES } = await import('../claudeProbe')
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..')
    const rust = [
      'desktop/src-tauri/src/claude.rs',
      'desktop/src-tauri/crates/mew-agent/src/lib.rs',
    ]
      .map((file) => readFileSync(resolve(root, file), 'utf8'))
      .join('\n')
    for (const fix of [...CLAUDE_START_FIXES, CLAUDE_START_FIX]) expect(rust).toContain(`"${fix}"`)
  })

  it('no Claude Code line asks the owner to send the message again, in either language', async () => {
    /* task 95 (D-M1): these lines reach the owner after the rules floor has handled
       the turn, and a resend would act on the message twice. The stop, turn-error,
       unreadable-line and tool-server lines have no Rust twin (the app writes them);
       the model, start and tools-off lines are Rust's too (review M1). */
    const { CLAUDE_START_FIX, CLAUDE_MODEL_FIX, CLAUDE_MCP_FIX, CLAUDE_TOOLS_OFF } =
      await import('../claudeProbe')
    const { CLAUDE_STOPPED, CLAUDE_TURN_FAILED, CLAUDE_UNREADABLE } =
      await import('../claudeStream')
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..')
    const rust = [
      'desktop/src-tauri/src/claude.rs',
      'desktop/src-tauri/crates/mew-agent/src/lib.rs',
    ]
      .map((file) => readFileSync(resolve(root, file), 'utf8'))
      .join('\n')
    for (const line of [
      CLAUDE_STOPPED,
      CLAUDE_TURN_FAILED,
      CLAUDE_UNREADABLE,
      CLAUDE_MCP_FIX,
      CLAUDE_TOOLS_OFF,
      CLAUDE_MODEL_FIX,
      CLAUDE_START_FIX,
    ])
      expect(line).not.toMatch(/\bagain\b/i)
    for (const line of [CLAUDE_MODEL_FIX, CLAUDE_START_FIX, CLAUDE_TOOLS_OFF])
      expect(rust).toContain(`"${line}"`)
    expect(rust).not.toMatch(/send your message again|\btry again\b/i)
  })

  it('stops a fake child within a second without touching the week', async () => {
    const chain = selectAdapters(planSettings(), NOW)
    const controller = new AbortController()
    const startedAt = Date.now()
    const turn = drain(
      chain[0].converse([{ role: 'user', text: 'hi' }], ctx, exec, controller.signal)
    )
    await vi.waitFor(() => expect(shell.send).toHaveBeenCalledOnce())
    controller.abort()
    await expect(turn).rejects.toMatchObject({ name: 'AbortError' })
    expect(Date.now() - startedAt).toBeLessThan(1000)
    expect(shell.stop).toHaveBeenCalledWith(shell.started[0])
  })
})
