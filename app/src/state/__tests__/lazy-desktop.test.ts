/* PERF 6, the desktop shell's calls, cold (lazy-load-rule.md §2, §5 and §7).
   adapters/desktopShell.ts holds the Tauri calls; adapters/desktop.ts loads
   it inside the shell only, at boot (the close flush asks at store creation,
   hydrate waits for it with its other boot chunks), and never in a plain
   browser. Each test starts with a fresh module registry, so the chunk is
   cold. The shell is faked at the window.__TAURI__ seam, as desktop.test.ts
   does. Every case awaits what it drives; the one background chain a seeded
   desktop boot starts (the backup check) is awaited with vi.waitFor on its
   result. Fixtures are neutral. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  fakeDb,
  notifyMock,
  SHELL_HOOKS,
  SHELL_MISSING,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import type { McpHttpResponse } from '../../adapters/mcp/server'
import { NOT_LOADED } from '../firstUse'
import { writesSettled } from '../pendingWrites'

/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

/* the chunk, counted, with a switch that makes every load fail the way a
   chunk fails to arrive (gone after an update) while it is on. Registered
   per test (doMock, after resetModules), so each test's first import runs it
   afresh. */
const chunk = { loads: 0, failing: false }
const countedChunk = async (importOriginal: () => Promise<unknown>) => {
  chunk.loads++
  if (chunk.failing) throw new TypeError('Failed to fetch dynamically imported module')
  return importOriginal()
}

/* the shell at its window.__TAURI__ seam: a Documents folder in memory */
function fakeShell(files: Record<string, string> = {}) {
  const disk = new Map(Object.entries(files))
  const written: string[] = []
  const closeHandlers: unknown[] = []
  const invokes: string[] = []
  const listeners = new Map<string, (e: { payload: unknown }) => void>()
  const t = {
    fs: {
      mkdir: async () => {},
      writeTextFile: async (path: string, contents: string) => {
        disk.set(path, contents)
        written.push(path)
      },
      readTextFile: async (path: string) => {
        const c = disk.get(path)
        if (c == null) throw new Error(`ENOENT: ${path}`)
        return c
      },
      readDir: async (dir: string) =>
        [...disk.keys()]
          .filter((p) => p.startsWith(`${dir}/`))
          .map((p) => ({ name: p.slice(dir.length + 1) })),
      remove: async (path: string) => {
        disk.delete(path)
      },
      /* every copy goes to a temp file first and is renamed over its name
         (#291's whole-file writer) */
      rename: async (from: string, to: string) => {
        const c = disk.get(from)
        if (c == null) throw new Error(`ENOENT: ${from}`)
        disk.delete(from)
        disk.set(to, c)
      },
    },
    path: {
      BaseDirectory: { Document: 6 },
      documentDir: async () => '/home/user/Documents',
      join: async (...parts: string[]) => parts.join('/'),
    },
    opener: { openPath: async () => {}, openUrl: async () => {} },
    window: {
      getCurrentWindow: () => ({
        onCloseRequested: async (cb: unknown) => {
          closeHandlers.push(cb)
        },
      }),
    },
    core: {
      invoke: async (cmd: string) => {
        invokes.push(cmd)
        return null
      },
    },
    event: {
      listen: async (name: string, cb: (e: { payload: unknown }) => void) => {
        listeners.set(name, cb)
        return () => listeners.delete(name)
      },
    },
  }
  return {
    disk,
    written,
    closeHandlers,
    invokes,
    listeners,
    /* the webview's own window events (the brain outbox hooks focus) */
    win: {
      __TAURI_INTERNALS__: {},
      __TAURI__: t,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
  }
}

type Desktop = typeof import('../../adapters/desktop')
type Store = typeof import('../store')

const AT = new Date(2026, 5, 9, 9, 40) // Tuesday, June 9
const BACKUP = 'MEW/mew-backup.json'
const THEIR_WEEK = '{"week":"theirs"}'
const reply: McpHttpResponse = { status: 200, body: '' }
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  vi.setSystemTime(AT)
  vi.resetModules()
  vi.doMock('../../adapters/desktopShell', countedChunk)
  fakeDb.reset()
  chunk.loads = 0
  chunk.failing = false
})
afterEach(() => {
  vi.doUnmock('../brainOutbox') // held in one test below
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('PERF 6 — the desktop calls, in a plain browser', () => {
  it('every call answers as the web always has, and the chunk is never asked for', async () => {
    const d: Desktop = await import('../../adapters/desktop')
    expect(d.isTauri()).toBe(false)
    await expect(d.writeBackup('{}')).resolves.toBeNull()
    await expect(d.writeSafetyBackup(async () => '{}')).resolves.toBeNull()
    await expect(d.writeRestoreSnapshot('{}')).resolves.toBeNull()
    await expect(d.readRestoreSnapshot('put-back')).resolves.toBeNull()
    await expect(d.keepBackup('{}')).resolves.toBeNull()
    await expect(d.hasBackup()).resolves.toBe(false)
    await expect(d.readBackup()).resolves.toBeNull()
    await expect(d.latestBackupDate()).resolves.toBeNull()
    await expect(d.openBackupFolder()).resolves.toBeUndefined()
    await expect(d.focusMainWindow()).resolves.toBeUndefined()
    await expect(d.oauthLoopback('st', () => 'https://example.org')).rejects.toThrow(
      'sign-in via the system browser needs the desktop shell'
    )
    await expect(d.brainEndpoint()).resolves.toBeNull()
    await expect(d.brainStatus()).resolves.toBeNull()
    await expect(d.shellVersion()).resolves.toBeNull()
    await expect(d.applyUpdate()).rejects.toThrow('updates need the desktop shell')
    await expect(d.setCaptureHotkey('CmdOrCtrl+Shift+Space')).resolves.toBe(true)
    await expect(d.updateTray('idle', 'MEW')).resolves.toBeUndefined()
    await expect(d.setMcpServerEnabled(true)).resolves.toBeNull()
    await expect(d.mcpRespond('1', reply)).resolves.toBeUndefined()
    await expect(d.chatGptStatus()).resolves.toBeNull()
    const pkce = { redirectUri: 'http://localhost', stateValue: 's', nonce: 'n', challenge: 'c' }
    await expect(d.chatGptBegin(pkce)).rejects.toThrow('ChatGPT sign-in needs the desktop app')
    const code = { code: 'c', clientId: null, redirectUri: 'r', verifier: 'v', nonce: 'n' }
    await expect(d.chatGptExchange(code)).rejects.toThrow('ChatGPT sign-in needs the desktop app')
    await expect(d.chatGptAccessToken()).resolves.toBeNull()
    await expect(d.chatGptSignOut()).resolves.toBeNull()
    await expect(d.openChatGptUsage()).resolves.toBeUndefined()
    await expect(d.openClaudeSetup()).resolves.toBeUndefined()
    await expect(d.claudeProbe()).resolves.toEqual({
      installed: false,
      path: null,
      version: null,
      supported: false,
      loggedIn: false,
      authMethod: null,
    })
    await expect(d.claudeStart('m', 'v', false)).rejects.toThrow(
      'Claude Code needs the desktop app'
    )
    await expect(d.claudeSend('1', 'hi')).rejects.toThrow('Claude Code needs the desktop app')
    await expect(d.claudeStop('1')).resolves.toBeUndefined()
    /* the listeners add nothing, and their removals are there to call */
    d.registerCloseFlush(
      () => true,
      async () => {}
    )
    for (const on of [d.onBrainEndpoint, d.onBrainStatus, d.onUpdateReady, d.onTrayAction])
      on(() => {})
    d.onShellTick(() => {})
    for (const off of [
      d.onMcpRequest(() => {}),
      d.onClaudeLine(() => {}),
      d.onClaudeExit(() => {}),
      d.installLinkHook(),
    ])
      off()
    await expect(d.desktopShellReady()).resolves.toBe(true)
    expect(chunk.loads).toBe(0)
  })

  it('a web start hydrates with the chunk never asked for', async () => {
    const { useMew }: Store = await import('../store')
    await useMew.getState().hydrate()
    expect(useMew.getState().hydrated).toBe(true)
    expect(chunk.loads).toBe(0)
  })
})

describe('PERF 6 — the desktop calls, cold, inside the shell', () => {
  it('a desktop start loads them once, and hydrate has them in', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    /* the brain outbox hooks the close too, when it boots; its chunk loads
       in real time beside hydrate, so which lands first is a race. It is
       held here until the store's own close flush is counted */
    let outboxIn = () => {}
    const outboxHeld = new Promise<void>((resolve) => (outboxIn = resolve))
    vi.doMock('../brainOutbox', async (importOriginal) => {
      await outboxHeld
      return importOriginal()
    })
    const { useMew }: Store = await import('../store')
    const d: Desktop = await import('../../adapters/desktop')
    await useMew.getState().hydrate()
    /* the close flush (store creation), the tray, the sidecar, the hotkey,
       the backup check and hydrate's own wait all asked: one load */
    expect(chunk.loads).toBe(1)
    /* asked before the chunk was in, added once it arrived */
    expect(shell.closeHandlers).toHaveLength(1)
    /* the outbox's, once its chunk is in: the shell's is in, so it is added */
    outboxIn()
    await vi.waitFor(() => expect(shell.closeHandlers).toHaveLength(2))
    expect([...shell.listeners.keys()]).toEqual(
      expect.arrayContaining(['mew://update-ready', 'mew://tick', 'mew://tray'])
    )
    expect(shell.invokes).toContain('set_capture_hotkey')
    /* in: a listener asked for now is added in the same turn */
    const off = d.onClaudeLine(() => {})
    expect(shell.listeners.has('mew://claude-line')).toBe(true)
    off()
    await settle() // the shell hands back its removal once the listen settles
    expect(shell.listeners.has('mew://claude-line')).toBe(false)
    expect(useMew.getState().chat.some((m) => m.body === NOT_LOADED.desktop)).toBe(false)
  })

  it('asks that arrive while the chunk loads are answered after it, on one load', async () => {
    const shell = fakeShell({ [BACKUP]: THEIR_WEEK })
    vi.stubGlobal('window', shell.win)
    const d: Desktop = await import('../../adapters/desktop')
    const tray: string[] = []
    const read = d.readBackup()
    const has = d.hasBackup()
    d.onTrayAction((action) => tray.push(action))
    /* a listener removed before the chunk arrives is never added */
    d.onClaudeExit(() => {})()
    expect(await read).toBe(THEIR_WEEK)
    expect(await has).toBe(true)
    expect(chunk.loads).toBe(1)
    shell.listeners.get('mew://tray')!({ payload: 'quick-capture' })
    expect(tray).toEqual(['quick-capture'])
    expect(shell.listeners.has('mew://claude-exit')).toBe(false)
  })

  it('a chunk that did not arrive: each call answers as a refused shell, and the next ask loads it', async () => {
    const shell = fakeShell({ [BACKUP]: THEIR_WEEK })
    vi.stubGlobal('window', shell.win)
    const d: Desktop = await import('../../adapters/desktop')
    chunk.failing = true
    await expect(d.desktopShellReady()).resolves.toBe(false)
    /* every call, by the harness's table (SHELL_MISSING, which store tests
       build their missing shell from): the disk answers as one that did not
       answer (nothing written or read, and a backup that may be there, so a
       caller keeps it); a call that passes the shell's error on rejects with
       the reload line, and so does a read whose empty answer would mean
       "there is none" (a way back gone), so the caller keeps what it holds */
    for (const [name, { args, answer }] of Object.entries(SHELL_MISSING)) {
      const asked = (d[name as keyof Desktop] as (...a: unknown[]) => Promise<unknown>)(...args)
      if (answer === 'reload') await expect(asked, name).rejects.toThrow(NOT_LOADED.desktop)
      else await expect(asked, name).resolves.toEqual(answer)
    }
    await expect(d.readRestoreSnapshot('put-back')).rejects.toThrow(NOT_LOADED.desktop)
    /* the table names every call and every hook the facade has */
    const helpers = [
      'isTauri',
      'backupPath',
      'safetyBackupPath',
      'restoreSnapshotPath',
      'desktopShellReady',
      'desktopShellLoaded',
    ]
    const fns = Object.keys(d).filter((k) => typeof d[k as keyof Desktop] === 'function')
    expect(fns.filter((k) => !helpers.includes(k)).sort()).toEqual(
      [...Object.keys(SHELL_MISSING), ...SHELL_HOOKS].sort()
    )
    expect(NOT_LOADED.desktop).not.toMatch(NEGATION)
    expect(shell.written).toEqual([])
    expect(shell.invokes).toEqual([])
    expect(shell.disk.get(BACKUP)).toBe(THEIR_WEEK)
    /* the loader forgets each failure: the next ask loads it */
    const asked = chunk.loads
    chunk.failing = false
    await expect(d.readBackup()).resolves.toBe(THEIR_WEEK)
    expect(chunk.loads).toBe(asked + 1)
  })

  it('a listener asked for while the chunk did not arrive is added when a later call brings it; one removed before then is not', async () => {
    const shell = fakeShell({ [BACKUP]: THEIR_WEEK })
    vi.stubGlobal('window', shell.win)
    const d: Desktop = await import('../../adapters/desktop')
    chunk.failing = true
    const tray: string[] = []
    d.onTrayAction((action) => tray.push(action))
    const offExit = d.onClaudeExit(() => {})
    await expect(d.desktopShellReady()).resolves.toBe(false)
    expect(shell.listeners.size).toBe(0)
    offExit()
    /* any later call's load brings them in */
    chunk.failing = false
    await expect(d.readBackup()).resolves.toBe(THEIR_WEEK)
    await settle()
    expect(shell.listeners.has('mew://claude-exit')).toBe(false)
    shell.listeners.get('mew://tray')!({ payload: 'quick-capture' })
    expect(tray).toEqual(['quick-capture'])
    /* added once: a further load adds nothing twice */
    await expect(d.hasBackup()).resolves.toBe(true)
    expect([...shell.listeners.keys()].filter((k) => k === 'mew://tray')).toHaveLength(1)
  })

  it("the restore offer's taps, without them: the reload line, the offer open as it is, the file untried; once they load, the same tap acts", async () => {
    const backup = JSON.stringify({ blocks: [], captures: [], chat: [], memory: [] })
    const shell = fakeShell({ [BACKUP]: backup })
    vi.stubGlobal('window', shell.win)
    const offer = (id: string, retry: boolean) => ({
      id,
      role: 'nudge',
      body: retry
        ? 'Documents/MEW/mew-backup.json did not open just now; I try it again at the next start.'
        : 'found a backup from earlier in Documents/MEW — want me to bring it back?',
      ts: AT.getTime() - 60_000,
      nudgeType: 'restore',
      nudgeLabel: 'backup found',
      actions: retry
        ? [{ id: 'retry', label: 'try again now', kind: 'primary' }]
        : [
            { id: 'accept', label: 'bring it back', kind: 'primary' },
            { id: 'decline', label: 'start fresh', kind: 'secondary' },
          ],
    })
    fakeDb.chat.set('retry-offer', offer('retry-offer', true))
    fakeDb.chat.set('restore-offer', {
      ...offer('restore-offer', false),
      ts: AT.getTime() - 30_000,
    })
    chunk.failing = true
    const { useMew }: Store = await import('../store')
    await useMew.getState().hydrate()
    const chat = () => useMew.getState().chat
    const open = (id: string) => !chat().find((m) => m.id === id)?.resolved
    for (const [id, action] of [
      ['restore-offer', 'accept'],
      ['retry-offer', 'retry'],
    ]) {
      const loads = chunk.loads
      useMew.getState().nudgeAction(id, action)
      await vi.waitFor(() => expect(chunk.loads).toBeGreaterThan(loads))
      await settle()
      expect(open(id), id).toBe(true)
      expect(chat().at(-1)?.body, id).toBe(NOT_LOADED.desktop)
      expect(chat().filter((m) => /did not open just now, so/.test(m.body))).toEqual([])
    }
    expect(shell.written).toEqual([])
    expect(shell.disk.get(BACKUP)).toBe(backup)
    /* the desktop side arrives with the next tap: the file is read and restored */
    chunk.failing = false
    useMew.getState().nudgeAction('restore-offer', 'accept')
    await vi.waitFor(() => expect(chat().at(-1)?.body).toMatch(/^Restored/))
    expect(open('restore-offer')).toBe(false)
  })

  it('a desktop start without them: the reload line with the chip, the backup on disk held as it is, and the next start offers it', async () => {
    const shell = fakeShell({ [BACKUP]: THEIR_WEEK })
    vi.stubGlobal('window', shell.win)
    chunk.failing = true
    let { useMew }: Store = await import('../store')
    await useMew.getState().hydrate()
    /* the seed is here (its own chunk), and the backup check holds the disk */
    await vi.waitFor(() => expect(useMew.getState().settings.backupHold).toBe('keep'))
    const lines = () => useMew.getState().chat.filter((m) => m.body === NOT_LOADED.desktop)
    expect(lines()).toHaveLength(1)
    const [offer] = lines()
    expect(offer.body).toMatch(/one reload away: reloading MEW brings it/)
    expect(offer.body).not.toMatch(NEGATION)
    expect(offer).toMatchObject({ role: 'nudge', nudgeType: 'reload' })
    expect(offer.actions).toEqual([{ id: 'reload', label: 'reload MEW', kind: 'primary' }])
    /* nothing is claimed about the file, and nothing is written over it */
    expect(useMew.getState().chat.some((m) => m.nudgeType === 'restore')).toBe(false)
    expect(shell.written).toEqual([])
    expect(shell.closeHandlers).toHaveLength(0)

    /* the chip reloads MEW once the writes are in */
    const reload = vi.fn()
    vi.stubGlobal('location', { reload })
    useMew.getState().nudgeAction(offer.id, 'reload')
    await writesSettled()
    expect(reload).toHaveBeenCalledTimes(1)

    /* the reload: the chunk arrives, the held backup is kept under a dated
       name and offered (DS-1's way for a backup that did not open) */
    chunk.failing = false
    vi.resetModules()
    vi.doMock('../../adapters/desktopShell', countedChunk)
    ;({ useMew } = await import('../store'))
    await useMew.getState().hydrate()
    await vi.waitFor(() =>
      expect(useMew.getState().chat.at(-1)?.body).toMatch(/^Your earlier backup is kept as /)
    )
    expect(useMew.getState().settings.backupHold).toBeUndefined()
    expect(shell.disk.get(BACKUP)).toBe(THEIR_WEEK)
    expect([...shell.disk.values()].filter((v) => v === THEIR_WEEK)).toHaveLength(2)
  })
})
