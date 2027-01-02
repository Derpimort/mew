/* Desktop (Tauri) adapter — with desktopShell.ts, the ONLY files in app/ that
   know the shell exists. This file is the eager half (PERF 6): the shell
   check, the paths and ports the web shows too, and one entry per shell call.
   Inside the shell each entry calls its function in desktopShell.ts, a chunk
   that loads at boot (hydrate waits for it with its other boot chunks). In a
   plain browser each entry answers as it always has (a cheap no-op, null, or
   the error that says the call needs the desktop app) and the chunk is never
   fetched. */

import { firstUse, NOT_LOADED } from '../state/firstUse'

export type {
  AgentProbe,
  BrainEndpoint,
  ChatGptAccessToken,
  ChatGptAccount,
  ChatGptSignOutResult,
  ClaudeExit,
  ClaudeInstall,
  ClaudeInstallKind,
  ClaudeLine,
  ClaudeOtherInstall,
  ClaudePlanRoute,
  ClaudeSession,
  LinkClick,
  LinkReport,
  McpEndpoint,
  SavedCopy,
  TrayAction,
  TrayDot,
} from './desktopShell'

type ShellWindow = { __TAURI_INTERNALS__?: unknown }

export function isTauri(): boolean {
  const w = typeof window === 'undefined' ? null : (window as unknown as ShellWindow)
  return !!w && '__TAURI_INTERNALS__' in w
}

/** Where backups live, for display — real writes resolve via the shell.
    With a file name, where that file in the folder is. */
export function backupPath(file = 'mew-backup.json'): string {
  return `Documents/MEW/${file}`
}

/** Where the copy kept from before the brain move lives, for display. */
export function safetyBackupPath(): string {
  return 'Documents/MEW/mew-backup-before-brain.json'
}

/** MEMORY S6b: the local copy as it was just before a restore, so one tap
    puts it back, and the one just before a put-back, so what the put-back
    sets aside stays within reach. Each is one undated file that the next of
    its kind replaces, so the rotation never prunes it. Task 197: 'earlier'
    is the copy from before an earlier restore whose way back was still
    offered when a later restore came (store.ts keepEarlier). */
export type Snapshot = 'restore' | 'put-back' | 'earlier'
export const SNAPSHOT_FILE: Record<Snapshot, string> = {
  restore: 'mew-backup-before-restore.json',
  'put-back': 'mew-backup-before-put-back.json',
  earlier: 'mew-backup-before-earlier-restore.json',
}

/** Where that copy lives, for display. */
export function restoreSnapshotPath(which: Snapshot = 'restore'): string {
  return `Documents/MEW/${SNAPSHOT_FILE[which]}`
}

/* Fixed candidate ports, not random: Google Web clients demand an EXACT
   redirect-URI match (and Desktop clients reject the implicit grant the
   adapter depends on), so the ports must be knowable in advance — the
   matching http://localhost:<port> URIs are documented in desktop/README.md. */
export const OAUTH_PORTS = [17893, 17894, 17895]

/** Claude Code's own install page, the setup link on its Settings card. */
export const CLAUDE_SETUP_URL = 'https://code.claude.com/docs/en/setup'

/** ChatGPT's usage page, where the plan card's Manage usage tap goes. */
export const CHATGPT_USAGE_URL = 'https://chatgpt.com/settings/usage'

/* ── the shell's calls, loaded inside the shell only ──────────────────── */

type Shell = typeof import('./desktopShell')

const shellChunk = firstUse(() => import('./desktopShell'), 'writeBackup')

/* listeners asked for while the chunk was not in: each is added when a
   load brings it, whichever call's load that is (lost otherwise until a
   reload, with every call working again) */
const waiting = new Set<(m: Shell) => void>()

function loadShell(): Promise<Shell | null> {
  return shellChunk.load().then((m) => {
    if (m) {
      for (const add of [...waiting]) add(m)
      waiting.clear()
    }
    return m
  })
}

/** Whether the shell's calls are in: hydrate waits for this inside the shell,
    so the tray, the close flush and the backups find them at boot. True in a
    plain browser, which needs none of them. */
export async function desktopShellReady(): Promise<boolean> {
  return !isTauri() || (await loadShell()) !== null
}

/** The same, answered now: a tap that reads the disk asks this first, so it
    never takes a chunk still on its way for a file that did not open. */
export function desktopShellLoaded(): boolean {
  return !isTauri() || shellChunk.ready() !== null
}

/** An answer that is an error: the call rejects with this message. */
class Refusal {
  message: string
  constructor(message: string) {
    this.message = message
  }
}

const RELOAD = new Refusal(NOT_LOADED.desktop)

const answer = <R>(a: R | Refusal): Promise<R> =>
  a instanceof Refusal ? Promise.reject(new Error(a.message)) : Promise.resolve(a)

type Calls = {
  [K in keyof Shell]: Shell[K] extends (...args: never[]) => Promise<unknown> ? K : never
}[keyof Shell]
type Answer<K extends keyof Shell> = Shell[K] extends (...args: never[]) => Promise<infer R>
  ? R
  : never

/** One shell call. Inside the shell it is desktopShell.ts's own function,
    called in the same turn once the chunk is in. In a plain browser it
    answers `web` and fetches nothing. When the chunk did not arrive it
    answers `missing`: what the call answers when the shell refuses it (a
    backup that did not write, a folder that did not read), so each caller's
    own fallback holds, and a call that passes the shell's error on rejects
    with the reload line. The next call asks for the chunk again. */
function call<K extends Calls>(
  name: K,
  web: Answer<K> | Refusal,
  missing: Answer<K> | Refusal
): Shell[K] {
  type Fn = (...args: unknown[]) => Promise<Answer<K>>
  return ((...args: unknown[]) => {
    if (!isTauri()) return answer(web)
    const ready = shellChunk.ready()
    if (ready) return (ready[name] as Fn)(...args)
    return loadShell().then((m) => (m ? (m[name] as Fn)(...args) : answer(missing)))
  }) as Shell[K]
}

type Hooks =
  | 'registerCloseFlush'
  | 'onBrainEndpoint'
  | 'onBrainStatus'
  | 'onUpdateReady'
  | 'onTrayAction'
  | 'onShellTick'
  | 'onMcpRequest'
  | 'installLinkHook'
  | 'onClaudeLine'
  | 'onClaudeExit'

/** One listener the shell calls back. Inside the shell it is added in the
    same turn once the chunk is in, else when the chunk arrives: at boot, or
    with any later call's load when boot's did not bring it. The removal a
    hook returns holds either way. In a plain browser nothing is added. */
function hook<K extends Hooks>(name: K): Shell[K] {
  type Fn = (...args: unknown[]) => (() => void) | void
  return ((...args: unknown[]) => {
    if (!isTauri()) return () => {}
    let off: (() => void) | void
    let removed = false
    const add = (m: Shell | null) => {
      if (m && !removed) off = (m[name] as Fn)(...args)
    }
    const ready = shellChunk.ready()
    if (ready) add(ready)
    else {
      waiting.add(add)
      void loadShell()
    }
    return () => {
      removed = true
      waiting.delete(add)
      off?.()
    }
  }) as Shell[K]
}

const CHATGPT = new Refusal('ChatGPT sign-in needs the desktop app')
const CLAUDE = new Refusal('Claude Code needs the desktop app')
const NO_CLAUDE = Object.freeze({
  installed: false,
  version: null,
  supported: false,
  loggedIn: false,
  authMethod: null,
})

/* backups: a missing chunk answers as a disk that did not answer — nothing
   written, nothing read, and a backup that may be there (hasBackup: yes), so
   a caller that keeps an existing backup keeps it. A read whose empty answer
   means "there is none" rejects with the reload line instead, so no caller
   lets go of what it holds (readRestoreSnapshot's null is "the way back is
   gone", and a copy that is there and does not open rejects too, task 141;
   readBackup's null is "did not open" beside hasBackup's yes) */
/* #291: a backup that did not write answers false, so the next change tries
   again (a dated write answers with the name it wrote) */
export const writeBackup = call('writeBackup', null, false)
export const writeSafetyBackup = call('writeSafetyBackup', null, false)
export const writeRestoreSnapshot = call('writeRestoreSnapshot', null, false)
export const readRestoreSnapshot = call('readRestoreSnapshot', null, RELOAD)
export const keepBackup = call('keepBackup', null, null)
export const hasBackup = call('hasBackup', false, true)
export const readBackup = call('readBackup', null, null)
/* task 109: the copy a reload's line keeps; a desktop side that is out
   keeps none and lists none, and the next start lists them again */
export const keepHeldCopy = call('keepHeldCopy', null, null)
export const heldCopies = call('heldCopies', [], [])
export const endHeldCopy = call('endHeldCopy', null, null)
export const latestBackupDate = call('latestBackupDate', null, null)
export const openBackupFolder = call('openBackupFolder', undefined, undefined)
/* task 307: a copy the owner asks for is written by the shell; the web keeps
   its own download (adapters/keepCopy.ts), so neither is asked there */
export const saveBackupCopy = call(
  'saveBackupCopy',
  new Refusal('a copy the shell writes needs the desktop app'),
  RELOAD
)
export const revealSavedCopy = call(
  'revealSavedCopy',
  new Refusal('showing a copy needs the desktop app'),
  RELOAD
)
export const registerCloseFlush = hook('registerCloseFlush')
export const focusMainWindow = call('focusMainWindow', undefined, undefined)

export const oauthLoopback = call(
  'oauthLoopback',
  new Refusal('sign-in via the system browser needs the desktop shell'),
  RELOAD
)

export const brainEndpoint = call('brainEndpoint', null, null)
export const onBrainEndpoint = hook('onBrainEndpoint')
export const onBrainStatus = hook('onBrainStatus')
export const brainStatus = call('brainStatus', null, null)
/* task 297: the version Settings names; the build's stands without it */
export const shellVersion = call('shellVersion', null, null)

export const onUpdateReady = hook('onUpdateReady')
export const applyUpdate = call(
  'applyUpdate',
  new Refusal('updates need the desktop shell'),
  RELOAD
)

export const onTrayAction = hook('onTrayAction')
export const onShellTick = hook('onShellTick')
/* a missing chunk is not a binding the OS refused, so it raises no collision
   flag; the reload line names it */
export const setCaptureHotkey = call('setCaptureHotkey', true, true)
export const updateTray = call('updateTray', undefined, undefined)

export const onMcpRequest = hook('onMcpRequest')
export const setMcpServerEnabled = call('setMcpServerEnabled', null, null)
export const mcpRespond = call('mcpRespond', undefined, RELOAD)

export const chatGptStatus = call('chatGptStatus', null, RELOAD)
export const chatGptBegin = call('chatGptBegin', CHATGPT, RELOAD)
export const chatGptExchange = call('chatGptExchange', CHATGPT, RELOAD)
export const chatGptAccessToken = call('chatGptAccessToken', null, RELOAD)
export const chatGptSignOut = call('chatGptSignOut', null, RELOAD)
export const openChatGptUsage = call('openChatGptUsage', undefined, RELOAD)
export const openClaudeSetup = call('openClaudeSetup', undefined, RELOAD)

/** The chat link hook (desktopShell.ts says which clicks it takes); in a
    browser tab a link opens in a new tab as usual. Returns its removal. */
export const installLinkHook = hook('installLinkHook')

export const claudeProbe = call('claudeProbe', NO_CLAUDE, RELOAD)
export const claudeStart = call('claudeStart', CLAUDE, RELOAD)
export const claudeSend = call('claudeSend', CLAUDE, RELOAD)
export const claudeStop = call('claudeStop', undefined, RELOAD)
export const onClaudeLine = hook('onClaudeLine')
export const onClaudeExit = hook('onClaudeExit')
