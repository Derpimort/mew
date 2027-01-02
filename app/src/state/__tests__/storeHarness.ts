/* The store-test harness, in one place. Fifty-five test files carry a copy of
   this, each spending 170–275 lines before its first `describe`, and pruning
   those copies down to what a new file actually uses has cost this crew four
   cycles: unused imports and helpers failing tsc seven minutes into a chain
   (twice), a regex prune that swallowed a neighbouring `beforeEach`, and a
   leftover bare `JSON.stringify(...)` at module scope that RAN AT IMPORT and
   passed tsc, eslint and prettier because a bare call is not an "unused
   expression". The cause is copying; this removes the cause.

   WHY THE `vi.mock` CALLS STAY IN THE TEST FILE. Vitest hoists `vi.mock` above
   the imports of the file that CALLS it, so a mock registered inside a shared
   module would race the test file's own `import { useMew } from '../store'`.
   Keeping the five calls in each file is five lines that are always identical
   and always correct; their FACTORIES come from here, so the ~150 lines of fake
   surface behind them do not. Each call wraps its factory in an arrow, for the
   reason spelled out below — that arrow is not style.

   Usage, the whole preamble a new store test needs:

     import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
     import { fakeDb, storageMock, desktopMock, notifyMock, brainMock,
              aiAdapterMock, scriptedModel, freshStore, settle } from './storeHarness'

     vi.mock('../../adapters/storage', () => storageMock())
     vi.mock('../../adapters/desktop', () => desktopMock())
     vi.mock('../../adapters/notify', () => notifyMock())
     vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
     vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

     import { useMew } from '../store'

   THE ARROW IS LOAD-BEARING. `vi.mock('…', storageMock)` — passing the imported
   binding directly — throws `Cannot access '__vi_import_0__' before
   initialization`, because hoisting evaluates the ARGUMENT above the import that
   defines it. Wrapping it in `() => storageMock()` defers the read to when the
   mocked module is first imported, which is after every import has run. I wrote
   the wrong form first and the suite told me immediately, which is the good
   version of this mistake.

   Nothing here is vitest-global-dependent, so a file can still keep its own
   fixtures, its own clock and its own `beforeEach` — this replaces the copied
   plumbing, not the test's own setup. */

import { afterEach, beforeEach, vi } from 'vitest'
import { chatOrder, type StoragePort } from '../../adapters/storage-port'
import { dayKey } from '../../domain/time'
import { isSeedRow, SEED_ROW } from '../../domain/seedRow'
import { NOT_LOADED } from '../firstUse'
import type { Block, ChatMessage, MemoryEvent, Settings } from '../../domain/types'
import type { ToolExecutor } from '../../adapters/model/types'

/* ── a relaunch's timers (task 128) ─────────────────────────────────── */

/** Clear every pending timer and keep the test's own clock: the way a
    relaunch in a store test drops the last launch's timers. vitest's
    `vi.clearAllTimers()` alone also puts the fake clock back to the moment
    fake timers were installed, which is the REAL now, so the launch after it
    hydrated on the real date: once the real clock in CI (UTC) passed the
    morning brief's 08:30, the boot tick posted a brief stamped with it and
    eight tests failed. clock-guard.test.ts keeps raw `vi.clearAllTimers()`
    to the after-hooks, where no launch follows. */
export function clearTimersKeepClock(): void {
  const now = Date.now()
  vi.clearAllTimers()
  vi.setSystemTime(now)
  if (Date.now() !== now) throw new Error('a relaunch lost the test clock')
}

/** Task 134: a store suite on real timers boots at the suite clock. Each
    test fakes Date alone, from the suite clock (vitest.config.ts
    fakeTimers.now, TEST_NOW in testClock.ts), moving with real time, so its
    timers, the database and its waits stay real and its day and hour are the
    same in every zone and at every hour. Call it at the top of the file, above
    the hooks that build a profile or start the store; a date a suite builds
    at import is TEST_NOW's. */
export function suiteClockPerTest(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true })
  })
  afterEach(() => {
    vi.useRealTimers()
  })
}

/* ── a store left running by an earlier test (task 275) ──────────────── */

/* A file that starts the app's modules fresh (vi.resetModules) over the real
   storage leaves each start's store running when its test ends, and deletes
   'mew' before the next test. The delete closes that store's copy, and its
   port takes the close for a copy cleared under a running app (DATA-SAFETY
   M6): the store puts its whole screen back into the NEXT test's database,
   where a start can take those rows for its own (a first start in
   landing-settings.test.ts read 26 such put-backs). The fence lets a store
   put back only while the test that started it runs, so a clear inside a
   test (the M6 rows) still puts back. The port still warns that its copy
   was cleared: it sees the close before the fence. The test number lives on
   globalThis, so every copy of this module reads the same one. */
const fence = ((globalThis as { __mewStoreFence?: { test: number } }).__mewStoreFence ??= {
  test: 0,
})

/** Number the file's tests. Call it at the top of the file, above the
    `beforeEach` that deletes 'mew', so a test has its number before the
    delete closes the earlier tests' copies. */
export function fencePerTest(): void {
  beforeEach(() => {
    fence.test++
  })
}

/** `port`, whose put-back runs only in the test that made it. */
export function fenceLost<P extends Pick<StoragePort, 'onLost'>>(port: P): P {
  const mine = fence.test
  return {
    ...port,
    onLost: (handler: () => void) => port.onLost?.(() => mine === fence.test && handler()),
  }
}

/** After a start's vi.resetModules(): the store it imports next gets the
    real storage, fenced. A file that mocks the storage itself fences its
    port with `fenceLost` instead. */
export function fenceStorage(): void {
  vi.doMock('../../adapters/storage', async (real) => {
    const mod = await real<typeof import('../../adapters/storage')>()
    return { ...mod, createDexieStorage: () => fenceLost(mod.createDexieStorage()) }
  })
}

/* ── the in-memory database every store test writes through ────────── */

export const fakeDb = {
  blocks: new Map<string, unknown>(),
  captures: new Map<string, unknown>(),
  chat: new Map<string, unknown>(),
  memory: new Map<string, unknown>(),
  settings: null as Settings | null,
  chatAsc(): ChatMessage[] {
    return ([...this.chat.values()] as ChatMessage[]).sort(chatOrder)
  },
  reset() {
    this.blocks.clear()
    this.captures.clear()
    this.chat.clear()
    this.memory.clear()
    this.settings = null
  },
}

/* ── the five adapter factories, byte-for-byte what the copies carry ── */

export const storageMock = () => ({
  createDexieStorage: () => ({
    load: async () => ({
      blocks: [...fakeDb.blocks.values()],
      captures: [...fakeDb.captures.values()],
      chat: fakeDb.chatAsc(),
      memory: [...fakeDb.memory.values()],
      settings: fakeDb.settings,
    }),
    putBlocks: async (bs: { id: string }[]) => bs.forEach((b) => fakeDb.blocks.set(b.id, b)),
    deleteBlocks: async (ids: string[]) => ids.forEach((i) => fakeDb.blocks.delete(i)),
    putCaptures: async (cs: { id: string }[]) => cs.forEach((c) => fakeDb.captures.set(c.id, c)),
    deleteCaptures: async (ids: string[]) => ids.forEach((i) => fakeDb.captures.delete(i)),
    putChat: async (ms: { id: string }[]) => ms.forEach((m) => fakeDb.chat.set(m.id, m)),
    countChat: async () => fakeDb.chat.size,
    loadChatBefore: async () => [],
    loadChatOlderThan: async () => [],
    deleteChat: async (ids: string[]) => ids.forEach((i) => fakeDb.chat.delete(i)),
    putMemory: async (es: { id: string }[]) => es.forEach((e) => fakeDb.memory.set(e.id, e)),
    deleteMemory: async (ids: string[]) => ids.forEach((i) => fakeDb.memory.delete(i)),
    putSettings: async (s: Settings) => {
      fakeDb.settings = s
    },
    loadSyncMap: async () => [],
    saveSyncMap: async () => {},
    deleteSyncForCalendar: async () => {},
    exportJson: async () => '{}',
    importJson: async () => {},
    getAuditLog: async () => [],
    wipe: async () => fakeDb.reset(),
  }),
})

export const desktopMock = () => ({
  isTauri: () => false,
  readBackup: async () => null,
  latestBackupDate: async () => null,
  writeBackup: async () => {},
  registerCloseFlush: () => {},
  backupPath: () => '',
  safetyBackupPath: () => '',
  /* a plain browser: no disk to keep the copy from before the move on */
  writeSafetyBackup: async () => null,
  restoreSnapshotPath: () => '',
  writeRestoreSnapshot: async () => null,
  readRestoreSnapshot: async () => null,
  /* task 109: no held copy is kept or offered */
  keepHeldCopy: async () => null,
  heldCopies: async () => [],
  endHeldCopy: async () => null,
  openBackupFolder: async () => {},
  onUpdateReady: () => {},
  applyUpdate: async () => {},
  brainEndpoint: async () => null,
  brainStatus: async () => null,
  shellVersion: async () => null,
  onBrainEndpoint: () => {},
  onBrainStatus: () => {},
  onShellTick: () => {},
  onTrayAction: () => {},
  updateTray: async () => {},
  /* the capture shortcut a desktop start registers (hydrate), taken */
  setCaptureHotkey: async () => true,
  /* the shell's calls are in (PERF 6; lazy-desktop.test.ts covers their load) */
  desktopShellReady: async () => true,
  desktopShellLoaded: () => true,
})

/* PERF 6: each desktop call's answer when MEW's desktop side did not load
   (adapters/desktop.ts's `missing`), with the arguments a test calls it with.
   'reload' rejects with NOT_LOADED.desktop. lazy-desktop.test.ts pins every
   row against the facade itself and checks the table names every call, so a
   store test that builds its missing shell from it (desktopShellOut) sees the
   whole of it. */
export const SHELL_MISSING: Record<string, { args: unknown[]; answer: unknown }> = {
  writeBackup: { args: ['{}'], answer: false },
  writeSafetyBackup: { args: [async () => '{}'], answer: false },
  writeRestoreSnapshot: { args: ['{}'], answer: false },
  readRestoreSnapshot: { args: [], answer: 'reload' },
  keepBackup: { args: ['{}'], answer: null },
  hasBackup: { args: [], answer: true },
  readBackup: { args: [], answer: null },
  keepHeldCopy: { args: ['{}'], answer: null },
  heldCopies: { args: [], answer: [] },
  endHeldCopy: { args: ['mew-backup-held-2026-07-01.json'], answer: null },
  latestBackupDate: { args: [], answer: null },
  openBackupFolder: { args: [], answer: undefined },
  /* task 307: the copy the shell saves, and the folder it shows */
  saveBackupCopy: { args: ['mew-backup-2026-07-01.json', '{}'], answer: 'reload' },
  revealSavedCopy: { args: ['mew-backup-2026-07-01.json'], answer: 'reload' },
  focusMainWindow: { args: [], answer: undefined },
  oauthLoopback: { args: ['st', () => 'https://example.org'], answer: 'reload' },
  brainEndpoint: { args: [], answer: null },
  brainStatus: { args: [], answer: null },
  shellVersion: { args: [], answer: null },
  applyUpdate: { args: [], answer: 'reload' },
  setCaptureHotkey: { args: ['CmdOrCtrl+Shift+Space'], answer: true },
  updateTray: { args: ['idle', 'MEW'], answer: undefined },
  setMcpServerEnabled: { args: [true], answer: null },
  mcpRespond: { args: ['1', { status: 200, body: '' }], answer: 'reload' },
  chatGptStatus: { args: [], answer: 'reload' },
  chatGptBegin: {
    args: [{ redirectUri: 'r', stateValue: 's', nonce: 'n', challenge: 'c' }],
    answer: 'reload',
  },
  chatGptExchange: {
    args: [{ code: 'c', clientId: null, redirectUri: 'r', verifier: 'v', nonce: 'n' }],
    answer: 'reload',
  },
  chatGptAccessToken: { args: [], answer: 'reload' },
  chatGptSignOut: { args: [], answer: 'reload' },
  openChatGptUsage: { args: [], answer: 'reload' },
  openClaudeSetup: { args: [], answer: 'reload' },
  claudeProbe: { args: [], answer: 'reload' },
  claudeStart: { args: ['m', 'v', false], answer: 'reload' },
  claudeSend: { args: ['1', 'hi'], answer: 'reload' },
  claudeStop: { args: ['1'], answer: 'reload' },
}

/* the hooks: with the desktop side out, each waits for a later load and
   nothing is added now */
export const SHELL_HOOKS = [
  'registerCloseFlush',
  'onBrainEndpoint',
  'onBrainStatus',
  'onUpdateReady',
  'onTrayAction',
  'onShellTick',
  'onMcpRequest',
  'installLinkHook',
  'onClaudeLine',
  'onClaudeExit',
]

/** A desktop mock whose shell can be out: while `out()` holds, every call
    answers its SHELL_MISSING row, every hook adds nothing, and the shell
    reads as unloaded; otherwise each answers as `disk` does. */
export function desktopShellOut<T extends Record<string, unknown>>(disk: T, out: () => boolean): T {
  type Fn = (...args: unknown[]) => unknown
  const own = (name: string) => disk[name] as Fn | undefined
  const unmocked = (name: string) => () => {
    throw new Error(`${name} is not in this test's desktop mock`)
  }
  const shell: Record<string, unknown> = { ...disk }
  for (const [name, { answer }] of Object.entries(SHELL_MISSING)) {
    const inner = own(name) ?? unmocked(name)
    shell[name] = (...args: unknown[]) =>
      !out()
        ? inner(...args)
        : answer === 'reload'
          ? Promise.reject(new Error(NOT_LOADED.desktop))
          : Promise.resolve(answer)
  }
  for (const name of SHELL_HOOKS) {
    const inner = own(name) ?? unmocked(name)
    shell[name] = (...args: unknown[]) => (out() ? () => {} : inner(...args))
  }
  shell.desktopShellReady = async () => !out()
  shell.desktopShellLoaded = () => !out()
  return shell as T
}

export const notifyMock = () => {
  const stub = () => ({ mirror: () => {} })
  return { createNotifier: stub, createBrowserNotifier: stub }
}

export const brainMock = () => ({
  createGbrainHttp: () => ({
    /* the port answers whether the page landed (task 147) */
    ingest: async () => true,
    recall: async () => [],
    health: async () => false,
    listPrefs: async () => [],
    links: async () => [],
  }),
})

/* A scripted local model. Provider 'ollama' (modelLocation:'local') runs the
   keyed path and hands the turn the REAL executor; any other provider throws
   offline so the keyless floor answers. Nothing touches the network. */
export const scriptedModel = {
  chunks: [] as string[],
  midTurn: null as null | ((exec: ToolExecutor) => void | Promise<void>),
  /** after the last chunk, before the turn ends: a row reads the store mid-turn */
  end: null as null | (() => void | Promise<void>),
  ctxToday: null as string | null,
  reset() {
    this.chunks = []
    this.midTurn = null
    this.end = null
    this.ctxToday = null
  },
}

export const aiAdapterMock = () => ({
  createAiAdapter: (spec: { provider: string }) => ({
    id: spec.provider,
    async *converse(_thread: unknown, ctx: { todayKey: string }, exec: ToolExecutor) {
      if (spec.provider !== 'ollama') throw Object.assign(new Error('offline'), { statusCode: 503 })
      scriptedModel.ctxToday = ctx.todayKey
      const [first, ...rest] = scriptedModel.chunks
      if (first) yield first
      await scriptedModel.midTurn?.(exec)
      for (const c of rest) yield c
      await scriptedModel.end?.()
    },
  }),
})

/** Task 108: a seeded profile made the owner's, as one they have lived in.
    The sample week's history carries their own ids, and the week no longer
    reads as the untouched seed: DS-1's print goes, as the first backup after
    the owner's change lets it go. The sample week itself never reaches a
    brain, so a test of what a brain hears from history starts here. Its rows
    keep the seed's exact shape, which task 185's start pass knows as
    2026.9.0's sample history, so the profile carries the owner's word to
    send that history too (`sampleSent`, as after "send them too"). `db` is
    the suite's in-memory database, which the next start reads. */
export function ownersWeek(
  useMew: {
    getState: () => { memory: MemoryEvent[]; settings: Settings }
    /* METHOD syntax, as freshStore's: bivariant, so the real store fits */
    setState(s: { memory: MemoryEvent[]; settings: Settings }): void
  },
  db: { memory: Map<string, unknown>; settings: Settings | null }
): void {
  const { memory, settings } = useMew.getState()
  const own = memory.map((e) =>
    isSeedRow(e) ? { ...e, id: `own-${e.id.slice(SEED_ROW.length)}` } : e
  )
  db.memory.clear()
  for (const e of own) db.memory.set(e.id, e)
  const { seedPrint: _print, ...rest } = settings
  const theirs: Settings = { ...rest, sampleSent: true }
  db.settings = theirs
  useMew.setState({ memory: own, settings: theirs })
}

/* ── what a test does with the store, rather than to the adapters ──── */

/** One store, hydrated from exactly `blocks` at exactly `at`. `settings` patches
    the pristine defaults (e.g. `{ modelLocation: 'local' }` for the keyed path,
    `{ sustenance: 'off' }` when seeded meals would clutter the fixture). The
    store module is passed in because the test file owns the import order that
    makes its own `vi.mock` calls land first. */
export async function freshStore(
  useMew: {
    getState: () => {
      hydrate: () => Promise<void>
      settings: Settings
    }
    /* METHOD syntax on purpose, not property syntax. As a property this is
       checked strictly (strictFunctionTypes) and zustand's own overloaded
       setState — whose parameter is Partial<MewState>, narrower than unknown —
       is not assignable to it, so `freshStore(useMew, …)` fails tsc at every
       call site. Declared as a method it is bivariant and accepts the real
       store. Found by being its first caller: this helper shipped with none,
       so the signature had never met its subject (#176). */
    setState(s: unknown, replace: true): void
  },
  opts: {
    at: Date
    blocks?: Block[]
    memory?: { id: string }[]
    settings?: Partial<Settings>
    pristine: { settings: Settings }
  }
): Promise<void> {
  const { at, blocks = [], memory = [], settings = {}, pristine } = opts
  fakeDb.reset()
  blocks.forEach((b) => fakeDb.blocks.set(b.id, b))
  memory.forEach((e) => fakeDb.memory.set(e.id, e))
  fakeDb.settings = { ...pristine.settings, ...settings }
  /* the PRODUCT's dayKey, not a copy of it (#169 review). The first draft
     inlined the same template string — agreeing today and bound to nothing, so a
     timezone fix in domain/time would leave this harness minting the old string
     and 55 migrated tests would set lastTickDay to a value the product never
     produces: green tests describing a world that no longer exists. A module
     written to remove a copy shipping a copy is the same argument turned on
     itself, and the copies it replaces all import this function. */
  useMew.setState(
    { ...pristine, lastTickDay: dayKey(at), nowMs: at.getTime(), lastActivityMs: at.getTime() },
    true
  )
  await useMew.getState().hydrate()
}

/** Let the store's queued work land: a microtask, the 1ms timer the turn uses,
    then another microtask. Every copy of this in the tree is identical. */
export async function settle(advance: (ms: number) => void): Promise<void> {
  await Promise.resolve()
  advance(1)
  await Promise.resolve()
}
