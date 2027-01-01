/* Scenario suite — whole user days simulated through the REAL store:
   seed → ticks → conversation → nudges → actions → memory. Adapters are
   faked (in-memory storage, captured notifications); the brain is the
   keyless rules floor, so every scenario is deterministic and offline. */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../domain/types'
import type { Block, ChatMessage, MemoryEvent, PrefPayload, Settings } from '../../domain/types'
import { addDaysKey, dayKey, uid, weekKey, weekKeys as domainWeekKeys } from '../../domain/time'
import { CHAT_BOOT_PAGE, chatOrder, stripSecrets } from '../../adapters/storage-port'
import type { ChatDigest } from '../../adapters/brain/syncStore'
import { applyWeekKey } from '../../ui/components/weekKeys'

/* ── fakes ────────────────────────────────────────────────────────── */

const mirrors: { title: string; body: string; tag?: string; onClick?: () => void }[] = []

const fakeDb = {
  blocks: new Map<string, unknown>(),
  captures: new Map<string, unknown>(),
  chat: new Map<string, unknown>(),
  memory: new Map<string, unknown>(),
  chatDigests: new Map<string, ChatDigest>(),
  kv: new Map<string, unknown>(),
  settings: null as Settings | null,
  sync: new Map<string, unknown>(),
  /* DATA-SAFETY M5: the tables that refuse writes (a full disk, a quota) */
  refuse: new Set<string>(),
  /** the chat table in storage order — the paging seam reads through this */
  chatAsc(): ChatMessage[] {
    return ([...this.chat.values()] as ChatMessage[]).sort(chatOrder)
  },
  reset() {
    this.blocks.clear()
    this.captures.clear()
    this.chat.clear()
    this.memory.clear()
    this.chatDigests.clear()
    this.kv.clear()
    this.sync.clear()
    this.refuse.clear()
    this.settings = null
  },
}
/* a write to a table that refuses it fails, as IndexedDB does when full */
function refused(table: string) {
  if (fakeDb.refuse.has(table)) throw new DOMException('the disk is full', 'QuotaExceededError')
}

/* DS-1: the dated copies the fake keeps, named as desktopShell.ts names them */
function keptName(n: number) {
  return `mew-backup-kept-2026-06-09${n > 1 ? `-${n}` : ''}.json`
}
function keptIndex(file: string) {
  const m = /^mew-backup-kept-2026-06-09(?:-(\d+))?\.json$/.exec(file)
  return m ? Number(m[1] ?? 1) - 1 : -1
}

/* the files the line's "download a copy" handed the browser */
const downloaded: { name: string; json: string }[] = []

/* the desktop shell, faked at the adapter seam (web runs leave tauri=false) */
const desktopFake = {
  tauri: false,
  backup: null as string | null,
  backupDate: null as string | null,
  written: [] as string[],
  /* DS-1 ruling 7: today's dated copies written while mew-backup.json is held */
  dated: [] as string[],
  /* the name the store handed back with each dated write (its own from an
     earlier start that day), round 2 R2 */
  datedOwn: [] as (string | undefined)[],
  /* the next writeBackup fails (a disk that refuses the write) */
  writeFails: false,
  /* while set, writeBackup waits for it: a write still on its way */
  writeGate: null as Promise<void> | null,
  /* DS-1: the copies a declined offer keeps, and what the shell did in order */
  kept: [] as string[],
  keepRefuse: false, // models a disk that refuses the kept copy
  /* models mew-backup.json on disk that does not open (a cloud file offline,
     a locked file): it is there, and reading it fails */
  readFails: false,
  ops: [] as string[],
  safety: null as string | null,
  updateReady: null as ((v: string) => void) | null,
  applied: 0,
  /* the shell's install rejects with this string, as Tauri's invoke does */
  applyRejects: null as string | null,
  brain: null as { url: string; token: string } | null,
  brainLastBeat: null as string | null,
  brainReady: null as ((e: { url: string; token: string }) => void) | null,
  brainBeat: null as ((s: string) => void) | null,
  shellTick: null as (() => void) | null,
  trayAction: null as ((a: string) => void) | null,
  trayPushes: [] as { state: string; tooltip: string }[],
  hotkeyCalls: [] as (string | null)[],
  hotkeyRefuse: false, // models the OS holding the binding for another app
  /* task 273: while heldOn, a held copy is kept (its text in held), as
     mew-backup-held-2026-06-09.json; off, the shell keeps none */
  heldOn: false,
  held: null as string | null,
  reset() {
    this.tauri = false
    this.backup = null
    this.backupDate = null
    this.written = []
    this.dated = []
    this.datedOwn = []
    this.writeFails = false
    this.writeGate = null
    this.kept = []
    this.keepRefuse = false
    this.readFails = false
    this.ops = []
    this.safety = null
    /* updateReady/brainReady/brainBeat/shellTick/trayAction survive reset:
       the real listeners register once per app process and outlive any data
       wipe — the fake models that lifetime */
    this.applied = 0
    this.applyRejects = null
    this.brain = null
    this.brainLastBeat = null
    this.trayPushes = []
    this.hotkeyCalls = []
    this.hotkeyRefuse = false
    this.heldOn = false
    this.held = null
  },
}

vi.mock('../../adapters/storage', () => ({
  createDexieStorage: () => ({
    load: async () => {
      refused('load')
      return {
        blocks: [...fakeDb.blocks.values()],
        captures: [...fakeDb.captures.values()],
        /* the boot window, same contract as the real vehicles (#250 phase 2) */
        chat: fakeDb.chatAsc().slice(-CHAT_BOOT_PAGE),
        memory: [...fakeDb.memory.values()],
        settings: fakeDb.settings,
      }
    },
    putBlocks: async (bs: { id: string }[]) => {
      refused('blocks')
      bs.forEach((b) => fakeDb.blocks.set(b.id, b))
    },
    deleteBlocks: async (ids: string[]) => {
      refused('blocks')
      ids.forEach((i) => fakeDb.blocks.delete(i))
    },
    putCaptures: async (cs: { id: string }[]) => {
      refused('captures')
      cs.forEach((c) => fakeDb.captures.set(c.id, c))
    },
    deleteCaptures: async (ids: string[]) => {
      refused('captures')
      ids.forEach((i) => fakeDb.captures.delete(i))
    },
    putChat: async (ms: { id: string }[]) => {
      refused('chat')
      ms.forEach((m) => fakeDb.chat.set(m.id, m))
    },
    countChat: async () => fakeDb.chat.size,
    loadChatBefore: async (ts: number, id: string, limit: number) =>
      fakeDb
        .chatAsc()
        .filter((m) => m.ts < ts || (m.ts === ts && m.id < id))
        .slice(-limit),
    loadChatOlderThan: async (ts: number) => fakeDb.chatAsc().filter((m) => m.ts < ts),
    deleteChat: async (ids: string[]) => {
      refused('chat')
      ids.forEach((i) => fakeDb.chat.delete(i))
    },
    putChatDigest: async (digest: ChatDigest) => {
      fakeDb.chatDigests.set(digest.dayKey, digest)
    },
    loadChatDigest: async (dayKey: string) => fakeDb.chatDigests.get(dayKey) ?? null,
    loadChatDigests: async () =>
      [...fakeDb.chatDigests.values()].sort((a, b) => a.dayKey.localeCompare(b.dayKey)),
    getSyncValue: async (key: string) => fakeDb.kv.get(key),
    putSyncValue: async (key: string, value: unknown) => {
      fakeDb.kv.set(key, value)
    },
    putMemory: async (es: { id: string }[]) => {
      refused('memory')
      es.forEach((e) => fakeDb.memory.set(e.id, e))
    },
    deleteMemory: async (ids: string[]) => {
      refused('memory')
      ids.forEach((i) => fakeDb.memory.delete(i))
    },
    putSettings: async (s: Settings) => {
      refused('settings')
      fakeDb.settings = s
    },
    loadSyncMap: async () => [],
    saveSyncMap: async () => {},
    deleteSyncForCalendar: async () => {},
    /* real round-trip semantics so backup/restore scenarios exercise the
       same shape the dexie adapter produces — keys stripped on the way out
       via the same stripSecrets the real vehicles use (so the fake can't
       under-strip, e.g. forget brainToken) */
    exportJson: async () => {
      refused('export') // a copy whose reads fail too
      return JSON.stringify({
        blocks: [...fakeDb.blocks.values()],
        captures: [...fakeDb.captures.values()],
        chat: fakeDb.chatAsc(), // the WHOLE table — a backup is never windowed
        memory: [...fakeDb.memory.values()],
        chatDigests: [...fakeDb.chatDigests.values()],
        settings: stripSecrets(fakeDb.settings),
      })
    },
    importJson: async (json: string) => {
      refused('import') // a restore is one transaction: refused whole
      const state = JSON.parse(json)
      /* the tables are replaced; the disk's faults stay the disk's */
      const faults = [...fakeDb.refuse]
      fakeDb.reset()
      for (const f of faults) fakeDb.refuse.add(f)
      for (const b of state.blocks ?? []) fakeDb.blocks.set(b.id, b)
      for (const c of state.captures ?? []) fakeDb.captures.set(c.id, c)
      for (const m of state.chat ?? []) fakeDb.chat.set(m.id, m)
      for (const e of state.memory ?? []) fakeDb.memory.set(e.id, e)
      for (const d of state.chatDigests ?? []) fakeDb.chatDigests.set(d.dayKey, d)
      fakeDb.settings = state.settings ?? null
    },
    getAuditLog: async () => [],
    onLost: (handler: () => void) => {
      lostRef.all.push(handler)
    },
    wipe: async () => fakeDb.reset(),
  }),
}))

vi.mock('../../adapters/download', () => ({
  downloadJson: (json: string, name: string) => {
    downloaded.push({ name, json })
  },
}))

vi.mock('../../adapters/desktop', () => ({
  isTauri: () => desktopFake.tauri,
  desktopShellReady: async () => true,
  desktopShellLoaded: () => true,
  /* mew-backup.json, or a kept copy by its name (the n-th kept is kept[n-1]) */
  readBackup: async (file = 'mew-backup.json') => {
    if (file === 'mew-backup.json') return desktopFake.readFails ? null : desktopFake.backup
    return desktopFake.kept[keptIndex(file)] ?? null
  },
  latestBackupDate: async () => desktopFake.backupDate,
  /* one disk: what writeBackup puts is what readBackup reads next (DS-1);
     a dated copy alone leaves mew-backup.json as it is (ruling 7) */
  writeBackup: async (json: string, opts: { datedOnly?: boolean; own?: string } = {}) => {
    if (desktopFake.writeGate) await desktopFake.writeGate
    if (desktopFake.writeFails) return false
    if (opts.datedOnly) {
      desktopFake.dated.push(json)
      desktopFake.datedOwn.push(opts.own)
      desktopFake.ops.push('dated')
      /* a dated write answers with the name it wrote: today's */
      const d = new Date()
      return `mew-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`
    }
    desktopFake.written.push(json)
    desktopFake.backup = json
    desktopFake.ops.push('write')
    return true
  },
  hasBackup: async (file = 'mew-backup.json') =>
    file === 'mew-backup.json'
      ? desktopFake.backup !== null
      : desktopFake.kept[keptIndex(file)] !== undefined,
  keepBackup: async (json: string) => {
    if (desktopFake.keepRefuse) return null
    desktopFake.kept.push(json)
    desktopFake.ops.push('keep')
    return `Documents/MEW/${keptName(desktopFake.kept.length)}`
  },
  /* the store registers its backup flush once during its module init (before
     this file's consts exist — hence the hoisted ref, same as brainCfg), and
     the brain outbox its own on first boot; like the shell, every registered
     hook runs on close, and only when it says it has something waiting.
     afterEach invokes them to model the window closing */
  registerCloseFlush: (dirty: () => boolean, flush: () => Promise<void>) => {
    closeFlushRef.all.push({ dirty, flush })
  },
  backupPath: (file = 'mew-backup.json') => `Documents/MEW/${file}`,
  /* MEMORY S6: the copy kept before the move, written once */
  safetyBackupPath: () => 'Documents/MEW/mew-backup-before-brain.json',
  writeSafetyBackup: async (json: () => Promise<string>) => {
    desktopFake.safety ??= await json()
    return true
  },
  openBackupFolder: async () => {},
  /* MEMORY S6b: the copy from before a restore lives in memory here */
  restoreSnapshotPath: () => 'Documents/MEW/mew-backup-before-restore.json',
  writeRestoreSnapshot: async () => null,
  readRestoreSnapshot: async () => null,
  /* task 109: no held copy is offered here; one is kept only while heldOn */
  keepHeldCopy: async (json: string) => {
    if (!desktopFake.heldOn) return null
    desktopFake.held = json
    return 'mew-backup-held-2026-06-09.json'
  },
  heldCopies: async () => [],
  endHeldCopy: async () => null,
  onUpdateReady: (cb: (v: string) => void) => {
    desktopFake.updateReady = cb
  },
  applyUpdate: async () => {
    desktopFake.applied++
    if (desktopFake.applyRejects) throw desktopFake.applyRejects
  },
  brainEndpoint: async () => desktopFake.brain,
  brainStatus: async () => desktopFake.brainLastBeat,
  onBrainEndpoint: (cb: (e: { url: string; token: string }) => void) => {
    desktopFake.brainReady = cb
  },
  onBrainStatus: (cb: (s: string) => void) => {
    desktopFake.brainBeat = cb
  },
  onShellTick: (cb: () => void) => {
    desktopFake.shellTick = cb
  },
  onTrayAction: (cb: (a: string) => void) => {
    desktopFake.trayAction = cb
  },
  updateTray: async (state: string, tooltip: string) => {
    desktopFake.trayPushes.push({ state, tooltip })
  },
  setCaptureHotkey: async (accel: string | null) => {
    desktopFake.hotkeyCalls.push(accel)
    return desktopFake.hotkeyRefuse ? ('taken' as const) : (true as const)
  },
}))

vi.mock('../../adapters/notify', () => {
  const stub = () => ({ mirror: (o: { title: string; body: string }) => mirrors.push(o) })
  // store now selects via createNotifier(); keep createBrowserNotifier for any
  // other reader of this mock (#168)
  return { createNotifier: stub, createBrowserNotifier: stub }
})

vi.mock('../../adapters/calendar/google', () => ({
  googleAccount: () => {
    throw new Error('no network in scenarios')
  },
}))

/* the brain, faked at the factory seam — scenarios count what MEW writes,
   control what the graph holds and what it asks back (recall is behavior),
   the scope it asks with, and read the live config closures to see where the
   port would point. The cfg ref is hoisted: the factory runs during the
   store's module init, before any const in this file initializes. */
const brainCfg = vi.hoisted(() => ({
  current: null as { url(): string; token(): string; enabled(): boolean } | null,
}))
/* the on-close hooks: the store's backup flush, captured at store module
   init, and the brain outbox's, taken on its first boot */
const closeFlushRef = vi.hoisted(() => ({
  all: [] as { dirty: () => boolean; flush: () => Promise<void> }[],
}))
/* DATA-SAFETY M6: the store tells the app its copy was cleared (registered
   once, at the store's module init) */
const lostRef = vi.hoisted(() => ({ all: [] as (() => void)[] }))
const brainFake = {
  ingests: [] as { slug: string; links?: string[]; timeline?: { summary: string }[] }[],
  /* replaces the default push when set — a backfill test scripts a hang
     (the app "quits" mid-replay) or a mid-replay brain switch with it */
  /* a stand-in's own answer to a page; no answer reads as landed */
  ingestImpl: null as null | ((page: { slug: string }) => void | boolean | Promise<void | boolean>),
  links: {} as Record<string, string[]>,
  recalls: [] as string[],
  recallOpts: [] as { limit?: number; scope?: string }[],
  /* null = the brain didn't answer (degraded, #249); a pending-forever
     promise scripts a hang for the race-timeout scenarios */
  recallImpl: null as null | ((q: string) => string[] | null | Promise<string[] | null>),
  recallLines: [] as string[],
  prefs: [] as PrefPayload[],
  /* models the real port's swallowed write failure (ingest NEVER throws —
     it warns and flips health): the page just doesn't land, so a read-back
     (links) finds nothing. The condensation proof scenarios flip this. */
  dropIngests: false,
  /* the brain's own answer to "are you there": a page MEW keeps owed until
     a brain takes it (task 108's evening debrief) goes once this says yes */
  healthy: false,
  reset() {
    this.healthy = false
    this.ingests = []
    this.ingestImpl = null
    this.links = {}
    this.recalls = []
    this.recallOpts = []
    this.recallImpl = null
    this.recallLines = []
    this.prefs = []
    this.dropIngests = false
  },
}
vi.mock('../../adapters/brain/gbrainHttp', () => ({
  createGbrainHttp: (cfg: { url(): string; token(): string; enabled(): boolean }) => {
    brainCfg.current = cfg
    return {
      ingest: async (page: {
        slug: string
        links?: string[]
        timeline?: { summary: string }[]
      }) => {
        /* dropIngests models the port's swallowed write failure (#250); the
           enabled() gate is the off-brain no-op — either way nothing lands,
           and the port answers so (task 147). */
        if (!cfg.enabled() || brainFake.dropIngests) return false
        if (brainFake.ingestImpl) return (await brainFake.ingestImpl(page)) ?? true
        brainFake.ingests.push(page)
        /* a landed page's links are readable back (gbrain's add_link is
           additive) — the condensation prune-proof reads through this */
        if (page.links?.length) {
          const cur = brainFake.links[page.slug] ?? []
          brainFake.links[page.slug] = [...new Set([...cur, ...page.links])]
        }
        return true
      },
      recall: async (q: string, opts?: { limit?: number; scope?: string }) => {
        if (!cfg.enabled()) return []
        brainFake.recalls.push(q)
        brainFake.recallOpts.push(opts ?? {})
        if (brainFake.recallImpl) return brainFake.recallImpl(q)
        return brainFake.recallLines
      },
      health: async () => brainFake.healthy,
      listChanged: async () => ({ pages: [], cursor: null }),
      getPage: async () => null,
      listPrefs: async () => (cfg.enabled() ? brainFake.prefs : []),
      links: async (slug: string) => (cfg.enabled() ? (brainFake.links[slug] ?? []) : []),
    }
  },
}))

/* a scripted model adapter (#115): lets a test stream reply text and fire a
   tool call mid-turn, then observe whether the nudge was held until the turn
   completes. Default chain stays the keyless rules floor; only the deferral
   scenarios opt in via modelLocation:'local'. */
const scriptedModel = {
  chunks: [] as string[],
  /** an optional pre-tool reasoning snapshot (#166), yielded first like the real
      AI adapter so the store's reasoning routing is exercised end-to-end. */
  reasoning: null as string | null,
  /** the pages a reply drew on (PLANNER 4), yielded last like the real adapter */
  sources: null as import('../../domain/types').SourceRef[] | null,
  /** the WeekContext the turn handed the model — the recall-honesty scenarios
      read the degraded flag off it (#249) */
  lastCtx: null as import('../../adapters/model').WeekContext | null,
  /** the ChatTurn[] the store built for the turn — the buildThread exclusion
      pin reads it (#282: tool receipts never ride the model thread) */
  lastThread: null as import('../../adapters/model').ChatTurn[] | null,
  /** runs between the first and last chunk — fire executors, snapshot state.
      Gets the turn's abort signal too, so a test can press stop mid-stream. */
  midTurn: null as
    null | ((exec: import('../../adapters/model').ToolExecutor, signal?: AbortSignal) => void),
  /** #325: an ordered interleave of reply-text deltas and tool thunks — models a
      real stream where the model speaks, calls a tool, then speaks again. When
      set it supersedes chunks/midTurn, so text→card→text chronology (and the
      per-turn guardrails that ride it) run exactly as in production. */
  steps: null as null | Array<
    | { text: string }
    | {
        tool: (exec: import('../../adapters/model').ToolExecutor, signal?: AbortSignal) => void
      }
  >,
  throwAfter: false, // simulate a connection hiccup once the tool has acted
  /** what the next remote (anthropic/openai) turn throws — a classifiable
      failure for the honest-copy scenarios (#153); default = transient. */
  remoteError: null as unknown,
  /** thrown by the scripted local adapter before anything yields (#153). */
  localError: null as unknown,
  reset() {
    this.chunks = []
    this.reasoning = null
    this.sources = null
    this.lastCtx = null
    this.lastThread = null
    this.midTurn = null
    this.steps = null
    this.throwAfter = false
    this.remoteError = null
    this.localError = null
  },
}
/* Every non-rules provider routes through the unified AI-SDK adapter (#152);
   these scenarios run modelLocation 'local', so the scripted stand-in answers
   as the ollama adapter would. vi.mock is hoisted and intercepts the lazy
   dynamic import inside selectAdapters. */
vi.mock('../../adapters/model/aiAdapter', () => ({
  createAiAdapter: (spec: { provider: string }) => ({
    id: spec.provider,
    async *converse(
      thread: unknown,
      ctx: unknown,
      exec: import('../../adapters/model').ToolExecutor,
      signal?: AbortSignal
    ) {
      scriptedModel.lastCtx = ctx as import('../../adapters/model').WeekContext
      scriptedModel.lastThread = thread as import('../../adapters/model').ChatTurn[]
      /* remote providers stay unreachable in scenarios — no scenario ever
         scripts them, and no test may touch the network. Throwing a transient
         (as the real SDK would offline) lands the chain on the rules floor,
         exactly where the pre-#152 path ended up. (lastCtx is captured first so
         the #258 recall-context assertions still see it on the local path.) */
      if (spec.provider !== 'ollama') {
        throw (
          scriptedModel.remoteError ??
          Object.assign(new Error('remote unavailable in scenarios'), { statusCode: 503 })
        )
      }
      if (scriptedModel.localError) throw scriptedModel.localError
      // the plan lands ahead of any text/tool, exactly as the AI adapter emits it
      if (scriptedModel.reasoning) yield { reasoning: scriptedModel.reasoning }
      /* #325: an interleaved script (text → tool → text) supersedes the
         chunks/midTurn shape when set, so a flailed correction can be replayed
         beat for beat against the real store guardrails. */
      if (scriptedModel.steps) {
        for (const step of scriptedModel.steps) {
          if ('text' in step) yield step.text
          else step.tool(exec, signal)
          if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
        }
        if (scriptedModel.throwAfter) throw new Error('connection hiccup')
        return
      }
      const [first, ...rest] = scriptedModel.chunks
      if (first) yield first
      scriptedModel.midTurn?.(exec, signal)
      /* a real stream rejects with an AbortError once the user stops; model the
         same so the store's signal.aborted branch is exercised end-to-end */
      if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })
      if (scriptedModel.throwAfter) throw new Error('connection hiccup')
      for (const c of rest) yield c
      if (scriptedModel.sources) yield { sources: scriptedModel.sources }
    },
  }),
}))

import { setSidecarBrain } from '../../adapters/brain/sidecar'
import { setLoggerSink } from '../../adapters/logger'
import { mealClassOf } from '../../domain/sustenance'
import { TOOL_ERROR_NOTE } from '../../domain/toolCard'
import { scenariosActive } from '../../domain/choices'
import { validateScenario } from '../../domain/scenarios'
import { runTool } from '../../adapters/model/tools'
import {
  activePrefsFrom,
  isAcknowledgmentOnly,
  loadDayPlanner,
  runToolWithCard,
  useMew,
} from '../store'
import { ownersWeek } from './storeHarness'
import { confirmedRulesFrom, dismissedMatchesFrom } from '../../domain/learn'
import type { LearnedRule } from '../../domain/prefs'

/* ── harness ──────────────────────────────────────────────────────── */

const pristine = useMew.getState()

/** Tuesday, June 9 2026 — the canonical seeded week. */
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m)

async function at(d: Date) {
  vi.setSystemTime(d)
  await useMew.getState().tick()
}

async function fresh(start: Date) {
  fakeDb.reset()
  mirrors.length = 0
  vi.setSystemTime(start)
  useMew.setState(
    {
      ...pristine,
      lastTickDay: dayKey(start),
      nowMs: start.getTime(),
      lastActivityMs: start.getTime(),
    },
    true
  )
  await useMew.getState().hydrate()
}

const chat = () => useMew.getState().chat
const lastMsg = () => chat()[chat().length - 1]
/** the morning day proposal (PLANNER slice 6): the tick's own message */
const isDayProposal = (m: ChatMessage) => !!m.choices?.some((c) => c.id === 'day-use')
/** the chips a turn asked with, read past the morning's day proposal */
const askedChips = () => chat().filter((m) => (m.choices?.length ?? 0) > 0 && !isDayProposal(m))
/** tap the morning's "use this day": the meals and breather the morning used
    to place unasked land now on the owner's tap (PLANNER slice 6) */
/** what the seeded Tuesday's morning proposes (it already holds a lunch) */
const PROPOSED_SEED =
  'Today has room: 6 hours free around your blocks. A shape for today: breather 12:00–12:15 · dinner 19:00–20:00. Pick one and it lands; the day stays as it is until then.'
async function useTheDay() {
  const msg = chat().filter(isDayProposal).at(-1)!
  await useMew.getState().pickChoice(msg.id, 'day-use')
}
/** the plan's own reply: since PLANNER slice 1b a named time over held time
    is followed by its one-tap alternative chip */
/** the change's own reply line, read past any chips posted after it */
const lastDoneOrMoved = () =>
  chat()
    .filter((m) => m.role === 'mew' && /^(Done|Moved|Resized) — /.test(m.body))
    .at(-1)!.body
const lastDone = () =>
  chat()
    .filter((m) => m.role === 'mew' && m.body.startsWith('Done — '))
    .at(-1)!
const nudges = (type?: string) =>
  chat().filter((m) => m.role === 'nudge' && (!type || m.nudgeType === type))
const lastNudge = (type?: string) => nudges(type)[nudges(type).length - 1]

async function say(text: string) {
  await useMew.getState().speak(text)
}

/** Drain a fire-and-forget microtask chain (the backfill replay awaits one
    ingest per event) without touching the fake timer clock. */
async function settle(turns = 400) {
  for (let i = 0; i < turns; i++) await Promise.resolve()
}

function act(msg: ChatMessage, actionId: string) {
  useMew.getState().nudgeAction(msg.id, actionId)
}

/* Task 85: brain records are on by default on the desktop, so a desktop
   scenario's memory save goes through the outbox (state/brainSync.ts), and
   the first save loads its chunk. A module load runs in real time, which fake
   timers cannot advance: the save of 'desktop sidecar: the shell handshake
   turns the brain on' and of 'events that land while the brain is down' (a
   Q3 deck completion each) finished during a later test, and the storage
   fallback wrote both rows into that test's database, where 'the ledger
   survives a restart' replayed them. The chunk loads once here, as a running
   app has it, so each scenario's save finishes inside its own scenario. */
beforeAll(async () => {
  await import('../brainOutbox')
})
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(async () => {
  /* the desktop shell flushes the pending backup on close (registerCloseFlush),
     and waits for a write under way. A backup timer armed in one scenario
     (e.g. the boot brief's settings write, #285) that useFakeTimers() discards
     holds nothing back in the next: the store arms its timer afresh at each
     ask (task 188), also while DS-1 holds the disk and the close writes none */
  for (const hook of closeFlushRef.all) if (hook.dirty()) await hook.flush().catch(() => {})
  vi.useRealTimers()
  brainFake.reset()
  desktopFake.reset()
  scriptedModel.reset()
  setSidecarBrain(null) // module state — a sidecar from one scenario must not haunt the next
})

/* ── scenarios ────────────────────────────────────────────────────── */

describe('a seeded Tuesday morning', () => {
  it('greets, sees tomorrow honestly, and the right-size nudge is in chat (not queued)', async () => {
    await fresh(TUE(9, 40))
    /* the boot tick belongs to the morning brief (#285) — the ritual opener;
       right-sizing follows on the next minute, exactly one nudge per tick */
    expect(lastNudge('morning-brief')).toBeDefined()
    await at(TUE(9, 41))
    const rs = lastNudge('right-size')
    expect(rs).toBeDefined()
    expect(rs.body).toMatch(/8 hours of deep work/i)
    expect(rs.body).toContain('5.5')
    expect(useMew.getState().queuedNudges).toHaveLength(0)
  })

  it('speaks the canonical sentence into existence (acceptance #1, store-level)', async () => {
    await fresh(TUE(9, 40))
    await say('block thursday morning for the deck, keep friday afternoon free')
    const blocks = useMew.getState().blocks
    const thu = addDaysKey(dayKey(TUE(9, 40)), 2)
    const fri = addDaysKey(thu, 1)
    expect(
      blocks.some((b) => b.dayKey === thu && /deck/i.test(b.title) && b.startMin === 540)
    ).toBe(true)
    expect(
      blocks.some((b) => b.dayKey === fri && b.title === 'Kept free' && b.tag === 'rest')
    ).toBe(true)
    /* the reply speaks; the day-load meter (#301) may follow it on this
       fixture's marginally-over thursday — find the reply, don't pin "last" */
    expect(chat().some((m) => m.role === 'mew' && /^Done — /.test(m.body))).toBe(true)
  })

  it('a mew celebrates, remembers — and an early finish offers the next task', async () => {
    await fresh(TUE(9, 40))
    const current = useMew
      .getState()
      .blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === dayKey(TUE(9, 40)))!
    useMew.getState().toggleComplete(current.id)
    expect(chat().some((m) => /That's a mew — one today/.test(m.body))).toBe(true)
    const ev = useMew.getState().memory.findLast((e: MemoryEvent) => e.kind === 'completed')!
    expect(ev).toMatchObject({
      title: current.title,
      startMin: current.startMin,
      endMin: current.endMin,
      deep: true,
    })

    /* 110 minutes reclaimed inside the block → next-up offers what fits */
    const nu = lastNudge('next-up')
    expect(nu).toBeDefined()
    expect(nu.body).toMatch(/reclaimed.*fits/i)
    act(nu, 'pull')
    expect(lastMsg().body).toMatch(/Started — /)
  })

  it('an early finish after a long unbroken stretch suggests a micro-break instead', async () => {
    await fresh(TUE(11, 0)) // 2h into the morning, no rest yet
    const current = useMew
      .getState()
      .blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === dayKey(TUE(0)))!
    useMew.getState().toggleComplete(current.id)
    const mb = lastNudge('micro-break')
    expect(mb).toBeDefined()
    expect(mb.footnote).toContain('Albulescu')
    act(mb, 'take')
    expect(
      useMew.getState().blocks.some((b) => /Micro-break/.test(b.title) && b.tag === 'rest')
    ).toBe(true)
  })

  it('edits a block in place — "make the prod release 45 mins" actually resizes it', async () => {
    await fresh(TUE(9, 40))
    await say('block thursday morning for the prod release')
    const thu = addDaysKey(dayKey(TUE(9, 40)), 2)
    const before = useMew
      .getState()
      .blocks.find((b) => b.dayKey === thu && /prod release/i.test(b.title))!
    expect(before).toBeDefined()
    expect(before.endMin - before.startMin).not.toBe(45)

    await say('make the prod release 45 mins')
    const after = useMew.getState().blocks.find((b) => b.id === before.id)!
    expect(after.startMin).toBe(before.startMin) // resize keeps the start
    expect(after.endMin - after.startMin).toBe(45)
    expect(lastMsg().body).toMatch(/Updated — prod release .* \(45 min\)/i)
  })

  it('"done with lunch" completes Lunch, never the Order-lunch errand', async () => {
    await fresh(TUE(9, 40))
    await say('block 15m for order lunch today at 11')
    await say('block 45m for lunch today at 1pm')
    await say('done with lunch')
    const blocks = useMew.getState().blocks
    const meal = blocks.find((b) => b.title.split('—')[0].trim().toLowerCase() === 'lunch')!
    const errand = blocks.find((b) => /order lunch/i.test(b.title))!
    expect(meal.status).toBe('done')
    expect(errand.status).toBe('open')
  })

  it('"drop both prod release blocks" removes both matching blocks and nothing else', async () => {
    await fresh(TUE(9, 40))
    await say('block 45m for prod release today at 2pm')
    await say('block 45m for prod release tomorrow at 10am')
    const before = useMew.getState().blocks.filter((b) => b.status === 'open').length
    await say('drop both prod release blocks')
    const after = useMew.getState().blocks
    expect(after.filter((b) => /prod release/i.test(b.title))).toHaveLength(0)
    expect(after.filter((b) => b.status === 'open')).toHaveLength(before - 2)
    expect(lastMsg().body).toMatch(/^Removed — /)
  })

  it('"drop the prod release" with two matches asks which, dropping nothing', async () => {
    await fresh(TUE(9, 40))
    await say('block 45m for prod release today at 2pm')
    await say('block 45m for prod release tomorrow at 10am')
    const before = useMew.getState().blocks.filter((b) => /prod release/i.test(b.title))
    await say('drop the prod release')
    const after = useMew.getState().blocks.filter((b) => /prod release/i.test(b.title))
    expect(after).toHaveLength(before.length) // nothing dropped — a guess would be data loss
    expect(lastMsg().body).toMatch(/2 "prod release" blocks ahead/)
    expect(lastMsg().body).toMatch(/14:00/)
    expect(lastMsg().body).toMatch(/10:00/)
  })

  it('a start time pins which of several same-named blocks to drop', async () => {
    await fresh(TUE(9, 40))
    await say('block 45m for prod release today at 2pm')
    await say('block 45m for prod release tomorrow at 10am')
    await say('drop the prod release at 2pm')
    const after = useMew
      .getState()
      .blocks.filter((b) => /prod release/i.test(b.title) && b.status === 'open')
    expect(after).toHaveLength(1)
    expect(after[0].startMin).toBe(10 * 60) // the 14:00 went; tomorrow's 10:00 stands
    expect(lastMsg().body).toMatch(/^Removed — /)
  })

  /* #254 — offer_choices: MEW's enumerable questions and offers as clickable
     chips. The keyless remove disambiguation is the floor's own chips flow, so
     these scenarios run the REAL store end to end: chips post → a pick posts
     the reply as an ordinary user turn → the week changes only via the tool. */
  describe('#254 — clickable option chips', () => {
    const twoProdReleases = async () => {
      await fresh(TUE(9, 40))
      await say('block 45m for prod release today at 2pm')
      await say('block 45m for prod release tomorrow at 10am')
      await say('drop the prod release')
      return lastMsg()
    }

    it('keyless disambiguation posts ONE chips message — no prose echo behind it', async () => {
      const msg = await twoProdReleases()
      expect(msg.role).toBe('mew')
      expect(msg.body).toMatch(/2 "prod release" blocks ahead/)
      expect(msg.choices).toBeDefined()
      /* #161: the candidates sit on different days, so each chip names its day —
         the question now reads these same words, and "the 14:00" alone never told
         the owner WHICH 14:00 they were dropping */
      expect(msg.choices!.map((c) => c.label)).toEqual(['today 14:00', 'tomorrow 10:00', 'both'])
      expect(msg.choices!.find((c) => c.label === 'today 14:00')!.reply).toBe(
        'remove prod release today at 14:00'
      )
      expect(msg.choices!.find((c) => c.label === 'both')!.reply).toBe('remove prod release: both')
      /* the floor stayed quiet: exactly one message asks, nothing dropped yet */
      expect(chat().filter((m) => /blocks ahead/.test(m.body))).toHaveLength(1)
      expect(useMew.getState().blocks.filter((b) => /prod release/i.test(b.title))).toHaveLength(2)
    })

    it('a pick posts the reply as a user turn, resolves the removal, and goes inert', async () => {
      const msg = await twoProdReleases()
      const pick = msg.choices!.find((c) => c.label === 'today 14:00')!
      await useMew.getState().pickChoice(msg.id, pick.id)

      /* the pick IS an ordinary user message — the model saw a normal turn */
      const userTurns = chat().filter((m) => m.role === 'user')
      expect(userTurns[userTurns.length - 1].body).toBe('remove prod release today at 14:00')
      expect(lastMsg().body).toMatch(/^Removed — /)

      /* the week changed through the remove tool, not through the chips */
      const open = useMew
        .getState()
        .blocks.filter((b) => /prod release/i.test(b.title) && b.status === 'open')
      expect(open).toHaveLength(1)
      expect(open[0].startMin).toBe(10 * 60)

      /* picked is marked and persisted; the chips are now inert */
      const after = chat().find((m) => m.id === msg.id)!
      expect(after.choices!.find((c) => c.id === pick.id)!.picked).toBe(true)
      const stored = fakeDb.chat.get(msg.id) as ChatMessage
      expect(stored.choices!.find((c) => c.id === pick.id)!.picked).toBe(true)
    })

    it('a second pick after the first is a no-op — one question, one answer', async () => {
      const msg = await twoProdReleases()
      await useMew.getState().pickChoice(msg.id, msg.choices![0].id)
      const turns = chat().length
      const blocks = useMew.getState().blocks.length
      await useMew.getState().pickChoice(msg.id, msg.choices![1].id)
      expect(chat()).toHaveLength(turns) // no new user turn, no new reply
      expect(useMew.getState().blocks).toHaveLength(blocks)
    })

    it('any newer user message supersedes the chips — a stale pick changes nothing', async () => {
      const msg = await twoProdReleases()
      await say('hello')
      const turns = chat().length
      await useMew.getState().pickChoice(msg.id, msg.choices![0].id)
      expect(chat()).toHaveLength(turns)
      expect(
        useMew.getState().blocks.filter((b) => /prod release/i.test(b.title) && b.status === 'open')
      ).toHaveLength(2) // both still stand — the question expired unanswered
    })

    it('chips persist and rehydrate across a reload, picked state intact', async () => {
      const msg = await twoProdReleases()
      await useMew.getState().pickChoice(msg.id, msg.choices![0].id)

      /* reload: same storage, fresh store state — the delta putChat must have
         carried the choices, and picked survives so the chips wake up inert */
      useMew.setState(
        { ...pristine, lastTickDay: dayKey(TUE(9, 41)), nowMs: TUE(9, 41).getTime() },
        true
      )
      await useMew.getState().hydrate()
      const back = chat().find((m) => m.id === msg.id)!
      expect(back.choices).toBeDefined()
      expect(back.choices!.map((c) => c.label)).toEqual(['today 14:00', 'tomorrow 10:00', 'both'])
      expect(back.choices![0].picked).toBe(true)
    })

    it('the offer_choices executor posts chips mid-turn and tells the model to end (suggestions engine)', async () => {
      await fresh(TUE(9, 40))
      useMew.getState().updateSettings({ modelLocation: 'local' }) // the scripted model
      let result = ''
      scriptedModel.chunks = ['on it.']
      scriptedModel.midTurn = (exec) => {
        result = exec.offerChoices({
          prompt: 'where should the deck live?',
          options: [
            { label: '15:00', reply: 'place the deck at 15:00' },
            { label: '16:30', reply: 'place the deck at 16:30' },
            { label: 'pick for me', reply: 'pick a slot for the deck yourself' },
          ],
        })
      }
      await say('find a slot for the deck')

      expect(result).toMatch(/^The options are on screen as clickable chips/)
      expect(result).toMatch(/END your turn/)
      const offer = chat().find((m) => m.choices?.length === 3)!
      expect(offer.role).toBe('mew')
      expect(offer.body).toBe('where should the deck live?')
      expect(offer.choices!.map((c) => c.label)).toEqual(['15:00', '16:30', 'pick for me'])

      /* a pick posts the offer's reply as the next ordinary user turn */
      scriptedModel.midTurn = null
      await useMew.getState().pickChoice(offer.id, offer.choices![0].id)
      const userTurns = chat().filter((m) => m.role === 'user')
      expect(userTurns[userTurns.length - 1].body).toBe('place the deck at 15:00')
    })
  })

  it('placing over an interview names the collision in the reply', async () => {
    await fresh(TUE(9, 40))
    await say('block 1h for interview with pooran today at 1:30pm')
    await say('block 15m for pooran prep today at 1:30pm')
    expect(lastDone().body).toMatch(
      /note: it overlaps .*interview with pooran 13:30–14:30 \(fixed — it holds its time\); the other option is one tap away on screen\.$/i
    )
    /* the chip after it: the nearest clean slot, applied with one tap */
    expect(lastMsg().choices!.map((c) => c.appliesPreview ?? false)).toEqual([true, false])
  })

  it('a chat completion celebrates exactly once (no duplicate mew lines)', async () => {
    await fresh(TUE(9, 40))
    await say('done with the deck')
    const celebrations = chat().filter((m) => /that's a mew/i.test(m.body))
    expect(celebrations).toHaveLength(1)
    expect(celebrations[0].role).toBe('mew') // the reply itself, not a second nudge line
  })

  it('start is a state: a started block cannot be re-started, and interrupt parks the rest', async () => {
    await fresh(TUE(9, 40))
    const deck = useMew
      .getState()
      .blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === dayKey(TUE(9, 40)))!
    useMew.getState().startNow(deck.id)
    const started = useMew.getState().blocks.find((b) => b.id === deck.id)!
    expect(started.startedAt).toBeDefined()
    expect(started.startMin).toBe(9 * 60 + 40)

    /* mashing Start again moves nothing */
    useMew.getState().startNow(deck.id)
    const again = useMew.getState().blocks.find((b) => b.id === deck.id)!
    expect(again.startMin).toBe(9 * 60 + 40)
    expect(lastMsg().body).toMatch(/already running/i)

    /* interrupt: original rolls, the remainder gets a later home */
    useMew.getState().interruptBlock(deck.id)
    const after = useMew.getState().blocks
    expect(after.find((b) => b.id === deck.id)!.status).toBe('rolled')
    const followUp = after.find(
      (b) => b.status === 'open' && /Q3 deck/.test(b.title) && b.id !== deck.id
    )!
    expect(followUp).toBeDefined()
    expect(followUp.startMin).toBeGreaterThan(9 * 60 + 40)
    expect(
      useMew.getState().memory.some((e) => e.kind === 'rolled' && /Q3 deck/.test(e.title ?? ''))
    ).toBe(true)
    expect(lastMsg().body).toMatch(/Paused — no blame/)
  })

  it('answers "how is my week looking?" from its own pattern history', async () => {
    await fresh(TUE(9, 40))
    await say('how is my week looking?')
    expect(lastMsg().body).toMatch(/history says/i)
    expect(lastMsg().body).toMatch(/mornings hold/i)
  })

  /* drag-to-reschedule (#158) — the store's dragMove is the only mutation path
     for the week-grid drag, so its outcomes are asserted here, DOM-free. */
  describe('dragMove — direct manipulation on the week grid', () => {
    const reply = () =>
      useMew
        .getState()
        .blocks.find((b) => /Reply to Sam/.test(b.title) && b.dayKey === dayKey(TUE(0)))!

    it('a clear drop moves the block instantly and persists it (acceptance #1)', async () => {
      await fresh(TUE(9, 40))
      const r = reply()
      const dur = r.endMin - r.startMin
      const out = useMew.getState().dragMove(r.id, r.dayKey, 20 * 60) // 20:00, empty evening
      expect(out).toBe('moved')
      const after = useMew.getState().blocks.find((b) => b.id === r.id)!
      expect(after.startMin).toBe(20 * 60)
      expect(after.endMin).toBe(20 * 60 + dur) // length preserved
      expect(fakeDb.blocks.get(r.id)).toMatchObject({ startMin: 20 * 60 }) // synced to storage
      expect(lastMsg().body).toMatch(/^Moved — Reply to Sam/)
    })

    it('a drop onto held own work lands where it falls, as a typed time would (owner answer Q3)', async () => {
      await fresh(TUE(9, 40))
      const r = reply()
      // the deck holds 9:00–11:30; the drop at 10:00 is the owner's own time
      const out = useMew.getState().dragMove(r.id, r.dayKey, 10 * 60)
      expect(out).toBe('moved')
      const after = useMew.getState().blocks.find((b) => b.id === r.id)!
      expect({ day: after.dayKey, start: after.startMin }).toEqual({
        day: r.dayKey,
        start: 10 * 60,
      })
      expect(lastDoneOrMoved()).toMatch(/^Moved — Reply to Sam now lives today at 10:00/)
    })

    it('a protected/held block drags normally — protected is a rule, not a lock (acceptance #3)', async () => {
      await fresh(TUE(9, 40))
      const walk = useMew
        .getState()
        .blocks.find((b) => /Walk/.test(b.title) && b.dayKey === dayKey(TUE(0)) && b.protected)!
      const out = useMew.getState().dragMove(walk.id, walk.dayKey, 20 * 60)
      expect(out).toBe('moved')
      expect(useMew.getState().blocks.find((b) => b.id === walk.id)!.startMin).toBe(20 * 60)
    })

    it("a dragged calendar event becomes MEW's own copy; undo brings the event back (owner answer Q2)", async () => {
      await fresh(TUE(9, 40))
      const tue = dayKey(TUE(0))
      const ext = {
        id: 'ext-1',
        title: 'Synced 1:1',
        tag: 'work' as const,
        dayKey: tue,
        startMin: 15 * 60,
        endMin: 15 * 60 + 30,
        protected: true,
        status: 'open' as const,
        calendarRefs: [],
        estimateSource: 'user' as const,
        external: { calId: 'cal-a', eventId: 'evt-1' },
      }
      useMew.setState({ blocks: [...useMew.getState().blocks, ext] })
      const out = useMew.getState().dragMove('ext-1', tue, 20 * 60)
      expect(out).toBe('moved')
      const after = useMew.getState().blocks.find((b) => b.id === 'ext-1')!
      expect(after.startMin).toBe(20 * 60)
      expect(after.external).toBeUndefined() // MEW's own copy now
      expect(useMew.getState().settings.dismissedEvents).toContain('cal-a:evt-1')
      expect(lastDoneOrMoved()).toContain(
        'It is your own copy now; your calendar keeps the original.'
      )

      await say('undo that')
      const back = useMew.getState().blocks.find((b) => b.id === 'ext-1')!
      expect(back).toMatchObject({
        startMin: 15 * 60,
        external: { calId: 'cal-a', eventId: 'evt-1' },
      })
      expect(useMew.getState().settings.dismissedEvents ?? []).not.toContain('cal-a:evt-1')
    })

    it('the dock takes over a calendar block in place, with the drag receipt and put-back', async () => {
      await fresh(TUE(9, 40))
      const tue = dayKey(TUE(0))
      const ext = {
        id: 'ext-own',
        title: 'Synced review',
        tag: 'work' as const,
        dayKey: tue,
        startMin: 20 * 60,
        endMin: 20 * 60 + 30,
        protected: true,
        status: 'open' as const,
        calendarRefs: [],
        estimateSource: 'user' as const,
        external: { calId: 'cal-a', eventId: 'evt-own' },
      }
      useMew.setState({ blocks: [...useMew.getState().blocks, ext] })
      await loadDayPlanner()
      useMew.getState().makeOwnCopy('ext-own')
      expect(useMew.getState().blocks.find((b) => b.id === ext.id)).toMatchObject({
        dayKey: tue,
        startMin: 20 * 60,
        endMin: 20 * 60 + 30,
        external: undefined,
      })
      expect(useMew.getState().settings.dismissedEvents).toContain('cal-a:evt-own')
      expect(
        chat()
          .filter((m) => m.role === 'mew')
          .at(-1)!.body
      ).toBe(
        'Synced review is your own copy now, still today at 20:00; your calendar keeps the original. Handing it back to your calendar is one tap away.'
      )
      await settle()
      const offer = chat()
        .filter((m) => m.choices?.some((c) => c.id === 'back'))
        .at(-1)!
      expect(offer, `the take-over has a put-back row: ${JSON.stringify(chat())}`).toBeDefined()
      const back = offer.choices!.find((c) => c.id === 'back')!
      expect(back.label).toBe('put it back')
      expect(back.preview!.ghosts[0].relinks).toEqual(ext.external)
      await useMew.getState().pickChoice(offer.id, back.id)
      await settle()
      expect(useMew.getState().blocks.find((b) => b.id === ext.id)).toEqual(ext)
      expect(useMew.getState().settings.dismissedEvents ?? []).not.toContain('cal-a:evt-own')
    })

    it('a drop back onto the same slot is a no-op (a click, not a move)', async () => {
      await fresh(TUE(9, 40))
      const r = reply()
      const chatLen = chat().length
      const out = useMew.getState().dragMove(r.id, r.dayKey, r.startMin)
      expect(out).toBe('noop')
      expect(chat().length).toBe(chatLen) // no chat line for a non-move
    })

    /* #347 — every drop routes through the SAME executor a chat command uses:
       a move through moveResolved, so the merged #324 drift and undo come free;
       no second mutation door. The law splits collisions by nature. */
    it('a drop over a fixed-time meeting lands, names it, and "put it back" returns it (owner answer Q1)', async () => {
      await fresh(TUE(9, 40))
      const r = reply()
      const standup = useMew
        .getState()
        .blocks.find((b) => /standup/i.test(b.title) && b.dayKey === dayKey(TUE(0)))!
      const before = { day: r.dayKey, start: r.startMin }
      const out = useMew.getState().dragMove(r.id, r.dayKey, standup.startMin)
      expect(out).toBe('moved')
      expect(useMew.getState().blocks.find((b) => b.id === r.id)!.startMin).toBe(standup.startMin)
      // the meeting itself stays exactly where it is
      expect(useMew.getState().blocks.find((b) => b.id === standup.id)!.startMin).toBe(
        standup.startMin
      )
      await settle()
      const offer = chat()
        .filter((m) => m.choices?.length)
        .at(-1)!
      /* task 105 (round 1): one drag, one message: the receipt carries the way back */
      expect(offer.body).toMatch(
        /^Moved — Reply to Sam now lives today at 11:30 — it shares 11:30–12:00 with Team standup, a fixed time\. Putting it back at 14:30 is one tap away on screen\.$/
      )
      const [back, keep] = offer.choices!
      expect([back.label, keep.label]).toEqual(['put it back', 'keep it here'])
      expect(back.preview!.ghosts).toEqual([
        expect.objectContaining({ kind: 'move', blockId: r.id, startMin: before.start }),
      ])
      await useMew.getState().pickChoice(offer.id, back.id)
      await settle()
      const home = useMew.getState().blocks.find((b) => b.id === r.id)!
      expect({ day: home.dayKey, start: home.startMin }).toEqual(before)
    })

    it('a drop onto an unprotected own-flexible block drifts it clear (#324) — moved, not bounced', async () => {
      await fresh(TUE(9, 40))
      const r = reply() // work
      const lunch = useMew
        .getState()
        .blocks.find((b) => /Lunch/.test(b.title) && b.dayKey === dayKey(TUE(0)))!
      expect(lunch.protected).toBe(false)
      const out = useMew.getState().dragMove(r.id, r.dayKey, lunch.startMin) // land on Lunch
      expect(out).toBe('moved') // committed via the executor, not bounced
      expect(useMew.getState().blocks.find((b) => b.id === r.id)!.startMin).toBe(lunch.startMin)
      // the executor's #324 pass cleared the collision — nothing on the day overlaps
      const day = useMew
        .getState()
        .blocks.filter((b) => b.dayKey === dayKey(TUE(0)) && b.status === 'open')
      const anyOverlap = day.some((a) =>
        day.some((b) => a.id !== b.id && a.startMin < b.endMin && b.startMin < a.endMin)
      )
      expect(anyOverlap).toBe(false)
    })

    it('a drag move is undoable — a keyed "undo that" puts the block back (#162)', async () => {
      await fresh(TUE(9, 40))
      useMew.getState().updateSettings({ modelLocation: 'local' })
      const r = reply()
      const { startMin: origStart, dayKey: origDay } = r
      expect(useMew.getState().dragMove(r.id, r.dayKey, 20 * 60)).toBe('moved')
      expect(useMew.getState().blocks.find((b) => b.id === r.id)!.startMin).toBe(20 * 60)
      /* the drag committed OUTSIDE any turn; its snapshot must survive the next
         exchange's fresh reset (the #293 hold) so "undo that" still reaches it */
      scriptedModel.chunks = ['undoing… ', 'put back.']
      scriptedModel.midTurn = (exec) => exec.undoLast()
      await say('undo that')
      const after = useMew.getState().blocks.find((b) => b.id === r.id)!
      expect(after.startMin).toBe(origStart)
      expect(after.dayKey).toBe(origDay)
    })
  })
})

/* keyboard-first week (#303) — Shift/Alt arrows commit through the SAME
   dragMove door the drag gesture uses (spied real action, no second path);
   the optional durationMin arm of that door (keyboard resize) is asserted
   here store-side, exactly like the drag outcomes above. */
describe('#303 — keyboard week commits through the drag door', () => {
  const week = () => domainWeekKeys(TUE(0))
  const find = (re: RegExp, key: string) =>
    useMew.getState().blocks.find((b) => re.test(b.title) && b.dayKey === key)!
  const reply = () => find(/Reply to Sam/, dayKey(TUE(0)))
  const silentDeps = { moveFocus: () => {}, announce: () => {} }

  it('a keyboard nudge IS a dragMove — same action, same commit, persisted', async () => {
    await fresh(TUE(9, 40))
    const r = reply()
    const real = useMew.getState().dragMove
    const calls: unknown[][] = []
    const spy: typeof real = (...a) => {
      calls.push([...a])
      return real(...a)
    }
    const spoken: string[] = []
    applyWeekKey(
      useMew.getState().blocks,
      week(),
      r,
      { kind: 'nudge', deltaMin: 15, deltaDay: 0 },
      { dragMove: spy, moveFocus: () => {}, announce: (l) => spoken.push(l) }
    )
    expect(calls).toEqual([[r.id, r.dayKey, r.startMin + 15]]) // the one door, once
    const after = useMew.getState().blocks.find((b) => b.id === r.id)!
    expect(after.startMin).toBe(14 * 60 + 45)
    expect(fakeDb.blocks.get(r.id)).toMatchObject({ startMin: 14 * 60 + 45 }) // synced
    expect(lastMsg().body).toMatch(/^Moved — Reply to Sam/) // the door's own voice
    expect(spoken).toEqual(['Reply to Sam, 14:30 to 15:00, moved to 14:45'])
  })

  it('a keyboard day hop rides the same door to the neighbouring day', async () => {
    await fresh(TUE(9, 40))
    const rest = find(/Rest — earned/, dayKey(TUE(0)))
    const spoken: string[] = []
    applyWeekKey(
      useMew.getState().blocks,
      week(),
      rest,
      { kind: 'nudge', deltaMin: 0, deltaDay: 1 },
      { dragMove: useMew.getState().dragMove, moveFocus: () => {}, announce: (l) => spoken.push(l) }
    )
    const after = useMew.getState().blocks.find((b) => b.id === rest.id)!
    expect(after.dayKey).toBe(addDaysKey(dayKey(TUE(0)), 1))
    expect(after.startMin).toBe(18 * 60) // start held through the hop
    expect(spoken).toEqual(['Rest, 18:00 to 19:00, moved to wednesday at 18:00'])
  })

  it('a keyboard resize commits through the door (durationMin arm) and persists', async () => {
    await fresh(TUE(9, 40))
    const r = reply()
    const spoken: string[] = []
    applyWeekKey(
      useMew.getState().blocks,
      week(),
      r,
      { kind: 'resize', deltaMin: 15 },
      { dragMove: useMew.getState().dragMove, moveFocus: () => {}, announce: (l) => spoken.push(l) }
    )
    const after = useMew.getState().blocks.find((b) => b.id === r.id)!
    expect(after.startMin).toBe(14 * 60 + 30) // start untouched
    expect(after.endMin).toBe(15 * 60 + 15) // end grew one step
    expect(fakeDb.blocks.get(r.id)).toMatchObject({ endMin: 15 * 60 + 15 })
    expect(lastMsg().body).toMatch(/^Resized — Reply to Sam now runs 14:30–15:15 \(45 min\)/)
    expect(spoken).toEqual(['Reply to Sam, now 14:30 to 15:15'])
  })

  it('a resize into held time lands as dragged, names it, and offers the length back (owner answer Q3)', async () => {
    await fresh(TUE(9, 40))
    const r = reply()
    // growing 14:30–15:00 to 105 min crosses Walk at 16:00 (held)
    const out = useMew.getState().dragMove(r.id, r.dayKey, r.startMin, 105)
    expect(out).toBe('resized')
    const after = useMew.getState().blocks.find((b) => b.id === r.id)!
    expect(after.endMin).toBe(16 * 60 + 15)
    expect(lastDoneOrMoved()).toMatch(/^Resized — Reply to Sam now runs 14:30–16:15 \(105 min\)/)
    await settle()
    const offer = chat()
      .filter((m) => m.choices?.length)
      .at(-1)!
    const back = offer.choices!.find((c) => c.id === 'back')!
    await useMew.getState().pickChoice(offer.id, back.id)
    await settle()
    expect(useMew.getState().blocks.find((b) => b.id === r.id)!).toMatchObject({
      startMin: 14 * 60 + 30,
      endMin: 15 * 60,
    })
  })

  it("a resized calendar event becomes MEW's own copy the same way a moved one does", async () => {
    await fresh(TUE(9, 40))
    const tue = dayKey(TUE(0))
    const ext = {
      id: 'ext-2',
      title: 'Synced review',
      tag: 'work' as const,
      dayKey: tue,
      startMin: 20 * 60,
      endMin: 20 * 60 + 30,
      protected: true,
      status: 'open' as const,
      calendarRefs: [],
      estimateSource: 'user' as const,
      external: { calId: 'cal-a', eventId: 'evt-2' },
    }
    useMew.setState({ blocks: [...useMew.getState().blocks, ext] })
    const out = useMew.getState().dragMove('ext-2', tue, 20 * 60, 60)
    expect(out).toBe('resized')
    const after = useMew.getState().blocks.find((b) => b.id === 'ext-2')!
    expect(after).toMatchObject({ endMin: 21 * 60 })
    expect(after.external).toBeUndefined()
    expect(lastDoneOrMoved()).toContain(
      'It is your own copy now; your calendar keeps the original.'
    )
  })

  it('same slot at the same length is a noop even with durationMin passed', async () => {
    await fresh(TUE(9, 40))
    const r = reply()
    const chatLen = chat().length
    const out = useMew.getState().dragMove(r.id, r.dayKey, r.startMin, r.endMin - r.startMin)
    expect(out).toBe('noop')
    expect(chat().length).toBe(chatLen)
  })

  it('a resize routes through the edit executor and is undoable (#347 durationMin arm)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const r = reply()
    const origEnd = r.endMin
    // grow 14:30–15:00 to 60 min → 14:30–15:30, clear of Walk at 16:00
    expect(useMew.getState().dragMove(r.id, r.dayKey, r.startMin, 60)).toBe('resized')
    expect(useMew.getState().blocks.find((b) => b.id === r.id)!.endMin).toBe(15 * 60 + 30)
    scriptedModel.chunks = ['undoing… ', 'back.']
    scriptedModel.midTurn = (exec) => exec.undoLast()
    await say('undo that')
    expect(useMew.getState().blocks.find((b) => b.id === r.id)!.endMin).toBe(origEnd)
  })

  it('an edge press never reaches the executor — spoken, not silent, no mutation', async () => {
    await fresh(TUE(9, 40))
    const walk = find(/Walk/, dayKey(TUE(0)))
    const calls: unknown[][] = []
    const spoken: string[] = []
    // Walk sits mid-week on the seeded Tuesday; hop it left past Monday's edge
    applyWeekKey(
      useMew.getState().blocks,
      week(),
      walk,
      { kind: 'nudge', deltaMin: 0, deltaDay: -1 },
      {
        dragMove: (...a) => {
          calls.push(a)
          return useMew.getState().dragMove(...a)
        },
        moveFocus: silentDeps.moveFocus,
        announce: (l) => spoken.push(l),
      }
    )
    expect(calls.length).toBe(1) // Monday is a real day — this one commits
    // …but from Monday, one more hop left is the week's edge: announced, no door call
    const moved = useMew.getState().blocks.find((b) => b.id === walk.id)!
    const calls2: unknown[][] = []
    const spoken2: string[] = []
    applyWeekKey(
      useMew.getState().blocks,
      week(),
      moved,
      { kind: 'nudge', deltaMin: 0, deltaDay: -1 },
      {
        dragMove: (...a) => {
          calls2.push(a)
          return useMew.getState().dragMove(...a)
        },
        moveFocus: silentDeps.moveFocus,
        announce: (l) => spoken2.push(l),
      }
    )
    expect(calls2).toEqual([]) // the edge stopped it before the executor
    expect(spoken2).toEqual(["that's the start of this week — Walk stays on monday"])
    expect(useMew.getState().blocks.find((b) => b.id === walk.id)!.dayKey).toBe(
      addDaysKey(dayKey(TUE(0)), -1)
    )
  })
})

describe('drift and the guard', () => {
  it('catches 12 idle minutes, guards on request, and stays quiet behind the guard', async () => {
    await fresh(TUE(9, 40))
    useMew.setState({ lastActivityMs: TUE(9, 28).getTime() })
    await at(TUE(9, 41))
    const drift = lastNudge('drift')
    expect(drift).toBeDefined()
    expect(drift.body).toMatch(/Still on Q3 deck/)

    act(drift, 'guard')
    expect(useMew.getState().guardUntilMin).toBe(11.5 * 60)
    useMew.setState({ lastActivityMs: TUE(9, 30).getTime() })
    await at(TUE(10, 0))
    expect(nudges('drift')).toHaveLength(1) // guarded — no second check-in
  })
})

describe('the end of the day', () => {
  it('closes the loop in the wind-down, rolls gracefully, and logs the roll', async () => {
    await fresh(TUE(9, 40))
    await at(TUE(18, 5)) // 18:00 wind-down before 18:30 quiet hours
    const cl = lastNudge('close-loop')
    expect(cl).toBeDefined()
    expect(cl.body).toMatch(/isn't done — shall it live/)
    /* Wednesday is the seeded heavy day with no room — the loop still closes
       by finding the next day that CAN hold it, and says so honestly */
    const proposedDay = String(cl.payload!.toDayKey)
    expect(proposedDay > dayKey(TUE(0))).toBe(true)
    if (proposedDay !== addDaysKey(dayKey(TUE(0)), 1)) {
      expect(cl.body).not.toMatch(/tomorrow/)
    }

    const blockId = String(cl.payload!.blockId)
    act(cl, 'roll')
    const s = useMew.getState()
    const original = s.blocks.find((b) => b.id === blockId)!
    expect(original.status).toBe('rolled')
    const rolledTo = s.blocks.find((b) => b.id === original.rolledToId)!
    expect(rolledTo.dayKey).toBe(proposedDay)
    expect(s.memory.findLast((e: MemoryEvent) => e.kind === 'rolled')?.title).toBe(original.title)
  })

  it('quiet hours queue nudges; morning flushes them and the night consolidates', async () => {
    await fresh(TUE(19, 0)) // inside quiet hours — seeded right-size must queue
    expect(nudges('right-size')).toHaveLength(0)
    expect(useMew.getState().queuedNudges.length).toBeGreaterThanOrEqual(1)

    await at(new Date(2026, 5, 10, 8, 45)) // Wednesday morning
    expect(nudges().length).toBeGreaterThanOrEqual(1) // flushed into chat
    expect(useMew.getState().queuedNudges).toHaveLength(0)
    /* rollover logged yesterday's rest honestly (seed leaves work open at 19:00) */
    expect(
      useMew
        .getState()
        .memory.some(
          (e: MemoryEvent) =>
            (e.kind === 'rest_kept' || e.kind === 'rest_skipped') && e.dayKey === dayKey(TUE(0))
        )
    ).toBe(true)
  })

  it('a storage without foldMemory keeps the week through two nights, as the atomic fold does', async () => {
    await fresh(TUE(9, 40))
    /* this fake storage has no foldMemory, so the night takes the fallback
       (save, then delete). An upgraded week: its old summary and one
       completion; a second completion arrives before the next night. */
    const completed = (id: string, day: string, ts: number): MemoryEvent => ({
      id,
      ts,
      kind: 'completed',
      dayKey: day,
      plannedMin: 30,
      deep: true,
    })
    const add = (...es: MemoryEvent[]) => {
      es.forEach((e) => fakeDb.memory.set(e.id, e))
      useMew.setState((s) => ({ memory: [...s.memory, ...es] }))
    }
    const week = () => fakeDb.memory.get('ws:2026-w13:local') as MemoryEvent | undefined
    add(
      {
        id: 'legacy-w13',
        ts: 1,
        kind: 'weekly_summary',
        dayKey: '2026-03-25',
        summary: { completed: 2, rolled: 0, deepMin: 60, restKept: 0, restSkipped: 0, drifts: 0 },
      },
      completed('c3', '2026-03-26', 3)
    )

    await at(new Date(2026, 5, 10, 8, 45)) // night 1
    await settle()
    expect(week()?.summary?.completed).toBe(3)

    add(completed('c4', '2026-03-27', 4))
    await at(new Date(2026, 5, 11, 8, 45)) // night 2: the summary absorbs its own row
    await settle()
    expect(week()?.summary).toMatchObject({ completed: 4, deepMin: 120 })
    expect(['legacy-w13', 'c3', 'c4'].filter((id) => fakeDb.memory.has(id))).toEqual([])
  })
})

describe('clear → fresh start → replan (the restart journey)', () => {
  it('clears only what is MEW’s, offers the fresh start, and shapes again', async () => {
    await fresh(TUE(9, 40))
    const before = useMew.getState().blocks.filter((b) => b.status === 'open').length
    expect(before).toBeGreaterThan(5)

    await say('cleanup my calendar so that i could restart and plan')
    expect(lastMsg().body).toMatch(/^Cleared — \d+ open blocks/)
    const after = useMew
      .getState()
      .blocks.filter((b) => b.status === 'open' && b.dayKey >= dayKey(TUE(0)))
    expect(after).toHaveLength(0)
    /* done mews from earlier today survive — positive only */
    expect(useMew.getState().blocks.some((b) => b.status === 'done')).toBe(true)

    await vi.advanceTimersByTimeAsync(1) // flush the deferred event nudge
    const fs = lastNudge('fresh-start')
    expect(fs).toBeDefined()
    expect(fs.body).toMatch(/blank page/i)
    act(fs, 'shape')
    expect(lastMsg().body).toMatch(/one thing that matters/)

    await say('block 2h for planning tomorrow at 9')
    expect(
      useMew.getState().blocks.some((b) => /planning/i.test(b.title) && b.status === 'open')
    ).toBe(true)
  })

  it('Monday morning opens the fresh-start window on its own', async () => {
    await fresh(new Date(2026, 5, 8, 9, 0)) // Monday 9:00
    await at(new Date(2026, 5, 8, 9, 1)) // the boot tick carried the morning brief (#285)
    const fs = lastNudge('fresh-start')
    expect(fs).toBeDefined()
    /* with seeded history the opener now leads with last week's story (#36);
       the window, the actions, and the footnote are what this test pins */
    expect(fs.body).toMatch(/^last week: /)
    expect(fs.footnote).toContain('Dai, Milkman & Riis')
  })
})

describe('the brain at work', () => {
  it('break-it-smaller: the seeded chronic roller gets a concrete starter', async () => {
    await fresh(TUE(9, 40))
    /* the seed itself contains the pattern: "Inbox sweep" rolled 6× over 3 weeks,
       with an open Inbox sweep block on Thursday — the brain should notice */
    await at(TUE(9, 44)) // the boot tick carried the morning brief (#285) …
    await at(TUE(9, 45)) // … right-size took the next; this one belongs to the roller
    const bs = lastNudge('break-smaller')
    expect(bs).toBeDefined()
    expect(bs.body).toMatch(/"inbox sweep" has rolled forward six times/i)
    expect(bs.footnote).toContain('Bandura & Schunk')

    act(bs, 'starter')
    expect(
      useMew
        .getState()
        .blocks.some((b) => b.title === 'Starter: inbox sweep' && b.status === 'open')
    ).toBe(true)
    expect(lastMsg().body).toMatch(/25-minute starter/)
  })

  it('kinder plan: four heavy weeks → a concrete, applicable shape', async () => {
    await fresh(TUE(9, 40))
    await at(TUE(9, 41)) // boot tick = morning brief (#285); right-size fires here instead
    const todayKey = dayKey(TUE(0))
    /* four trailing weeks at >30% carry */
    const heavy: MemoryEvent[] = []
    for (let w = 1; w <= 4; w++) {
      const mon = addDaysKey(todayKey, -7 * w - 1)
      for (let i = 0; i < 6; i++)
        heavy.push({
          id: uid(),
          ts: TUE(9).getTime(),
          kind: 'completed',
          dayKey: mon,
          plannedMin: 60,
        })
      for (let i = 0; i < 4; i++)
        heavy.push({ id: uid(), ts: TUE(9).getTime(), kind: 'rolled', dayKey: mon, plannedMin: 60 })
    }
    useMew.setState((s) => ({
      memory: [...s.memory, ...heavy],
      /* keep this scenario about the kinder plan: silence the seeded roller
         (drop its open block) and stay active so drift doesn't take the slot.
         right-size stays suppressed by its own 9:41 cooldown. */
      blocks: s.blocks.filter((b) => !/inbox sweep/i.test(b.title) || b.status !== 'open'),
      lastActivityMs: TUE(10, 29).getTime(),
    }))
    await at(TUE(10, 30))
    const kp = lastNudge('kinder-plan')
    expect(kp).toBeDefined()

    act(kp, 'kinder')
    const proposal = lastNudge('kinder-plan')
    expect(proposal.id).not.toBe(kp.id)
    expect(proposal.body).toMatch(/kinder shape/)
    const moves = JSON.parse(String(proposal.payload!.moves))
    expect(moves.length).toBeGreaterThanOrEqual(1)

    act(proposal, 'apply')
    expect(lastMsg().body).toMatch(/^Done — .*The week breathes again/)
    for (const m of moves) {
      const b = useMew.getState().blocks.find((x) => x.id === m.blockId)!
      expect(b.dayKey).toBe(m.toDayKey)
    }
  })

  it('outcome learning: two declined drifts stretch the next check-in to 3× the cooldown', async () => {
    await fresh(TUE(9, 40))
    useMew.setState({ lastActivityMs: TUE(9, 28).getTime() })
    await at(TUE(9, 41))
    expect(nudges('drift')).toHaveLength(1)

    /* the user declines twice (no accepts) → multiplier 3 → 30min base becomes 90 */
    const todayKey = dayKey(TUE(0))
    const declines: MemoryEvent[] = [1, 2].map(() => ({
      id: uid(),
      ts: TUE(9, 50).getTime(),
      kind: 'nudge_outcome',
      dayKey: todayKey,
      nudgeType: 'drift',
      outcome: 'declined',
    }))
    useMew.setState((s) => ({
      memory: [...s.memory, ...declines],
      lastActivityMs: TUE(9, 45).getTime(),
      engine: { ...s.engine, lastDriftBlockId: null },
    }))
    await at(TUE(10, 41)) // 60 min after the first — inside the stretched window
    expect(nudges('drift')).toHaveLength(1)

    useMew.setState((s) => ({
      lastActivityMs: TUE(10, 55).getTime(),
      engine: { ...s.engine, lastDriftBlockId: null },
    }))
    await at(TUE(11, 12)) // 91 min after the first — the stretched window has passed
    expect(nudges('drift')).toHaveLength(2)
  })
})

describe('the mirror', () => {
  it('nudges mirror to notifications only through the notifier port', async () => {
    await fresh(TUE(9, 40))
    expect(mirrors.length).toBeGreaterThanOrEqual(1)
    /* the boot tick is the morning brief — it announces itself by name, and
       the notification body is the brief's first line (#285) */
    expect(mirrors[0].title).toBe('mew — morning brief')
    expect(mirrors[0].body).toMatch(/^today: /)
    /* every other nudge keeps the companion's own title */
    await at(TUE(9, 41)) // right-size
    expect(mirrors.length).toBeGreaterThanOrEqual(2)
    expect(mirrors[mirrors.length - 1].title).toContain('Pixie')
  })
})

/* ── the daily rituals: morning brief & evening wrap (#285) ──────────── */

describe('the daily rituals (#285)', () => {
  const queuedBriefs = () =>
    useMew.getState().queuedNudges.filter((m) => m.nudgeType === 'morning-brief')
  /** same storage, fresh webview — the mid-day relaunch */
  const restartAt = async (d: Date) => {
    vi.setSystemTime(d)
    useMew.setState(
      { ...pristine, lastTickDay: dayKey(d), nowMs: d.getTime(), lastActivityMs: d.getTime() },
      true
    )
    await useMew.getState().hydrate()
  }

  it('the brief fires exactly once per day across an app restart — the key is persisted', async () => {
    await fresh(TUE(9, 40))
    expect(nudges('morning-brief')).toHaveLength(1)
    expect(nudges('morning-brief')[0].body).toMatch(/^today: /)
    /* the dedupe key rides Settings as machine state — already on disk */
    expect(fakeDb.settings?.nudgeLastFired?.['morning-brief']?.key).toBe(dayKey(TUE(0)))

    await restartAt(TUE(10, 30))
    await at(TUE(10, 31))
    expect(nudges('morning-brief')).toHaveLength(1) // the persisted key held
  })

  it('default quiet hours end at 8:30 = default briefMin — the boundary posts at 8:30', async () => {
    await fresh(TUE(8, 29)) // one minute inside quiet hours: the brief is not yet due
    expect(nudges('morning-brief')).toHaveLength(0)
    expect(queuedBriefs()).toHaveLength(0) // not fired at all — nothing parked
    await at(TUE(8, 30)) // the boundary: quiet is over AND the brief is due — straight to chat
    expect(nudges('morning-brief')).toHaveLength(1)
    expect(queuedBriefs()).toHaveLength(0)
  })

  it('a brief due inside quiet hours parks and posts once at the morning flush — never twice', async () => {
    await fresh(TUE(6, 0))
    useMew.getState().updateSettings({ briefMin: 7 * 60 })
    await at(TUE(7, 0)) // due, but 7:00 is quiet: fired into the queue, chat untouched
    expect(nudges('morning-brief')).toHaveLength(0)
    expect(queuedBriefs()).toHaveLength(1)
    await at(TUE(7, 30)) // still quiet — the once-per-day key holds the queue to one
    expect(queuedBriefs()).toHaveLength(1)
    await at(TUE(8, 30)) // quiet ends: the flush delivers exactly one card
    expect(nudges('morning-brief')).toHaveLength(1)
    await at(TUE(8, 31))
    await at(TUE(9, 0))
    expect(nudges('morning-brief')).toHaveLength(1) // engine key + queue never double-post
    expect(queuedBriefs()).toHaveLength(0)
  })

  it('restart while parked: a burned key with no delivered card heals — one brief, never zero, never two', async () => {
    await fresh(TUE(6, 0))
    useMew.getState().updateSettings({ briefMin: 7 * 60 })
    await at(TUE(7, 0)) // parks: key burned, queue holds 1, chat 0
    expect(queuedBriefs()).toHaveLength(1)
    expect(nudges('morning-brief')).toHaveLength(0)
    expect(fakeDb.settings?.nudgeLastFired?.['morning-brief']?.key).toBe(dayKey(TUE(0)))

    /* the queue dies with the app — restart before the morning flush. Chat is
       the source of truth: hydrate sees today's key with no delivered card
       and drops it, so the ritual can fire again (still into the queue). */
    await restartAt(TUE(7, 40))
    await at(TUE(7, 45)) // still quiet — re-fired into the queue, chat untouched
    expect(nudges('morning-brief')).toHaveLength(0)
    expect(queuedBriefs()).toHaveLength(1)
    await at(TUE(8, 30)) // quiet ends: the flush delivers exactly one card
    expect(nudges('morning-brief')).toHaveLength(1)
    await at(TUE(9, 0))
    expect(nudges('morning-brief')).toHaveLength(1) // once — never twice

    /* and the heal never over-corrects: a DELIVERED brief keeps its key
       across yet another restart */
    await restartAt(TUE(9, 30))
    await at(TUE(9, 31))
    expect(nudges('morning-brief')).toHaveLength(1)
  })

  it('a 14:00 launch: the brief lands on the first tick (late is honest); the wrap waits for wrapMin', async () => {
    await fresh(TUE(14, 0))
    expect(nudges('morning-brief')).toHaveLength(1)
    expect(nudges('evening-wrap')).toHaveLength(0)
    useMew.setState({ lastActivityMs: TUE(17, 30).getTime() })
    await at(TUE(17, 30))
    expect(nudges('evening-wrap')).toHaveLength(1)
    expect(lastNudge('evening-wrap').body.split('\n')).toHaveLength(3)
    await at(TUE(17, 45))
    expect(nudges('evening-wrap')).toHaveLength(1) // once a day, the wrap too
  })

  it('the brief mirrors once — named title, first line as body, click lands on the card', async () => {
    await fresh(TUE(9, 40))
    const briefMirrors = mirrors.filter((m) => m.title === 'mew — morning brief')
    expect(briefMirrors).toHaveLength(1)
    expect(briefMirrors[0].body).toMatch(/^today: /)
    expect(briefMirrors[0].body).not.toContain('\n')
    briefMirrors[0].onClick?.()
    expect(useMew.getState().page).toBe('week')
    expect(useMew.getState().scrollToMsgId).toBe(nudges('morning-brief')[0].id)
  })

  it('the wrap mirrors under its own name too', async () => {
    await fresh(TUE(17, 45)) // evening boot: the wrap outranks the (late) brief this tick
    expect(mirrors.filter((m) => m.title === 'mew — evening wrap')).toHaveLength(1)
    expect(mirrors[0].body).toBe(lastNudge('evening-wrap').body.split('\n')[0])
    await at(TUE(17, 46)) // the day never got its brief — late is honest, next tick is its
    expect(nudges('morning-brief')).toHaveLength(1)
  })

  it('settings rows persist and re-schedule: a later briefMin cannot re-fire a fired day', async () => {
    await fresh(TUE(9, 40)) // the boot tick fired the brief
    useMew.getState().updateSettings({ briefMin: 11 * 60 })
    expect(fakeDb.settings?.briefMin).toBe(11 * 60) // persisted
    useMew.setState({ lastActivityMs: TUE(11, 0).getTime() })
    await at(TUE(11, 0))
    await at(TUE(11, 1))
    expect(nudges('morning-brief')).toHaveLength(1)
  })

  it('not yet fired: a same-day move to a later time governs the fire', async () => {
    await fresh(TUE(8, 0)) // inside quiet hours, before briefMin — nothing fired
    expect(queuedBriefs()).toHaveLength(0)
    useMew.getState().updateSettings({ briefMin: 10 * 60 })
    /* stay active through the morning so a drift check-in (higher priority,
       one nudge per tick) never takes the brief's tick */
    useMew.setState({ lastActivityMs: TUE(9, 0).getTime() })
    await at(TUE(9, 0)) // past the old default, before the new time — silent
    expect(nudges('morning-brief')).toHaveLength(0)
    expect(queuedBriefs()).toHaveLength(0)
    useMew.setState({ lastActivityMs: TUE(10, 0).getTime() })
    await at(TUE(10, 0))
    expect(nudges('morning-brief')).toHaveLength(1)
  })
})

/* ── the sustenance scaffold (#299, v0.5 16b): fed and paced by default ──
   Since PLANNER slice 6 (owner answer Q4: what MEW starts itself waits for a
   tap) the scaffold folds into the morning day proposal: the day's missing
   meals and breather are offered in one message after the brief, and land
   on the owner's tap. The whole suite runs the keyless rules floor, so every
   pin here doubles as the keyless-identical proof: the proposal is pure
   domain + executor and never consults a model. */

describe('the sustenance scaffold (#299), offered through the day proposal', () => {
  const TODAY = () => dayKey(TUE(0))
  const proposals = () => chat().filter(isDayProposal)
  const planCards = () => chat().filter((m) => m.role === 'tool' && m.tool?.name === 'plan')
  const titled = (title: string) =>
    useMew.getState().blocks.filter((b) => b.dayKey === TODAY() && b.title === title)
  /** same storage, fresh webview — the mid-day relaunch (the rituals' helper) */
  const restartAt = async (d: Date) => {
    vi.setSystemTime(d)
    useMew.setState(
      { ...pristine, lastTickDay: dayKey(d), nowMs: d.getTime(), lastActivityMs: d.getTime() },
      true
    )
    await useMew.getState().hydrate()
  }

  it('the seeded morning offers only what it lacks — dinner + a breather, one message; the tap lands them through the executor', async () => {
    await fresh(TUE(9, 40))
    const weekBefore = JSON.stringify(useMew.getState().blocks)
    /* the seeded Tuesday already holds a lunch: no second lunch, ever */
    expect(proposals()).toHaveLength(1)
    const msg = proposals()[0]
    expect(msg.body).toBe(PROPOSED_SEED)
    expect(msg.choices!.map((c) => c.label)).toEqual(['use this day', 'keep the day as it is'])
    /* one message, straight after the brief; the week is as it was */
    expect(chat().indexOf(msg)).toBe(chat().indexOf(lastNudge('morning-brief')) + 1)
    expect(JSON.stringify(useMew.getState().blocks)).toBe(weekBefore)
    expect(planCards()).toHaveLength(0)
    expect(fakeDb.settings?.nudgeLastFired?.['day-proposal']?.key).toBe(TODAY())

    await useTheDay()
    const day = useMew.getState().blocks.filter((b) => b.dayKey === TODAY())
    expect(day.filter((b) => mealClassOf(b.title) === 'lunch')).toHaveLength(1)
    expect(titled('Dinner')).toHaveLength(1)
    expect(titled('Dinner')[0]).toMatchObject({
      tag: 'private',
      protected: false,
      status: 'open',
      startMin: 19 * 60,
      endMin: 20 * 60,
      placedBy: 'sustenance',
    })
    expect(titled('Breather')).toHaveLength(1)
    expect(titled('Breather')[0]).toMatchObject({
      tag: 'rest',
      protected: false,
      startMin: 12 * 60,
      endMin: 12 * 60 + 15,
      placedBy: 'pacing',
    })
    /* the executor's receipt precedes the line (#282/#294: the card IS the
       proof the apply went through the plan door) */
    expect(planCards()).toHaveLength(1)
    expect(planCards()[0].tool).toMatchObject({
      name: 'plan',
      verb: 'placing blocks',
      state: 'done',
    })
    expect(lastMsg().body).toBe(
      'Today is set: breather 12:00–12:15 · dinner 19:00–20:00. "undo that" takes it back in one step.'
    )
    expect(chat().indexOf(planCards()[0])).toBeLessThan(chat().indexOf(lastMsg()))
    /* nothing celebrated — a mew is a completion */
    expect(nudges('celebrate')).toHaveLength(0)
  })

  it('once per day across a restart: the persisted key holds, the one proposal stays one', async () => {
    await fresh(TUE(9, 40))
    await restartAt(TUE(10, 30))
    await at(TUE(10, 31))
    expect(proposals()).toHaveLength(1) // the stored message, not a fresh one
    expect(titled('Dinner')).toHaveLength(0) // still waiting for the tap
  })

  it('heal, direction one: a burned key with no proposal in chat re-arms — one pass, never zero', async () => {
    await fresh(TUE(8, 0)) // pre-brief boot: nothing fired yet
    await say('clear today') // the day empties — no meal-class block remains
    await at(TUE(8, 31))
    expect(proposals()).toHaveLength(1)
    /* the crash window the heal exists for: the key persisted, the message
       never made it to disk */
    for (const [id, m] of [...fakeDb.chat])
      if (isDayProposal(m as ChatMessage)) fakeDb.chat.delete(id)
    await restartAt(TUE(9, 0))
    expect(proposals()).toHaveLength(1) // re-ran once — late is honest, never twice
    expect(proposals()[0].body).toMatch(/A shape for today: lunch \d+:\d\d–\d+:\d\d · .*dinner /)
    expect(fakeDb.settings?.nudgeLastFired?.['day-proposal']?.key).toBe(TODAY())
  })

  it('heal, direction two: the proposal alone keeps the key — a cleared day never re-proposes', async () => {
    await fresh(TUE(9, 40)) // proposal delivered
    await useTheDay()
    await say('clear today') // the user unwinds the day; the proposal stays in chat
    expect(titled('Dinner')).toHaveLength(0)
    await restartAt(TUE(11, 0))
    await at(TUE(11, 1))
    expect(proposals()).toHaveLength(1) // chat as truth: it already spoke today
    expect(titled('Dinner')).toHaveLength(0)
  })

  it('off, with no planner rules: byte-identical week, no proposal, no card — the rituals themselves untouched', async () => {
    await fresh(TUE(8, 0))
    useMew.getState().updateSettings({ sustenance: 'off' })
    const weekBefore = JSON.stringify(useMew.getState().blocks)
    const chatBefore = chat().length
    await at(TUE(8, 31))
    expect(JSON.stringify(useMew.getState().blocks)).toBe(weekBefore)
    expect(proposals()).toHaveLength(0)
    expect(planCards()).toHaveLength(0)
    expect(nudges('morning-brief')).toHaveLength(1)
    /* the tick adds only the engine's own nudge cards (brief; the seeded
       heavy tomorrow earns right-size) — never a mew or tool row */
    for (const m of chat().slice(chatBefore)) expect(m.role).toBe('nudge')
  })

  it('a fully-fed morning stays silent — the key still burns (checked, not needed)', async () => {
    await fresh(TUE(8, 0))
    await say('block 1h for dinner today at 7pm') // lunch is seeded; dinner is yours now
    const cardsBefore = planCards().length // the turn's own receipt
    const blocksBefore = useMew.getState().blocks.length
    await at(TUE(8, 31))
    expect(useMew.getState().blocks.length).toBe(blocksBefore) // no meals, no breathers
    expect(proposals()).toHaveLength(0)
    expect(planCards()).toHaveLength(cardsBefore)
    expect(fakeDb.settings?.nudgeLastFired?.['day-proposal']?.key).toBe(TODAY())
  })

  it('a remembered "lunch is always at 1pm" personalizes the proposal end-to-end', async () => {
    await fresh(TUE(8, 0))
    await say('remember that lunch is always at 1pm')
    await say('clear today')
    await at(TUE(8, 31))
    expect(proposals()[0].body).toContain('lunch 13:00–')
    await useTheDay()
    expect(titled('Lunch')).toHaveLength(1)
    expect(titled('Lunch')[0].startMin).toBe(13 * 60)
  })
})

/* #323 — meals stay sane under packing/reshape. The live pin: "how can dinner
   be 6pm are you stupid?" A model plan_blocks reshape with explicit startMin
   skips the scorer; the executor's meal guardrail reads it regardless of path.
   Since PLANNER slice 1b (owner answer Q5) the time lands as asked, named, with
   the in-window slot one tap away; a time in the user's own words is named once. */
describe('#323 — meals stay sane under packing/reshape', () => {
  const TODAY = () => dayKey(TUE(0))
  const meal = (cls: 'lunch' | 'dinner') =>
    useMew
      .getState()
      .blocks.find(
        (b) => b.dayKey === TODAY() && mealClassOf(b.title) === cls && b.status === 'open'
      )

  /* PLANNER slice 1b (owner answer Q5): the model's time lands as asked, the
     reply names the window it sits outside, and the in-window slot waits as a
     one-tap alternative the owner can take */
  it('a model reshape squeezing lunch late lands as asked, named, with the in-window slot one tap away', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' }) // the scripted model path
    // empty today so the reshape starts clean (no de-dup with the seeded lunch)
    useMew.setState((s) => ({ blocks: s.blocks.filter((b) => b.dayKey !== TODAY()) }))
    let result = ''
    scriptedModel.chunks = ['reshaping your afternoon.']
    scriptedModel.midTurn = (exec) => {
      // the transcript itself: MEW squeezed lunch to 15:19 and placed dinner
      // 18:15 — both derived by the model, neither startStated
      result = exec.plan({
        places: [
          { title: 'Lunch', tag: 'private', dayOffset: 0, startMin: 15 * 60 + 19, durationMin: 45 },
          {
            title: 'Dinner',
            tag: 'private',
            dayOffset: 0,
            startMin: 18 * 60 + 15,
            durationMin: 60,
          },
        ],
        frees: [],
      })
    }
    await say('pack my afternoon')
    await settle()

    const lunch = meal('lunch')!
    const dinner = meal('dinner')!
    expect([lunch.startMin, dinner.startMin]).toEqual([15 * 60 + 19, 18 * 60 + 15]) // as asked
    expect(result).toMatch(/lunch sits outside its usual window/i)
    // dinner at 18:15 sits two hours past the lunch as asked: sane, so no note and no chip
    expect(result).not.toMatch(/dinner (sits|lands)/i)
    expect(chat().some((m) => m.choices?.length && m.body.startsWith('Dinner is held'))).toBe(false)
    expect(result).toMatch(/the other option is one tap away on screen/)

    // the lunch chip: its pick moves the same block into the noon window
    const offer = chat().find(
      (m) => m.choices?.length && m.body.startsWith('Lunch is held today 15:19')
    )!
    expect(offer.choices![1].preview!.notes).toEqual([
      { kind: 'window', text: 'lunch sits outside its usual window' },
    ])
    await useMew.getState().pickChoice(offer.id, offer.choices![0].id)
    await settle()
    const moved = meal('lunch')!
    expect(moved.id).toBe(lunch.id)
    expect(moved.startMin).toBeGreaterThanOrEqual(12 * 60)
    expect(moved.endMin).toBeLessThanOrEqual(14 * 60)
  })

  it("a meal time in the user's own words is honored and named once — keyless (keyless-identical)", async () => {
    await fresh(TUE(8, 0)) // pre-brief boot, no key: the deterministic floor
    await say('block 1h for dinner today at 5pm') // 17:00 — out of window, but their word
    const dinner = meal('dinner')!
    expect(dinner).toBeDefined()
    expect(dinner.startMin).toBe(17 * 60) // kept exactly — the stated time wins
    expect(dinner.endMin).toBe(18 * 60)
    expect(lastMsg().body).toMatch(/dinner/i)
    expect(lastMsg().body).toMatch(/yours|your call/i)
  })

  it('an in-window meal is placed exactly, with no correction aside — byte-identical to today', async () => {
    await fresh(TUE(8, 0))
    await say('clear today')
    await say('block 45m for lunch today at 1pm') // 13:00 — squarely in the lunch window
    const lunch = meal('lunch')!
    expect(lunch).toBeDefined()
    expect(lunch.startMin).toBe(13 * 60)
    expect(lunch.endMin).toBe(13 * 60 + 45)
    // the guardrail found it sane and stayed silent — no shift, no warn aside
    expect(lastMsg().body).not.toMatch(/usual window|real room|your call/i)
  })
})

/* ── the brain is optional-path: off = invisible, on = a sense ───────── */

describe('brain senses', () => {
  it('brain off (the default): completing a block writes nothing anywhere new', async () => {
    await fresh(TUE(9, 40))
    const deck = useMew
      .getState()
      .blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === dayKey(TUE(9, 40)))!
    useMew.getState().toggleComplete(deck.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(brainFake.ingests).toHaveLength(0)
  })

  it('brain on: a completion ingests the task page with the day timeline', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    await useMew.getState().brainReady() // PERF 2: its stack loads on first brain use
    const deck = useMew
      .getState()
      .blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === dayKey(TUE(9, 40)))!
    useMew.getState().toggleComplete(deck.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(brainFake.ingests.map((p) => p.slug)).toContain('task/q3-deck')
    await vi.advanceTimersByTimeAsync(60_000) // drain the chat batcher's window
  })

  it('chat turns batch into one quiet-minute write, nudges stay out', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    await useMew.getState().brainReady() // PERF 2: its stack loads on first brain use
    brainFake.reset()
    await say('block 30m for inbox today at 15')
    expect(brainFake.ingests.filter((p) => p.slug.startsWith('week/'))).toHaveLength(0) // debounce open
    await vi.advanceTimersByTimeAsync(60_000)
    const weekWrites = brainFake.ingests.filter((p) => p.slug.startsWith('week/'))
    expect(weekWrites).toHaveLength(1) // user turn + mew reply coalesced
  })

  it('two coalesced dock steps persist and feed the brain their latest receipt', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    await useMew.getState().brainReady()
    await say('block 60m for Dock proof today at 20')
    const block = useMew.getState().blocks.find((b) => /^dock proof$/i.test(b.title))
    expect(block, 'the owner-created block is present before the taps').toBeDefined()
    if (!block) return
    brainFake.reset()

    expect(
      useMew.getState().dragMove(block.id, block.dayKey, block.startMin, 75, `dock:${block.id}`)
    ).toBe('resized')
    await vi.advanceTimersByTimeAsync(0)
    expect(
      useMew.getState().dragMove(block.id, block.dayKey, block.startMin, 90, `dock:${block.id}`)
    ).toBe('resized')
    await vi.advanceTimersByTimeAsync(0)

    const receipts = fakeDb.chatAsc().filter((m) => /^Resized — dock proof/i.test(m.body))
    expect(receipts, 'one stored receipt holds the second tap').toHaveLength(1)
    expect(receipts[0].body).toContain('(90 min)')

    await vi.advanceTimersByTimeAsync(60_000)
    const writes = brainFake.ingests.filter((p) => p.slug.startsWith('week/'))
    expect(writes, 'the run of taps is one day-page write').toHaveLength(1)
    const lines = writes[0].timeline?.filter((t) => /^mew: Resized — dock proof/i.test(t.summary))
    expect(lines, 'the brain hears the latest words, not the first tap').toEqual([
      expect.objectContaining({ summary: expect.stringContaining('(90 min)') }),
    ])
  })

  it('desktop sidecar: the shell handshake turns the brain on, Settings untouched', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:43217', token: 'gbrain_fresh' })
    const deck = useMew
      .getState()
      .blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === dayKey(TUE(9, 40)))!
    useMew.getState().toggleComplete(deck.id)
    await vi.advanceTimersByTimeAsync(0)
    expect(brainFake.ingests.map((p) => p.slug)).toContain('task/q3-deck')
    expect(brainCfg.current!.url()).toBe('http://127.0.0.1:43217')
    /* zero user setup also means zero settings mutation — suggest, don't seize */
    expect(useMew.getState().settings.brainEnabled).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000) // drain the chat batcher's window
  })

  it('desktop sidecar: a restart hands over fresh credentials; explicit Settings outrank both', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:1000', token: 'gbrain_a' })
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:2000', token: 'gbrain_b' })
    expect(brainCfg.current!.url()).toBe('http://127.0.0.1:2000')
    expect(brainCfg.current!.token()).toBe('gbrain_b')
    useMew
      .getState()
      .updateSettings({ brainEnabled: true, brainUrl: 'http://my-brain:9999', brainToken: 'mine' })
    expect(brainCfg.current!.url()).toBe('http://my-brain:9999')
    expect(brainCfg.current!.token()).toBe('mine')
    await vi.advanceTimersByTimeAsync(30_000) // drain the queued desktop backup — no ghost timer across tests
  })

  it('desktop sidecar: the rulebook is live too — a brain-held rule shapes the plan, Settings still off', async () => {
    /* the named failure mode of a half-on sidecar: senses writing while the
       always-on rulebook stays dark. The rule lives ONLY in the brain, so the
       sole path to the plan is handshake → pref-cache refresh → resolveTaskSpec. */
    desktopFake.tauri = true
    brainFake.prefs = [
      { kind: 'time-default', match: 'gym', value: 'starts 07:00', stated: 'gym is always at 7am' },
    ]
    await fresh(TUE(9, 40))
    /* the brainRecords switch off: this is the read path for memory kept on
       the device. With it on (the desktop default), the move takes the
       brain's rule into the local copy instead (brain-migrate.test.ts) */
    useMew.getState().updateSettings({ brainRecords: false })
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:43217', token: 'gbrain_fresh' })
    await vi.advanceTimersByTimeAsync(0) // the handshake's listPrefs settles
    await say('add gym tomorrow')
    const tomorrow = addDaysKey(dayKey(TUE(9, 40)), 1)
    const gym = useMew.getState().blocks.find((b) => b.dayKey === tomorrow && /gym/i.test(b.title))!
    expect(gym.startMin).toBe(7 * 60) // the standing rule chose the slot
    expect(lastMsg().body).toContain('(your standing rule)')
    expect(useMew.getState().settings.brainEnabled).toBe(false) // sidecar-only, zero settings mutation
    await vi.advanceTimersByTimeAsync(60_000) // drain the chat batcher
  })

  it('desktop sidecar: shell lifecycle beats land in state — a dead brain is visibly dead (#249)', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    expect(useMew.getState().brainSidecar).toBe('off') // no beat yet
    desktopFake.brainBeat?.('starting')
    expect(useMew.getState().brainSidecar).toBe('starting')
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:43217', token: 'gbrain_fresh' })
    expect(useMew.getState().brainSidecar).toBe('connected')
    expect(brainCfg.current!.enabled()).toBe(true)
    /* the child dies, the shell respawns, then spends its restart budget:
       retrying keeps the brain effective (fresh credentials are imminent) */
    desktopFake.brainBeat?.('retrying')
    expect(useMew.getState().brainSidecar).toBe('retrying')
    expect(brainCfg.current!.enabled()).toBe(true)
    /* the final give-up hands back the floor: recall/senses stop dialing the
       dead port, and the prompt gets its <brain-recall off/> marker */
    desktopFake.brainBeat?.('unavailable')
    expect(useMew.getState().brainSidecar).toBe('unavailable')
    expect(brainCfg.current!.enabled()).toBe(false)
    /* the beats are display state only — they never mutate Settings */
    expect(useMew.getState().settings.brainEnabled).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000) // drain the handshake's chat batcher window
  })
})

/* ── backfill on connect: a brain is offered what it missed, exactly once ── */

describe('brain backfill on connect (#249 fix 4)', () => {
  /* the seed carries 3 earlier weeks × 5 days × 2 block events with the full
     block shape (title/tag/times) — the replayable history of a fresh install.
     Same-week seeded events carry no titles, so they honestly stay local. */
  const SEEDED_REPLAYABLE = 30

  it('the first sidecar handshake replays the recent history, oldest first — and claims the ledger before sending', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    ownersWeek(useMew, fakeDb) // task 108: the history is the owner's
    expect(brainFake.ingests).toHaveLength(0)
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:43217', token: 'gbrain_x' })
    /* each event is claimed ahead of its send (the first claim lands
       synchronously with the handshake) — a quit mid-replay can only lose
       the event in flight, never double one */
    expect(useMew.getState().settings.brainBackfillAt?.sidecar).toBeGreaterThan(0)
    await settle()
    const replayed = brainFake.ingests.map((p) => p.slug)
    expect(replayed).toHaveLength(SEEDED_REPLAYABLE)
    expect(replayed[0]).toBe('task/deep-work') // three Mondays back — history reads forward
    expect(replayed.at(-1)).toBe('task/q3-deck') // last Friday's late polish
    /* a sidecar restart hands fresh credentials — nothing is offered twice */
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:50000', token: 'gbrain_y' })
    await settle()
    expect(brainFake.ingests).toHaveLength(SEEDED_REPLAYABLE)
    await vi.advanceTimersByTimeAsync(30_000) // drain the settings-claim backup timer
  })

  it('events that land while the brain is down are replayed on the next connect — never twice', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:43217', token: 'gbrain_x' })
    await settle()
    const afterConnect = brainFake.ingests.length
    /* the shell spends its restart budget — the brain is off for the session */
    desktopFake.brainBeat?.('unavailable')
    await at(TUE(9, 41))
    const deck = useMew
      .getState()
      .blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === dayKey(TUE(9, 41)))!
    useMew.getState().toggleComplete(deck.id)
    await settle()
    expect(brainFake.ingests).toHaveLength(afterConnect) // live ingest no-ops, event NOT claimed
    /* next launch's shell spawns fresh: exactly the missed mew is replayed */
    await at(TUE(9, 42))
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:50001', token: 'gbrain_z' })
    await settle()
    expect(brainFake.ingests).toHaveLength(afterConnect + 1)
    expect(brainFake.ingests.at(-1)!.slug).toBe('task/q3-deck')
    /* and only once — the replay claimed it */
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:50002', token: 'gbrain_w' })
    await settle()
    expect(brainFake.ingests).toHaveLength(afterConnect + 1)
    await vi.advanceTimersByTimeAsync(30_000)
  })

  it('the ledger is per-brain: a newly configured endpoint gets the history the sidecar already saw', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    ownersWeek(useMew, fakeDb) // task 108: the history is the owner's
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:43217', token: 'gbrain_x' })
    await settle()
    expect(brainFake.ingests).toHaveLength(SEEDED_REPLAYABLE)
    await at(TUE(9, 41))
    /* the user points MEW at their own brain — it has seen NONE of this */
    useMew
      .getState()
      .updateSettings({ brainEnabled: true, brainUrl: 'http://my-brain:9999', brainToken: 'mine' })
    await settle()
    expect(brainFake.ingests).toHaveLength(SEEDED_REPLAYABLE * 2)
    expect(
      useMew.getState().settings.brainBackfillAt?.['endpoint:http://my-brain:9999']
    ).toBeGreaterThan(0)
    /* toggling back falls to the sidecar, whose ledger is current — no re-offer */
    useMew.getState().updateSettings({ brainEnabled: false })
    await settle()
    expect(brainFake.ingests).toHaveLength(SEEDED_REPLAYABLE * 2)
    await vi.advanceTimersByTimeAsync(30_000)
  })

  it('a quit mid-replay resumes where it left off — the tail is not forfeited, nothing rides twice', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    ownersWeek(useMew, fakeDb) // task 108: the history is the owner's
    /* the app "quits" at event 10: its send never settles, the loop parks */
    brainFake.ingestImpl = (page) => {
      brainFake.ingests.push(page)
      if (brainFake.ingests.length === 10) return new Promise(() => {})
    }
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:43217', token: 'gbrain_x' })
    await settle()
    expect(brainFake.ingests).toHaveLength(10) // claimed+sent 1–10; 11–30 still unsent
    /* relaunch: same storage (the per-event claims persisted), fresh webview */
    brainFake.ingestImpl = null
    setSidecarBrain(null)
    vi.setSystemTime(TUE(9, 45))
    useMew.setState(
      {
        ...pristine,
        lastTickDay: dayKey(TUE(9, 45)),
        nowMs: TUE(9, 45).getTime(),
        lastActivityMs: TUE(9, 45).getTime(),
      },
      true
    )
    await useMew.getState().hydrate()
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:60000', token: 'gbrain_next' })
    await settle()
    /* the mark stopped at event 10, so the resume offers exactly 11–30 */
    expect(brainFake.ingests).toHaveLength(SEEDED_REPLAYABLE)
    const identities = brainFake.ingests.map((p) =>
      JSON.stringify((p as { timeline?: unknown }).timeline ?? p.slug)
    )
    expect(new Set(identities).size).toBe(identities.length) // every event exactly once
    await vi.advanceTimersByTimeAsync(30_000)
  })

  it('a brain switch mid-replay aborts the old pass — each brain still gets every event exactly once', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    ownersWeek(useMew, fakeDb) // task 108: the history is the owner's
    /* at event 5 of the sidecar replay, the user points MEW at their own
       brain — the port reads config live, so an unguarded loop would leak
       the remainder onto the NEW brain under the OLD ledger key */
    brainFake.ingestImpl = (page) => {
      brainFake.ingests.push(page)
      if (brainFake.ingests.length === 5) {
        useMew.getState().updateSettings({
          brainEnabled: true,
          brainUrl: 'http://my-brain:9999',
          brainToken: 'mine',
        })
      }
    }
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:43217', token: 'gbrain_x' })
    await settle()
    /* sidecar stream stopped at the switch (5); the endpoint ran its own
       clean full pass (30) under its own key — no event doubled on it */
    expect(brainFake.ingests).toHaveLength(5 + SEEDED_REPLAYABLE)
    /* switching back resumes the sidecar exactly where its ledger stopped:
       events 6–30 (25 more), so both brains end at every event exactly once
       — 30 each, 60 sends total */
    brainFake.ingestImpl = null
    useMew.getState().updateSettings({ brainEnabled: false })
    await settle()
    expect(brainFake.ingests).toHaveLength(SEEDED_REPLAYABLE * 2)
    await vi.advanceTimersByTimeAsync(30_000)
  })

  it('a second connect beat mid-replay supersedes the first pass — no event rides twice', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    ownersWeek(useMew, fakeDb) // task 108: the history is the owner's
    /* the endpoint event and the snapshot pull can land together; a sidecar
       can also restart while the first replay drains — same shape */
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:43217', token: 'gbrain_a' })
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:43218', token: 'gbrain_b' })
    await settle()
    expect(brainFake.ingests).toHaveLength(SEEDED_REPLAYABLE)
    const identities = brainFake.ingests.map((p) =>
      JSON.stringify((p as { timeline?: unknown }).timeline ?? p.slug)
    )
    expect(new Set(identities).size).toBe(identities.length)
    await vi.advanceTimersByTimeAsync(30_000)
  })

  it('the ledger survives a restart: a reload replays nothing it already offered', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    ownersWeek(useMew, fakeDb) // task 108: the history is the owner's
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:43217', token: 'gbrain_x' })
    await settle()
    expect(brainFake.ingests).toHaveLength(SEEDED_REPLAYABLE)
    await vi.advanceTimersByTimeAsync(30_000)
    /* the app restarts: storage persists, the webview state does not */
    brainFake.reset()
    setSidecarBrain(null)
    vi.setSystemTime(TUE(9, 45))
    useMew.setState(
      {
        ...pristine,
        lastTickDay: dayKey(TUE(9, 45)),
        nowMs: TUE(9, 45).getTime(),
        lastActivityMs: TUE(9, 45).getTime(),
      },
      true
    )
    await useMew.getState().hydrate()
    desktopFake.brainReady?.({ url: 'http://127.0.0.1:60000', token: 'gbrain_next' })
    await settle()
    expect(brainFake.ingests).toHaveLength(0) // the persisted mark: everything already offered
  })
})

/* ── recall honesty: "didn't answer" is not "answered empty" (#249 fix 6) ── */

describe('recall honesty — degraded vs empty', () => {
  it('query_brain, brain answered empty: the honest miss names the brain as checked', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    await settle() // let the enable-connect replay drain out of the way
    brainFake.recallImpl = () => []
    const out = await useMew.getState().queryBrain('how did the pottery class go last week')
    expect(out).toContain('I looked through that week and the brain')
    expect(out).toContain('the brain holds other things')
    expect(out).not.toContain(`stayed quiet`)
  })

  it("query_brain, brain errored: MEW says it's on-device, the brain didn't answer — never that it was empty (#329)", async () => {
    await fresh(TUE(9, 40))
    ownersWeek(useMew, fakeDb) // task 108: the history is the owner's
    useMew.getState().updateSettings({ brainEnabled: true })
    await settle()
    brainFake.recallImpl = () => {
      throw new Error('brain down')
    }
    const out = await useMew.getState().queryBrain('how did the pottery class go last week')
    /* reframed still-helpful (#329): leads with the on-device floor, names the
       silent brain honestly, never passes its silence off as an empty history */
    expect(out).toContain('running on what I know on-device')
    expect(out).toContain(`the brain stayed quiet just now`)
    expect(out).not.toContain('and the brain')
  })

  it('query_brain, brain hung: the race frees the answer at ~2500ms (raised from 1200) and says so', async () => {
    await fresh(TUE(9, 40))
    ownersWeek(useMew, fakeDb) // task 108: the history is the owner's
    useMew.getState().updateSettings({ brainEnabled: true })
    await settle()
    brainFake.recallImpl = () => new Promise<string[]>(() => {})
    let out: string | undefined
    void useMew
      .getState()
      .queryBrain('how did the pottery class go last week')
      .then((s) => {
        out = s
      })
    await vi.advanceTimersByTimeAsync(2_400)
    expect(out).toBeUndefined() // still waiting well past the old 1200ms bound
    await vi.advanceTimersByTimeAsync(200)
    expect(out).toContain(`stayed quiet`)
  })

  it('chat turn: a hung brain marks the context degraded — the model is told recall is missing, not empty', async () => {
    const { contextBlock } = await import('../../adapters/model/types')
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true, modelLocation: 'local' })
    await settle()
    brainFake.recallImpl = () => new Promise<string[]>(() => {})
    scriptedModel.chunks = ['okay.']
    const p = say('what do you remember about my gym weeks?')
    await vi.advanceTimersByTimeAsync(1_500) // the turn's tight race frees the context
    await p
    expect(scriptedModel.lastCtx?.recallDegraded).toBe(true)
    expect(contextBlock(scriptedModel.lastCtx!)).toContain('<brain-recall degraded')
    await vi.advanceTimersByTimeAsync(60_000) // drain the chat batcher
  })

  it('chat turn: a real empty answer stays silent — absence that means itself', async () => {
    const { contextBlock } = await import('../../adapters/model/types')
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true, modelLocation: 'local' })
    await settle()
    brainFake.recallImpl = () => []
    scriptedModel.chunks = ['okay.']
    await say('what do you remember about my gym weeks?')
    expect(scriptedModel.lastCtx?.recallDegraded).toBe(false)
    expect(contextBlock(scriptedModel.lastCtx!)).not.toContain('<brain-recall')
    await vi.advanceTimersByTimeAsync(60_000)
  })
})

/* ── preferences: stated once, applied every turn ─────────────────────── */

describe('remember (the standing rulebook)', () => {
  it('floor path: "remember that gym is always at 7am" persists and reaches the pref slice', async () => {
    const { prefLinesFrom } = await import('../store')
    await fresh(TUE(9, 40))
    await say('remember that gym is always at 7am')
    expect(lastMsg().body).toBe('Remembered — gym starts 07:00.')
    const ev = useMew.getState().memory.findLast((e: MemoryEvent) => e.kind === 'preference')!
    expect(ev.pref).toMatchObject({ kind: 'time-default', match: 'gym', value: 'starts 07:00' })
    const lines = prefLinesFrom(useMew.getState().memory, null)
    /* PLANNER slice 2: "match → value"; the owner's words stay in memory */
    expect(lines).toEqual(['gym → starts 07:00'])
  })

  it('upsert: restating replaces — one line, newest value wins', async () => {
    const { prefLinesFrom } = await import('../store')
    await fresh(TUE(9, 40))
    await say('remember that gym is always at 7am')
    await say('remember that gym is always at 8am')
    const lines = prefLinesFrom(useMew.getState().memory, null)
    expect(lines.filter((l) => l.startsWith('gym →'))).toHaveLength(1)
    expect(lines[0]).toContain('starts 08:00')
  })

  it('one-off moves write zero prefs', async () => {
    await fresh(TUE(9, 40))
    await say('move gym to 8 today')
    expect(useMew.getState().memory.some((e: MemoryEvent) => e.kind === 'preference')).toBe(false)
  })

  it('brain on: the pref page rides to the brain with the upsert slug', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset()
    await say('remember that the standup always takes 15 min')
    await vi.advanceTimersByTimeAsync(0)
    expect(brainFake.ingests.map((p) => p.slug)).toContain('pref/duration-default-standup')
    await vi.advanceTimersByTimeAsync(60_000) // drain the chat batcher
  })
})

/* ── #329: the on-device floor carries learn→apply, brain-off and degraded ──
   The always-local pillar's core promise: MEW knows you with no brain at all,
   and a brain that goes dark mid-session never drops what it already learned —
   the local memory floor carries the rule to placement either way. */

describe('#329 — always-local: learn→apply works on the on-device floor', () => {
  it('brain OFF: a confirmed rule forms, persists locally, and prefills placement — nothing leaves the device', async () => {
    await fresh(TUE(9, 40)) // no Settings opt-in, no sidecar — the brain is off
    await say('remember that gym is always at 7am')
    /* the rule is durable on-device (the memory event IS the floor's rulebook) */
    const ev = useMew.getState().memory.findLast((e: MemoryEvent) => e.kind === 'preference')!
    expect(ev.pref).toMatchObject({ kind: 'time-default', match: 'gym', value: 'starts 07:00' })
    expect(brainFake.ingests).toHaveLength(0) // brain off — the rule never left the device
    /* and it APPLIES with brainOn()===false: the standing rule chooses the slot */
    await say('add gym tomorrow')
    const tomorrow = addDaysKey(dayKey(TUE(9, 40)), 1)
    const gym = useMew.getState().blocks.find((b) => b.dayKey === tomorrow && /gym/i.test(b.title))!
    expect(gym.startMin).toBe(7 * 60)
    expect(lastMsg().body).toContain('(your standing rule)')
  })

  it('brain ON but degraded (writes swallowed, recall empty): learning is not dropped — the floor carries it', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    await settle() // let the enable-connect replay drain
    /* the degraded port: ingests are swallowed (write failure) and listPrefs
       comes back empty (the graph can't answer) — exactly the silent-disconnect
       shape #249 describes */
    brainFake.dropIngests = true
    brainFake.prefs = []
    await say('remember that gym is always at 7am')
    await settle()
    /* the local memory event still landed — a degraded brain never drops learning */
    const ev = useMew.getState().memory.findLast((e: MemoryEvent) => e.kind === 'preference')!
    expect(ev.pref).toMatchObject({ match: 'gym', value: 'starts 07:00' })
    /* and the rule still applies: activePrefsFrom falls back to memory when the
       brain's pref list is empty, so placement honors it despite the dark graph */
    await say('add gym tomorrow')
    const tomorrow = addDaysKey(dayKey(TUE(9, 40)), 1)
    const gym = useMew.getState().blocks.find((b) => b.dayKey === tomorrow && /gym/i.test(b.title))!
    expect(gym.startMin).toBe(7 * 60)
    expect(lastMsg().body).toContain('(your standing rule)')
    await vi.advanceTimersByTimeAsync(60_000) // drain the chat batcher
  })
})

/* ── delegation: recurring task×person pairs, suggested at week-shaping ── */

describe('delegate (handoff candidates)', () => {
  const MON = (h: number, m = 0) => new Date(2026, 5, 8, h, m)
  const drain = () => vi.advanceTimersByTimeAsync(0)
  const seedHistory = () => {
    const now = useMew.getState().nowMs
    const mkEv = (daysAgo: number, title: string) => ({
      id: `dlg-${daysAgo}-${title}`,
      ts: now - daysAgo * 24 * 60 * 60 * 1000,
      kind: 'completed' as const,
      dayKey: dayKey(new Date(now - daysAgo * 24 * 60 * 60 * 1000)),
      title,
    })
    useMew.setState((st) => ({
      memory: [
        ...st.memory,
        mkEv(2, 'Doc review — Robin'),
        mkEv(7, 'Doc review — Robin'),
        mkEv(12, 'Doc review — Robin'),
        mkEv(4, 'Doc review'),
      ],
    }))
  }

  it('Monday morning, brain on: the opener lands first, the handoff rides the next tick; accept → a capture', async () => {
    await fresh(MON(9, 0))
    ownersWeek(useMew, fakeDb) // task 108: the history is the owner's
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.links['task/doc-review'] = ['person/robin', 'week/2026-06-04']
    seedHistory()
    await at(MON(9, 1)) // first window tick: links fetch kicks off; fresh-start owns the nudge
    await drain()
    expect(nudges('fresh-start').length).toBeGreaterThan(0)
    expect(nudges('delegate')).toHaveLength(0)

    await at(MON(9, 2)) // links cached now; the opener is cooling — delegate's turn
    const dlg = nudges('delegate')
    expect(dlg).toHaveLength(1)
    expect(dlg[0].body).toContain('doc review has run with Robin three times this month')
    expect(dlg[0].body).not.toMatch(/missed|overdue|failed/)

    act(dlg[0], 'capture')
    await drain()
    const cap = useMew
      .getState()
      .captures.find((c) => /hand the doc review thread to robin/i.test(c.title))
    expect(cap).toBeDefined()
    expect(cap!.status).toBe('open')
    /* suggest, don't seize: nothing was placed or reassigned by the accept itself */
    expect(useMew.getState().blocks.some((b) => /hand the doc review/i.test(b.title))).toBe(false)

    await at(MON(9, 4)) // same pair, same week — once is once
    expect(nudges('delegate')).toHaveLength(1)
  })

  it('brain off: same history, no graph, no nudge — silent, not degraded', async () => {
    await fresh(MON(9, 0))
    brainFake.links['task/doc-review'] = ['person/robin']
    seedHistory()
    await at(MON(9, 1))
    await drain()
    await at(MON(9, 2))
    expect(nudges('delegate')).toHaveLength(0)
  })
})

/* ── day debrief: the evening story, two kind lines ──────────────────── */

describe('day debrief', () => {
  const TUE_KEY = '2026-06-09'
  const awake = async (d: Date) => {
    /* idle resets so drift can't outrank the wind-down nudges (one per tick) */
    useMew.setState({ lastActivityMs: d.getTime() })
    await at(d)
  }

  it('TUE 18:15: close-loop gets the open thread first, then the story — exact two lines', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset()
    brainFake.healthy = true // the brain is there: the evening's page goes at once
    /* the day happens: deck done on time, Sam reply slips 40 */
    await at(TUE(11, 30))
    const deck = useMew
      .getState()
      .blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === TUE_KEY)!
    useMew.getState().toggleComplete(deck.id)
    await at(TUE(15, 40))
    const sam = useMew.getState().blocks.find((b) => /Reply to Sam/.test(b.title))!
    useMew.getState().toggleComplete(sam.id)

    await awake(TUE(18, 15)) // wind-down opens: the open standup gets its plan first
    expect(nudges('close-loop').length).toBeGreaterThan(0)
    expect(nudges('debrief')).toHaveLength(0)

    await awake(TUE(18, 16)) // loop is cooling — the story lands
    const db = nudges('debrief')
    expect(db).toHaveLength(1)
    expect(db[0].body).toBe(
      '2 mews; the reply to sam slipped 40 past its window; rest held.\ntomorrow opens heavy — 8h against your 5.5.'
    )
    expect(db[0].actions ?? []).toHaveLength(0)

    /* durable, not just chat: the story lands on the day page's timeline */
    await vi.advanceTimersByTimeAsync(0)
    const page = brainFake.ingests.find(
      (p) =>
        p.slug === `week/${TUE_KEY}` &&
        (p as { timeline?: { summary: string }[] }).timeline?.[0]?.summary.startsWith('debrief:')
    )
    expect(page).toBeDefined()
    expect(useMew.getState().settings.brainDebriefOwed).toEqual([])

    await awake(TUE(18, 20)) // once per evening
    expect(nudges('debrief')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(60_000) // drain the chat batcher
  })

  /* task 108: the story is kept owed until a brain takes it */
  const stories = () =>
    brainFake.ingests.filter(
      (p) =>
        p.slug === `week/${TUE_KEY}` &&
        (p as { timeline?: { summary: string }[] }).timeline?.[0]?.summary.startsWith('debrief:')
    )
  const owed = () => useMew.getState().settings.brainDebriefOwed ?? []
  /* the owner's day on the week (deck done on time, Sam reply 40 late),
     then the evening's story */
  async function ownersEvening() {
    await at(TUE(11, 30))
    const deck = useMew
      .getState()
      .blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === TUE_KEY)!
    useMew.getState().toggleComplete(deck.id)
    await at(TUE(15, 40))
    useMew
      .getState()
      .toggleComplete(useMew.getState().blocks.find((b) => /Reply to Sam/.test(b.title))!.id)
    await awake(TUE(18, 15))
    await awake(TUE(18, 16))
    expect(nudges('debrief')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(0)
  }
  /* the next start, at `when` */
  async function nextStart(when: Date) {
    vi.setSystemTime(when)
    useMew.setState(
      {
        ...pristine,
        lastTickDay: dayKey(when),
        nowMs: when.getTime(),
        lastActivityMs: when.getTime(),
      },
      true
    )
    await useMew.getState().hydrate()
    await vi.advanceTimersByTimeAsync(0)
  }

  it('the brain not answering in the evening: the story stays owed, and the next start sends it, once (task 108)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset() // the brain does not answer
    await ownersEvening()
    expect(stories()).toEqual([])
    expect(owed()).toEqual([expect.objectContaining({ day: TUE_KEY })])

    brainFake.healthy = true
    await nextStart(TUE(18, 25))
    expect(stories()).toHaveLength(1)
    expect(owed()).toEqual([])
    await nextStart(TUE(18, 28))
    expect(stories()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(60_000) // drain the chat batcher
  })

  it('a brain whose health answers and whose timeline write is refused: the story stays owed, and the next connect sends it, once (task 147)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset()
    brainFake.healthy = true
    /* every page lands but a timeline entry, which the brain refuses (the
       port answers false after its one retry) */
    brainFake.ingestImpl = (page) => {
      if ((page as { timeline?: unknown[] }).timeline?.length) return false
      brainFake.ingests.push(page as never)
    }
    await ownersEvening()
    expect(stories()).toEqual([])
    expect(owed()).toEqual([expect.objectContaining({ day: TUE_KEY })])

    brainFake.ingestImpl = null
    await nextStart(TUE(18, 25))
    expect(stories()).toHaveLength(1)
    expect(owed()).toEqual([])
    await nextStart(TUE(18, 28))
    expect(stories()).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(60_000) // drain the chat batcher
  })

  it('an evening on the untouched sample week owes the brain no story (task 108)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset()
    brainFake.healthy = true
    await awake(TUE(18, 15))
    await awake(TUE(18, 16))
    await vi.advanceTimersByTimeAsync(0)
    expect(nudges('debrief')).toHaveLength(1)
    expect(owed()).toEqual([])
    expect(stories()).toEqual([])
    await nextStart(TUE(18, 25))
    expect(stories()).toEqual([])
    await vi.advanceTimersByTimeAsync(60_000)
  })

  it('an owed story goes to the brain it was told for, never to another (task 108)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset() // the brain does not answer
    const told: string[] = []
    brainFake.ingestImpl = (page) => {
      brainFake.ingests.push(page as never)
      told.push(`${brainCfg.current!.url()} ${page.slug}`)
    }
    await ownersEvening()
    expect(owed()).toHaveLength(1)
    const own = useMew.getState().settings.brainUrl

    /* another brain, answering: the story is not its to take */
    brainFake.healthy = true
    useMew.getState().updateSettings({ brainUrl: 'http://brain-two.example.test:3131' })
    await nextStart(TUE(18, 25))
    expect(stories()).toEqual([])
    expect(owed()).toHaveLength(1)

    /* back to the brain it was told for: it goes there */
    useMew.getState().updateSettings({ brainUrl: own })
    await nextStart(TUE(18, 28))
    expect(stories()).toHaveLength(1)
    expect(told.filter((t) => t.endsWith(`week/${TUE_KEY}`))).toEqual([`${own} week/${TUE_KEY}`])
    expect(owed()).toEqual([])
    await vi.advanceTimersByTimeAsync(60_000)
  })

  it('inside quiet hours the story waits in the queue like every other nudge', async () => {
    await fresh(TUE(9, 40))
    await awake(TUE(18, 45)) // quiet hours began 18:30 — close-loop queues
    await awake(TUE(18, 46)) // debrief queues behind it
    const queued = useMew.getState().queuedNudges
    expect(queued.some((m) => m.nudgeType === 'debrief')).toBe(true)
    expect(nudges('debrief')).toHaveLength(0) // chat stays quiet
  })
})

/* ── week-in-review: Monday opens with last week's truth ─────────────── */

describe('week-in-review (fresh-start upgraded)', () => {
  const MON = (h: number, m = 0) => new Date(2026, 5, 8, h, m)

  it('seeded Monday: the opener leads with last week and keeps its actions', async () => {
    await fresh(MON(9, 0))
    await at(MON(9, 1)) // the boot tick carried the morning brief (#285)
    const fs = lastNudge('fresh-start')
    expect(fs).toBeDefined()
    /* the seed's three prior weeks put 7 completions and 3 rolls in last week */
    expect(fs.body).toMatch(/^last week: 7 mews, carry-over 30%/)
    expect(fs.body).toContain('mornings held 5/5')
    expect(fs.body).toContain('Shape this week the same?')
    expect(fs.body).toContain('5.5h of deep work')
    expect(fs.actions?.map((a) => a.id)).toEqual(['shape', 'later'])
    expect(fs.body).not.toMatch(/missed|overdue|failed/)
  })

  it('week one (empty history): the original Monday copy, no invented claims', async () => {
    await fresh(MON(9, 0))
    /* wipe history and let the engine re-open the day fresh — the morning
       brief keeps its once-a-day key (#285) so the tick belongs to the opener */
    useMew.setState((st) => ({
      memory: [],
      chat: st.chat.filter((m) => m.nudgeType !== 'fresh-start'),
      engine: {
        lastFired: { 'morning-brief': st.engine.lastFired['morning-brief'] },
        lastDriftBlockId: null,
      },
      lastActivityMs: MON(9, 5).getTime(),
    }))
    await at(MON(9, 5))
    const fs = lastNudge('fresh-start')
    expect(fs).toBeDefined()
    expect(fs.body).toMatch(/^Monday — a new accounting period/)
    expect(fs.body).not.toContain('last week:')
  })
})

/* ── pre-meeting recall: a heads-up before fixed blocks with people ──── */

describe('heads-up (pre-meeting recall)', () => {
  /* the seeded week puts "1:1 with Dana" two days out at 13:00 */
  const THU = (h: number, m = 0) => new Date(2026, 5, 11, h, m)
  const drain = () => vi.advanceTimersByTimeAsync(0)

  it('fetches recall for the imminent fixed block only, once, and speaks the lines verbatim', async () => {
    await fresh(TUE(9, 40))
    ownersWeek(useMew, fakeDb) // task 108: the history is the owner's
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset()
    brainFake.recallImpl = () => [
      'task/q3-deck — last 1:1 ran over +20m',
      'person/dana — asked for the roadmap pre-read',
    ]
    await at(THU(12, 46)) // 14 min out: inside the fetch window, before the speak window
    await drain()
    const danaQueries = brainFake.recalls.filter((q) => q.includes('dana'))
    expect(danaQueries).toHaveLength(1)
    expect(danaQueries[0]).toContain('person dana')
    expect(nudges('heads-up')).toHaveLength(0) // information waits for its moment

    await at(THU(12, 50)) // 10 min out — the heads-up window
    await drain()
    expect(brainFake.recalls.filter((q) => q.includes('dana'))).toHaveLength(1) // cached, not re-asked
    const hu = nudges('heads-up')
    expect(hu).toHaveLength(1)
    expect(hu[0].body).toContain('task/q3-deck — last 1:1 ran over +20m')
    expect(hu[0].body).toContain('person/dana — asked for the roadmap pre-read')
    expect(hu[0].body).not.toMatch(/missed|overdue|failed/)

    await at(THU(12, 52)) // still in the window — the per-block key holds it to once
    expect(nudges('heads-up')).toHaveLength(1)
  })

  it('a failed recall is silence, never an error in chat', async () => {
    await fresh(TUE(9, 40))
    ownersWeek(useMew, fakeDb) // task 108: the history is the owner's
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset()
    brainFake.recallImpl = () => {
      throw new Error('brain unreachable')
    }
    await at(THU(12, 46))
    await drain()
    await at(THU(12, 50))
    await drain()
    expect(brainFake.recalls.length).toBeGreaterThan(0) // it did ask
    expect(nudges('heads-up')).toHaveLength(0) // and said nothing
    expect(chat().some((m) => /unreachable|error/i.test(m.body))).toBe(false)
  })

  it('brain off: the brain is never asked and the nudge never exists', async () => {
    await fresh(TUE(9, 40))
    brainFake.reset()
    await at(THU(12, 50))
    await drain()
    expect(brainFake.recalls).toHaveLength(0)
    expect(nudges('heads-up')).toHaveLength(0)
  })
})

/* ── project rollups: history questions answered with real numbers ───── */

describe('queryBrain (project rollups)', () => {
  it('"how much has spicanova eaten this week" sums the real blocks', async () => {
    await fresh(TUE(9, 40))
    await say('block 1h for prep for Spicanova today at 15')
    await say('block 90m for deck for Spicanova tomorrow at 9')
    const done = useMew.getState().blocks.find((b) => /prep for spicanova/i.test(b.title))!
    useMew.getState().toggleComplete(done.id)
    const reply = await useMew.getState().queryBrain('how much has spicanova eaten this week')
    expect(reply).toContain('2.5h across 2 blocks')
    expect(reply).toContain('1h done')
    expect(reply).toContain('1.5h still open')
    expect(reply).not.toMatch(/missed|overdue|failed/)
  })

  it('unknown project: honest "can\'t see", no invented numbers', async () => {
    await fresh(TUE(9, 40))
    const reply = await useMew.getState().queryBrain('how much has nebulon eaten this week')
    expect(reply).toBe(
      "Nebulon: I looked through this week's blocks, and they hold other things so far."
    )
    expect(reply).not.toMatch(/\d+h/)
  })

  it('brain on: recall lines ride under the real numbers', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.recallLines = ['project/spicanova — kickoff ran over +20m']
    await say('block 1h for prep for Spicanova today at 15')
    const reply = await useMew.getState().queryBrain('how much has spicanova eaten this week')
    expect(reply).toContain('1h across 1 block')
    expect(reply).toContain('kickoff ran over +20m')
    await vi.advanceTimersByTimeAsync(60_000) // drain the chat batcher
  })

  it('completing a project-named block links its task page to the project', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset()
    /* proper-cased title (a remote-model placement keeps user casing; the
       keyless floor lowercases, which deliberately cannot declare projects) */
    const b = {
      id: 'spica-1',
      title: 'Deck for Spicanova',
      tag: 'work' as const,
      dayKey: dayKey(TUE(9, 40)),
      startMin: 15 * 60,
      endMin: 16 * 60,
      protected: false,
      status: 'open' as const,
      calendarRefs: [],
      estimateSource: 'user' as const,
    }
    useMew.setState((st) => ({ blocks: [...st.blocks, b] }))
    useMew.getState().toggleComplete('spica-1')
    await vi.advanceTimersByTimeAsync(0)
    const task = brainFake.ingests.find((p) => p.slug === 'task/deck-for-spicanova')
    expect(task).toBeDefined()
    expect(task!.links).toContain('project/spicanova')
    await vi.advanceTimersByTimeAsync(60_000)
  })
})

/* ── past weeks (#249 fix 2): history persists forever, so "last week"
   answers with real sums — brain OFF — and the reply names its week ──── */

describe('queryBrain (past weeks)', () => {
  /* the canonical week is Mon Jun 8 – Sun Jun 14; last week = Jun 1–7 */
  const gymDone = (id: string, day: string) => ({
    id,
    title: 'Gym — strength',
    tag: 'health' as const,
    dayKey: day,
    startMin: 7 * 60,
    endMin: 9 * 60 + 30, // 2.5h, twice → the 5h the reply sums
    protected: false,
    status: 'done' as const,
    calendarRefs: [],
    estimateSource: 'user' as const,
  })
  const seedLastWeekGym = () =>
    useMew.setState((st) => ({
      blocks: [...st.blocks, gymDone('gym-lw-1', '2026-06-03'), gymDone('gym-lw-2', '2026-06-05')],
    }))

  it('"how much time did gym take last week" sums the past week and names it', async () => {
    await fresh(TUE(9, 40))
    seedLastWeekGym()
    const reply = await useMew.getState().queryBrain('how much time did gym take last week')
    expect(reply).toContain('gym last week: 5h across 2 blocks')
    expect(reply).toContain('5h done')
    expect(reply).not.toContain('still open') // the week finished clean — no 0h tail
    expect(reply).not.toContain('this week')
    expect(reply).not.toMatch(/missed|overdue|failed/)
  })

  it('the field phrasing works brain-off: "how were my gym sessions last week"', async () => {
    await fresh(TUE(9, 40))
    brainFake.reset()
    seedLastWeekGym()
    const reply = await useMew.getState().queryBrain('how were my gym sessions last week?')
    expect(reply).toContain('gym last week: 5h across 2 blocks')
    expect(reply).not.toContain('and the brain')
    expect(brainFake.recalls).toHaveLength(0) // never asked — the sums are local
  })

  it('no time phrase still means the live week', async () => {
    await fresh(TUE(9, 40))
    /* 5h of pottery sit in LAST week; only today's 1h may answer (the seed
       holds no pottery, so the sums are exact) */
    useMew.setState((st) => ({
      blocks: [
        ...st.blocks,
        { ...gymDone('pot-lw-1', '2026-06-03'), title: 'Pottery' },
        { ...gymDone('pot-lw-2', '2026-06-05'), title: 'Pottery' },
      ],
    }))
    await say('block 1h for pottery today at 15')
    const reply = await useMew.getState().queryBrain('how much time on pottery')
    expect(reply).toContain('pottery this week: 1h across 1 block')
    expect(reply).not.toContain('5h')
  })

  it('an empty past week is honest and names the week it looked at', async () => {
    await fresh(TUE(9, 40))
    seedLastWeekGym() // data sits in week -1, the question asks about -2
    const reply = await useMew.getState().queryBrain('how much time did gym take two weeks ago')
    /* that week holds no blocks at all: the line says so, in the week's words */
    expect(reply).toBe('Gym two weeks ago: I looked through that week. That week was a blank page.')
    expect(reply).not.toContain("this week's")
    expect(reply).not.toMatch(/missed|overdue|failed/)
  })

  it('brain on: recall rides under past-week sums, asked with the question verbatim', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset()
    brainFake.recallLines = ['task/gym — fridays run heavy']
    seedLastWeekGym()
    const reply = await useMew.getState().queryBrain('how much time did gym take last week')
    expect(reply).toContain('gym last week: 5h across 2 blocks')
    expect(reply).toContain('fridays run heavy')
    expect(brainFake.recalls[0]).toContain('last week') // the brain hears the week phrase
    await vi.advanceTimersByTimeAsync(60_000) // drain the chat batcher
  })

  it('a pronoun or quantifier before "sessions" is never a subject — honest, not a wrong sum', async () => {
    await fresh(TUE(9, 40))
    /* "many" hides inside germany, "my" inside anatomy — the substring
       rollup must never be reached with a bare function word */
    useMew.setState((st) => ({
      blocks: [
        ...st.blocks,
        { ...gymDone('de-lw-1', '2026-06-03'), title: 'Germany trip planning' },
        { ...gymDone('an-lw-1', '2026-06-05'), title: 'Anatomy study' },
      ],
    }))
    const many = await useMew.getState().queryBrain('how many sessions did I do last week')
    expect(many).toBe("Last week: I looked through that week's blocks, and they hold other things.") // not Germany's 2.5h
    expect(many).not.toMatch(/\dh across/)
    const my = await useMew.getState().queryBrain('how were my sessions last week?')
    expect(my).toBe("Last week: I looked through that week's blocks, and they hold other things.") // not Anatomy's 2.5h
    expect(my).not.toMatch(/\dh across/)
  })

  it('a block NAMED with week words, asked by name, is the subject — live week, no mis-window', async () => {
    await fresh(TUE(9, 40))
    useMew.setState((st) => ({
      blocks: [
        ...st.blocks,
        {
          ...gymDone('lwr-1', dayKey(TUE(9, 40))),
          title: 'Last week review',
          startMin: 10 * 60,
          endMin: 11 * 60,
        },
      ],
    }))
    const reply = await useMew.getState().queryBrain('how much time did last week review take?')
    expect(reply).toContain('Last week review this week: 1h across 1 block')
    expect(reply).toContain('1h done')
  })

  it('a subject containing "take" keeps its full name — never shrunk to "the"', async () => {
    await fresh(TUE(9, 40))
    useMew.setState((st) => ({
      blocks: [
        ...st.blocks,
        {
          ...gymDone('to-tw-1', dayKey(TUE(9, 40))),
          title: 'The take out order',
          startMin: 12 * 60,
          endMin: 13 * 60,
        },
        {
          ...gymDone('to-lw-1', '2026-06-04'),
          title: 'The take out order',
          startMin: 12 * 60,
          endMin: 13 * 60,
        },
      ],
    }))
    /* current-week phrasing rides the pre-existing verb list — byte-identical */
    const eaten = await useMew
      .getState()
      .queryBrain('how much time has the take out order eaten this week')
    expect(eaten).toContain('the take out order this week: 1h across 1 block')
    /* duration shape: the FINAL "take" is the verb, the noun keeps its "take" */
    const took = await useMew
      .getState()
      .queryBrain('how much time did the take out order take last week')
    expect(took).toContain('the take out order last week: 1h across 1 block')
    expect(took).toContain('1h done')
  })
})

/* ── calendar agency: chat can take over imported events ──────────────── */

describe('calendar agency — chat takes over imported events', () => {
  const ext = (over: Record<string, unknown> = {}) => ({
    id: 'cal-1',
    title: 'standup',
    tag: 'work' as const,
    dayKey: dayKey(TUE(10, 0)),
    startMin: 9 * 60,
    endMin: 9 * 60 + 30,
    protected: false,
    status: 'open' as const,
    calendarRefs: ['work@acme'],
    estimateSource: 'user' as const,
    external: { calId: 'work@acme', eventId: 'ev-standup' },
    ...over,
  })

  it('moving an imported event detaches it and tombstones the source', async () => {
    await fresh(TUE(10, 0))
    useMew.setState((st) => ({ blocks: [...st.blocks, ext()] }))
    await say('move standup to thursday')
    const b = useMew.getState().blocks.find((x) => x.id === 'cal-1')
    expect(b).toBeDefined()
    expect(b!.external).toBeUndefined() // taken over — no longer the calendar's
    expect(b!.dayKey).not.toBe(dayKey(TUE(10, 0)))
    expect(useMew.getState().settings.dismissedEvents).toContain('work@acme:ev-standup')
    expect(chat().filter((m) => m.choices?.some((c) => c.label === 'put it back'))).toEqual([])
  })

  it('deleting an imported event removes it and tombstones it', async () => {
    await fresh(TUE(10, 0))
    useMew.setState((st) => ({ blocks: [...st.blocks, ext()] }))
    // seed already holds "Team standup" at 11:30 — the start time pins the
    // imported 9:00 one, so only it is dropped (and tombstoned)
    await say('delete standup at 9')
    expect(useMew.getState().blocks.find((x) => x.id === 'cal-1')).toBeUndefined()
    expect(useMew.getState().settings.dismissedEvents).toContain('work@acme:ev-standup')
    expect(useMew.getState().blocks.find((b) => /Team standup/.test(b.title))).toBeDefined()
  })

  it('marking an imported event done keeps it — status survives a re-sync', async () => {
    await fresh(TUE(10, 0))
    useMew.setState((st) => ({ blocks: [...st.blocks, ext()] }))
    await say('done with standup')
    expect(useMew.getState().blocks.find((x) => x.id === 'cal-1')!.status).toBe('done')
  })
})

/* ── entity-aware durations: this task's real median sizes the block ──── */

describe('entity-aware durations', () => {
  const TUE_KEY = '2026-06-09'
  const prepDone = (daysAgo: number, actualMin: number) => {
    const day = addDaysKey(TUE_KEY, -daysAgo)
    const d = new Date(day + 'T00:00:00')
    d.setMinutes(9 * 60 + actualMin)
    return {
      id: `prep-${daysAgo}`,
      ts: d.getTime(),
      kind: 'completed' as const,
      dayKey: day,
      title: 'Interview prep',
      startMin: 9 * 60,
      plannedMin: 60,
    }
  }

  it('three 40-minute preps make "block interview prep tomorrow" a 40-minute block, credited', async () => {
    await fresh(TUE(9, 40))
    useMew.setState((st) => ({
      memory: [...st.memory, prepDone(2, 40), prepDone(5, 40), prepDone(9, 40)],
    }))
    await say('block interview prep tomorrow')
    const placed = useMew
      .getState()
      .blocks.find((b) => /interview prep/i.test(b.title) && b.status === 'open')
    expect(placed).toBeDefined()
    expect(placed!.endMin - placed!.startMin).toBe(40)
    /* the credit rides the plan reply; the day-load meter (#301) follows it
       on the seeded-heavy tomorrow — find the reply, don't pin "last". The
       9:00 those preps began at is taken tomorrow, so the credit is the
       length (task 73) */
    const reply = chat().find((m) => m.role === 'mew' && /^Done — /.test(m.body))
    expect(reply?.body).toContain('(your usual length)')
  })

  it('an explicit duration always wins over the usual', async () => {
    await fresh(TUE(9, 40))
    useMew.setState((st) => ({
      memory: [...st.memory, prepDone(2, 40), prepDone(5, 40), prepDone(9, 40)],
    }))
    /* 50m fits tomorrow's 60-minute gap; 40 is the usual — explicit wins */
    await say('block 50m for interview prep tomorrow')
    const placed = useMew
      .getState()
      .blocks.find((b) => /interview prep/i.test(b.title) && b.status === 'open')
    expect(placed!.endMin - placed!.startMin).toBe(50)
    expect(lastMsg().body).not.toContain('(your usual)')
  })

  it('two preps are an anecdote: the 60-minute floor stands, uncredited', async () => {
    await fresh(TUE(9, 40))
    useMew.setState((st) => ({ memory: [...st.memory, prepDone(2, 40), prepDone(5, 40)] }))
    await say('block interview prep tomorrow')
    const placed = useMew
      .getState()
      .blocks.find((b) => /interview prep/i.test(b.title) && b.status === 'open')
    expect(placed!.endMin - placed!.startMin).toBe(60)
    expect(lastMsg().body).not.toContain('(your usual)')
  })
})

/* ── cross-agent recall: scope is opt-in, default narrow ─────────────── */

describe('recall scope (cross-agent)', () => {
  it('defaults to MEW-only, round-trips through settings, and rides every recall', async () => {
    await fresh(TUE(9, 40))
    expect(useMew.getState().settings.brainScope).toBe('mew')
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset()
    await say('what does tomorrow look like')
    expect(brainFake.recallOpts.length).toBeGreaterThan(0)
    expect(brainFake.recallOpts[0].scope).toBe('mew')

    useMew.getState().updateSettings({ brainScope: 'all' })
    expect(useMew.getState().settings.brainScope).toBe('all')
    brainFake.reset()
    await say('what shipped last week')
    expect(brainFake.recallOpts[0].scope).toBe('all')
    await vi.advanceTimersByTimeAsync(60_000) // drain the chat batcher
  })
})

/* ── desktop self-update (phase 4 of the shell) ──────────────────────── */

describe('desktop self-update', () => {
  it('a staged update becomes a quiet chat offer; install runs only on accept', async () => {
    await fresh(TUE(9, 40))
    desktopFake.applied = 0
    desktopFake.updateReady?.('0.2.0')
    const offer = nudges('update')
    expect(offer).toHaveLength(1)
    expect(offer[0].body).toContain('v0.2.0')
    expect(offer[0].body).toMatch(/restart when you like/)
    expect(desktopFake.applied).toBe(0) // staged ≠ installed: never on its own

    useMew.getState().nudgeAction(offer[0].id, 'restart')
    await vi.advanceTimersByTimeAsync(0)
    expect(desktopFake.applied).toBe(1)
  })

  /* task 188: apply_update hands the staged update over, so a failed install
     leaves nothing staged; the next start's check offers it again (on
     Windows, after the exit routine, that start is a restart at once) */
  it('an install that fails names the reason and when the update comes back', async () => {
    await fresh(TUE(9, 40))
    desktopFake.applyRejects = 'the installer was blocked by the system'
    desktopFake.updateReady?.('0.2.0')
    const offer = nudges('update')[0]
    useMew.getState().nudgeAction(offer.id, 'restart')
    await vi.advanceTimersByTimeAsync(0)
    expect(desktopFake.applied).toBe(1)
    const line = chat().at(-1)!.body
    expect(line).toBe(
      'The update is on hold: the installer was blocked by the system. MEW keeps this version running and offers the update again at its next start.'
    )
  })

  it('announced before hydration, the offer waits for chat to exist', async () => {
    useMew.setState({ hydrated: false })
    desktopFake.updateReady?.('0.3.0')
    await fresh(TUE(9, 40))
    expect(nudges('update')).toHaveLength(1)
    expect(nudges('update')[0].body).toContain('v0.3.0')
  })

  it('"not now" keeps the current version running and resolves the nudge', async () => {
    await fresh(TUE(9, 40))
    desktopFake.applied = 0
    desktopFake.updateReady?.('0.2.0')
    const offer = nudges('update')[0]
    useMew.getState().nudgeAction(offer.id, 'later')
    await vi.advanceTimersByTimeAsync(0)
    expect(desktopFake.applied).toBe(0)
    expect(chat().find((m) => m.id === offer.id)?.resolved).toBeTruthy()
  })

  it('"not now" never falls through into a backup-restore', async () => {
    /* the update arm sat above restore:accept with no break — "later" silently
       ran readBackup + importData, wiping the live week with a stale backup.
       Seed a backup that would inject a block; "later" must leave it untouched. */
    const ghost = {
      id: uid(),
      title: 'the backup ghost — should never restore',
      tag: 'work',
      dayKey: dayKey(TUE(9)),
      startMin: 9 * 60,
      endMin: 10 * 60,
      status: 'open',
    }
    desktopFake.tauri = true
    desktopFake.backup = JSON.stringify({
      blocks: [ghost],
      captures: [],
      chat: [],
      memory: [],
      settings: null,
    })
    await fresh(TUE(9, 40))
    desktopFake.updateReady?.('0.2.0')
    const offer = nudges('update')[0]
    useMew.getState().nudgeAction(offer.id, 'later')
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(useMew.getState().blocks.some((b) => b.title === ghost.title)).toBe(false)
  })
})

/* ── the attention model: background blocks, due, start-by ───────────── */

describe('background attention through the keyless floor', () => {
  it('"swap iphone 3h in the background due 1pm" round-trips into the real block', async () => {
    await fresh(TUE(9, 40))
    await say('swap iphone 3h in the background due 1pm')
    const b = useMew.getState().blocks.find((x) => /swap iphone/i.test(x.title))!
    expect(b).toBeDefined()
    expect(b.attention).toBe('background')
    expect(b.due).toBe(780)
    expect(b.endMin - b.startMin).toBe(180)
    expect(lastMsg().body).toMatch(/running in the background/)
    expect(lastMsg().body).toMatch(/due 13:00/)
  })

  it('a meeting placed over a live background block: no clash note, meeting owns the center', async () => {
    await fresh(TUE(9, 40))
    /* clear the seeded morning so only the background block holds 9–12 */
    await say('clear today')
    await say('swap iphone 3h in the background at 9')
    await say('block 1h for design sync today at 10')
    const reply = lastMsg().body
    expect(reply).toMatch(/^Done — /)
    expect(reply).not.toMatch(/overlap/i)

    const { liveNow } = await import('../../domain/liveNow')
    const s = useMew.getState()
    const live = liveNow(s.blocks, dayKey(TUE(10, 15)), 10 * 60 + 15)
    expect(live.current?.title).toMatch(/design sync/i)
    expect(live.headline).not.toMatch(/iphone/i)
  })

  it('with only background running, the center reads "Nothing holds you."', async () => {
    await fresh(TUE(9, 40))
    await say('clear today')
    await say('swap iphone 3h in the background at 9')
    const { liveNow } = await import('../../domain/liveNow')
    const s = useMew.getState()
    const live = liveNow(s.blocks, dayKey(TUE(10, 0)), 10 * 60)
    expect(live.headline).toBe('Nothing holds you.')
    expect(live.meta[0]).toMatch(/everything is running on its own/)
  })

  it('start-by fires once at the latest-start boundary; accepting starts the block', async () => {
    await fresh(TUE(9, 40))
    await say('clear today')
    /* 2h job due 13:00 → latest start 11:00; warning opens after 10:50 */
    await say('data export 2h in the background due 1pm')
    await at(TUE(10, 45))
    expect(nudges('start-by')).toHaveLength(0)
    await at(TUE(10, 55))
    const fired = nudges('start-by')
    expect(fired).toHaveLength(1)
    expect(fired[0].body).toMatch(/start data export by 11:00 or it misses 13:00/)
    await at(TUE(10, 58)) // ticks again inside the window — once means once
    expect(nudges('start-by')).toHaveLength(1)

    act(fired[0], 'start')
    const b = useMew.getState().blocks.find((x) => /data export/i.test(x.title))!
    expect(b.startedAt).not.toBeNull()
    expect(b.startMin).toBe(10 * 60 + 58) // startNow moves it to the accept-moment clock
  })

  it('acknowledging leaves everything unstarted — suggest, never seize', async () => {
    await fresh(TUE(9, 40))
    await say('clear today')
    await say('data export 2h in the background due 1pm')
    await at(TUE(10, 55))
    const offer = nudges('start-by')[0]
    act(offer, 'ack')
    const b = useMew.getState().blocks.find((x) => /data export/i.test(x.title))!
    expect(b.startedAt).toBeUndefined()
    expect(chat().find((m) => m.id === offer.id)?.resolved).toBeTruthy()
  })
})

/* ── orbit promotion/demotion — clicks write attention ───────────────── */

describe('setAttention (one-click priority from the orbit)', () => {
  it('demote then promote round-trips through liveNow (the center swap)', async () => {
    await fresh(TUE(9, 40))
    const { liveNow } = await import('../../domain/liveNow')
    const s0 = useMew.getState()
    const deck = s0.blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === dayKey(TUE(9, 40)))!
    expect(liveNow(s0.blocks, dayKey(TUE(9, 40)), 9 * 60 + 40).current?.id).toBe(deck.id)

    useMew.getState().setAttention(deck.id, 'background')
    const demoted = liveNow(useMew.getState().blocks, dayKey(TUE(9, 40)), 9 * 60 + 40)
    expect(demoted.current).toBeUndefined()
    expect(demoted.headline).toBe('Nothing holds you.')

    useMew.getState().setAttention(deck.id, 'focus')
    const promoted = liveNow(useMew.getState().blocks, dayKey(TUE(9, 40)), 9 * 60 + 40)
    expect(promoted.current?.id).toBe(deck.id)
  })

  it('is quiet (no chat) and idempotent', async () => {
    await fresh(TUE(9, 40))
    const before = chat().length
    const deck = useMew
      .getState()
      .blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === dayKey(TUE(9, 40)))!
    useMew.getState().setAttention(deck.id, 'background')
    useMew.getState().setAttention(deck.id, 'background') // no-op
    expect(chat().length).toBe(before)
    expect(useMew.getState().blocks.find((b) => b.id === deck.id)!.attention).toBe('background')
  })
})

/* ── the thread rail's "place": a capture lands like when-where's accept ── */

describe('placeCapture (loose-threads rail)', () => {
  it('lands an open capture in the first 30-min slot after now+15 and tells the chat', async () => {
    await fresh(TUE(9, 40))
    await say('call the bank')
    const cap = useMew.getState().captures.find((c) => /call the bank/i.test(c.title))!
    expect(cap.status).toBe('open')

    useMew.getState().placeCapture(cap.id)
    const after = useMew.getState()
    const placedCap = after.captures.find((c) => c.id === cap.id)!
    expect(placedCap.status).toBe('placed')
    const block = after.blocks.find((b) => b.id === placedCap.placedBlockId)!
    expect(block.endMin - block.startMin).toBe(30)
    expect(block.startMin).toBeGreaterThanOrEqual(9 * 60 + 55) // now+15, rounded into free air
    expect(lastMsg().body).toMatch(/^Placed — "call the bank" lives/)
  })

  it('is idempotent: placing a placed capture does nothing', async () => {
    await fresh(TUE(9, 40))
    await say('call the bank')
    const cap = useMew.getState().captures.find((c) => /call the bank/i.test(c.title))!
    useMew.getState().placeCapture(cap.id)
    const blocksAfterFirst = useMew.getState().blocks.length
    useMew.getState().placeCapture(cap.id)
    expect(useMew.getState().blocks.length).toBe(blocksAfterFirst)
  })
})

/* ── desktop auto-backup + first-boot restore (phase 2 of the shell) ── */

describe('desktop backup & restore', () => {
  const drain = () => vi.advanceTimersByTimeAsync(0)

  it('web build never offers a restore and never writes a backup', async () => {
    desktopFake.backup = JSON.stringify({
      blocks: [],
      captures: [],
      chat: [],
      memory: [],
      settings: null,
    })
    await fresh(TUE(9, 40))
    await drain()
    expect(nudges('restore')).toHaveLength(0)
    await useMew.getState().speak('block 1h for spec review today at 15')
    await vi.advanceTimersByTimeAsync(31_000)
    expect(desktopFake.written).toHaveLength(0)
  })

  it('first boot on an empty DB offers the disk backup; accept round-trips the week', async () => {
    const restored = {
      id: uid(),
      title: 'the restored block — deep work',
      tag: 'work',
      dayKey: dayKey(TUE(9)),
      startMin: 9 * 60,
      endMin: 10 * 60,
      status: 'open',
    }
    desktopFake.tauri = true
    desktopFake.backup = JSON.stringify({
      blocks: [restored],
      captures: [],
      chat: [],
      memory: [],
      settings: null,
    })
    desktopFake.backupDate = '2026-06-08'

    await fresh(TUE(9, 40))
    await drain()
    const offer = nudges('restore')
    expect(offer).toHaveLength(1)
    expect(offer[0].body).toContain('2026-06-08')
    expect(offer[0].body).toContain('Documents/MEW')
    /* suggest, don't seize: the seeded week is still standing */
    expect(useMew.getState().blocks.some((b) => b.title === restored.title)).toBe(false)

    useMew.getState().nudgeAction(offer[0].id, 'accept')
    /* with memory kept in the brain (the desktop default), the restore also
       hands the outbox the restored copy, loading it on first use, before
       the receipt */
    await vi.waitFor(() => expect(lastMsg().body).toMatch(/^Restored —/))
    expect(useMew.getState().blocks.some((b) => b.title === restored.title)).toBe(true)
  })

  it('declining the offer keeps the fresh week and resolves the nudge', async () => {
    desktopFake.tauri = true
    desktopFake.backup = JSON.stringify({
      blocks: [],
      captures: [],
      chat: [],
      memory: [],
      settings: null,
    })
    await fresh(TUE(9, 40))
    await drain()
    const offer = nudges('restore')[0]
    useMew.getState().nudgeAction(offer.id, 'decline')
    await drain()
    const resolved = chat().find((m) => m.id === offer.id)
    expect(resolved?.resolved).toBeTruthy()
    expect(useMew.getState().blocks.length).toBeGreaterThan(0) // seed stands
  })

  /* task 188 B2: the flush clears dirty as its write starts; an exit asked
     while that write is on its way still waits for it to land */
  it('a flush asked while a backup write is on its way answers after that write lands', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    await drain()
    await vi.advanceTimersByTimeAsync(31_000) // the boot's own backup lands first
    const backup = closeFlushRef.all[0] // the store's, registered at its module init
    let land = () => {}
    desktopFake.writeGate = new Promise<void>((resolve) => {
      land = resolve
    })
    const before = desktopFake.written.length
    await useMew.getState().speak('block 1h for spec review today at 15')
    expect(backup.dirty()).toBe(true)
    void backup.flush() // the window closes: the write starts, and waits at the disk
    await drain()
    expect(backup.dirty()).toBe(true) // a write on its way is still work
    let answered = false
    void backup.flush().then(() => {
      answered = true
    }) // the exit asks mid-write
    await drain()
    expect(answered).toBe(false)
    land()
    await drain()
    expect(answered).toBe(true)
    expect(desktopFake.written).toHaveLength(before + 1)
    expect(backup.dirty()).toBe(false)
  })

  it('changes coalesce into one keys-stripped snapshot 30s later', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    await drain()
    useMew.getState().updateSettings({ anthropicKey: 'sk-secret', mewName: 'Pixie' })
    await useMew.getState().speak('block 1h for spec review today at 15')
    await useMew.getState().speak('block 30m for inbox today at 16:30')
    expect(desktopFake.written).toHaveLength(0) // debounce window still open
    await vi.advanceTimersByTimeAsync(30_000)
    expect(desktopFake.written).toHaveLength(1) // coalesced
    const snapshot = JSON.parse(desktopFake.written[0])
    expect(snapshot.blocks.length).toBeGreaterThan(0)
    expect(snapshot.settings.anthropicKey).toBe('') // keys never travel
    /* next change opens a fresh window */
    await useMew.getState().speak('block 30m for review today at 17:30')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(desktopFake.written).toHaveLength(2)
  })
})

/* ── DATA-SAFETY: storage trouble is seen and survived ─────────────────
   M5: IndexedDB refuses a write (a full disk, a quota): the row stays on
   screen, is written again after 1 s, 5 s and 15 s, then every 30 s; once the
   retries keep failing MEW says so once, with the one tap that keeps a copy,
   and once more when everything has landed. A copy that does not open at the
   start writes nothing. M6: a copy cleared under the running app gets
   everything on screen back. m2: the restore picker says what happened.
   m5: a chat line queues a backup like every other change. */

describe('DATA-SAFETY: storage trouble is seen and survived (M5, M6, m2, m5)', () => {
  const drain = () => vi.advanceTimersByTimeAsync(0)
  const HELD =
    'Your latest changes are held in this window, and I keep writing them to this device every half minute.'
  const completeDeck = () => {
    const deck = useMew
      .getState()
      .blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === dayKey(TUE(9, 40)))!
    const was = new Set(useMew.getState().memory.map((e) => e.id))
    useMew.getState().toggleComplete(deck.id)
    return useMew.getState().memory.find((e) => !was.has(e.id) && e.kind === 'completed')!
  }

  it('putChat / putMemory rejection is retried and surfaced', async () => {
    await fresh(TUE(9, 40))
    await drain()
    fakeDb.refuse.add('chat')
    fakeDb.refuse.add('memory')
    const done = completeDeck()
    await say('block 1h for spec review today at 15')
    expect(fakeDb.memory.has(done.id)).toBe(false)
    const unsaved = () => chat().filter((m) => !fakeDb.chat.has(m.id))
    expect(unsaved().length).toBeGreaterThan(0)

    /* retried after 1 s and 5 s: nothing said yet */
    await vi.advanceTimersByTimeAsync(1_000 + 5_000)
    expect(nudges('storage')).toHaveLength(0)
    /* the third retry fails too: one line, with the tap that keeps a copy */
    await vi.advanceTimersByTimeAsync(15_000)
    const line = nudges('storage')
    expect(line).toHaveLength(1)
    expect(line[0].body).toBe(`${HELD} Keep MEW open, or download a copy now.`)
    expect(line[0].actions!.map((a) => a.label)).toEqual(['download a copy'])
    /* the week on screen is the same throughout */
    expect(useMew.getState().memory.some((e) => e.id === done.id)).toBe(true)

    /* it keeps trying, and says so once */
    await say('block 30m for inbox today at 16:30')
    await vi.advanceTimersByTimeAsync(90_000)
    expect(nudges('storage')).toHaveLength(1)

    /* the store takes writes again: everything lands, and MEW says so */
    fakeDb.refuse.clear()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(fakeDb.memory.has(done.id)).toBe(true)
    expect(lastMsg().body).toBe('Saved: everything from this window is on this device now.')
    await drain()
    expect(unsaved()).toEqual([])
  })

  it('on the desktop the line names the held copy, which carries everything on screen, and the backup on disk carries it too', async () => {
    desktopFake.tauri = true
    desktopFake.heldOn = true
    await fresh(TUE(9, 40))
    await drain()
    await vi.advanceTimersByTimeAsync(31_000) // whatever the boot queued has gone
    /* chat: on the desktop memory goes through the brain's ledger, which
       this file does not fake; chat always goes through the store */
    fakeDb.refuse.add('chat')
    await say('block 1h for spec review today at 15')
    const refused = chat().filter((m) => !fakeDb.chat.has(m.id))
    expect(refused.length).toBeGreaterThan(0)
    await vi.advanceTimersByTimeAsync(1_000 + 5_000 + 15_000)
    const line = nudges('storage')
    expect(line).toHaveLength(1)
    expect(line[0].body).toBe(
      `${HELD} Everything from this window is safe in Documents/MEW/mew-backup-held-2026-06-09.json, written just now.`
    )
    expect(line[0].actions!.map((a) => a.label)).toEqual(['open the folder'])
    /* the backup carries the lines this device refused */
    const onDisk = JSON.parse(desktopFake.backup!)
    const ids = onDisk.chat.map((m: { id: string }) => m.id)
    for (const m of refused) expect(ids).toContain(m.id)
    /* task 273: so does the held copy the line names, which the next start
       offers back and no backup writes over */
    const held = JSON.parse(desktopFake.held ?? '{"chat":[]}')
    const heldIds = held.chat.map((m: { id: string }) => m.id)
    for (const m of refused) expect(heldIds).toContain(m.id)
    expect(refused.every((m) => !fakeDb.chat.has(m.id))).toBe(true)
  })

  it('a backup that cannot be written either: the line offers the download', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    await drain()
    await vi.advanceTimersByTimeAsync(31_000)
    fakeDb.refuse.add('chat')
    desktopFake.writeFails = true
    await say('block 1h for spec review today at 15')
    await vi.advanceTimersByTimeAsync(1_000 + 5_000 + 15_000)
    expect(nudges('storage').map((m) => m.body)).toEqual([
      `${HELD} Keep MEW open, or download a copy now.`,
    ])
  })

  it('a copy that does not open at the start: nothing is written, no endless loading, and a tap opens it', async () => {
    await fresh(TUE(9, 40))
    await vi.advanceTimersByTimeAsync(31_000)
    const onDisk = () =>
      JSON.stringify([[...fakeDb.blocks.values()], [...fakeDb.memory.values()], fakeDb.settings])
    const was = onDisk()
    /* the next start: the copy does not open */
    fakeDb.refuse.add('load')
    vi.setSystemTime(TUE(9, 45))
    useMew.setState({ ...pristine, nowMs: TUE(9, 45).getTime() }, true)
    await useMew.getState().hydrate()
    expect(useMew.getState().openFailed).toBe(true) // App shows the line, not the curtain
    expect(useMew.getState().hydrated).toBe(false)
    /* the clock, a capture, a close: nothing lands over the copy */
    await useMew.getState().tick()
    useMew.getState().updateSettings({ mewName: 'Default' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(onDisk()).toBe(was)
    /* "try again now", and it opens: the week is the one on disk */
    fakeDb.refuse.delete('load')
    await useMew.getState().hydrate()
    expect(useMew.getState().openFailed).toBe(false)
    expect(useMew.getState().hydrated).toBe(true)
    expect(
      JSON.stringify(
        useMew
          .getState()
          .blocks.map((b) => b.id)
          .sort()
      )
    ).toBe(JSON.stringify([...fakeDb.blocks.keys()].sort()))
    expect(useMew.getState().settings.mewName).not.toBe('Default')
  })

  it('a restore whose read-back fails: the screen says the copy is out of reach, nothing is written over it, and the tap opens the restored week (forward join)', async () => {
    await fresh(TUE(9, 40))
    const backup = await useMew.getState().exportData()
    const backupIds = (JSON.parse(backup) as { blocks: Block[] }).blocks.map((b) => b.id).sort()
    await say('block 1h for spec review today at 15')
    await vi.advanceTimersByTimeAsync(31_000)
    /* the restore lands, and reading the copy back fails */
    fakeDb.refuse.add('load')
    expect(await useMew.getState().restoreFile(backup)).toBeNull()
    /* the week from before the restore is off the screen: the line shows */
    expect(useMew.getState().openFailed).toBe(true)
    expect(useMew.getState().hydrated).toBe(false)
    const onDisk = () => JSON.stringify([[...fakeDb.blocks.keys()].sort(), fakeDb.settings])
    const was = onDisk()
    expect([...fakeDb.blocks.keys()].sort()).toEqual(backupIds)
    await useMew.getState().tick()
    useMew.getState().updateSettings({ mewName: 'Default' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(onDisk()).toBe(was)
    /* "try again now": the restored week */
    fakeDb.refuse.delete('load')
    await useMew.getState().hydrate()
    expect(useMew.getState().hydrated).toBe(true)
    expect(
      useMew
        .getState()
        .blocks.map((b) => b.id)
        .sort()
    ).toEqual(backupIds)
  })

  it('IndexedDB deleted while running: everything in memory is persisted again, and MEW says so', async () => {
    await fresh(TUE(9, 40))
    await say('block 1h for spec review today at 15')
    useMew.getState().capture('call the bank')
    await vi.advanceTimersByTimeAsync(31_000)
    const s = useMew.getState()
    expect(s.captures.length).toBeGreaterThan(0)
    /* the copy is cleared under the running app */
    fakeDb.reset()
    for (const handler of lostRef.all) handler()
    await vi.advanceTimersByTimeAsync(0)
    expect([...fakeDb.blocks.keys()].sort()).toEqual(s.blocks.map((b) => b.id).sort())
    expect([...fakeDb.captures.keys()].sort()).toEqual(s.captures.map((c) => c.id).sort())
    expect([...fakeDb.memory.keys()].sort()).toEqual(s.memory.map((e) => e.id).sort())
    expect(fakeDb.settings?.mewName).toBe(s.settings.mewName)
    for (const m of s.chat) expect(fakeDb.chat.has(m.id)).toBe(true)
    expect(lastMsg().body).toBe(
      "This device's copy of your week was cleared while MEW was open, so I saved everything on screen into it again: the week, captures, memory, settings and the chat on screen."
    )
    expect(fakeDb.chat.has(lastMsg().id)).toBe(true)
  })

  it('an unreadable backup says so', async () => {
    await fresh(TUE(9, 40))
    const week = JSON.stringify(useMew.getState().blocks)
    const said = await useMew.getState().restoreFile('{"blocks":[{"id":"b1","title":"Spec')
    expect(said).toBe(
      'That file reads as something other than a MEW backup, so your week stays as it is.'
    )
    /* a file that did not read at all has its own line */
    expect(await useMew.getState().restoreFile(null)).toBe(
      'That file was out of reach just now, so your week stays as it is. Pick it again, or another copy.'
    )
    expect(JSON.stringify(useMew.getState().blocks)).toBe(week)
  })

  it('a file that reads as JSON and holds no MEW backup says so where the tap was, once', async () => {
    await fresh(TUE(9, 40))
    const week = JSON.stringify(useMew.getState().blocks)
    const lines = chat().length
    expect(await useMew.getState().restoreFile('{"calendar":"an export of something else"}')).toBe(
      'That file reads as something other than a MEW backup, so your week stays as it is.'
    )
    /* the line is the picker's: the chat gets no second one */
    expect(chat()).toHaveLength(lines)
    expect(JSON.stringify(useMew.getState().blocks)).toBe(week)
  })

  it('a restore that fails says so', async () => {
    await fresh(TUE(9, 40))
    const backup = await useMew.getState().exportData()
    await say('block 1h for spec review today at 15')
    const week = JSON.stringify(useMew.getState().blocks)
    fakeDb.refuse.add('import')
    expect(await useMew.getState().restoreFile(backup)).toBe(
      'That restore stopped before it changed anything, so your week stays as it is, and so does the file, ready for another try.'
    )
    expect(JSON.stringify(useMew.getState().blocks)).toBe(week)
    /* and once it goes through, the restore says so in chat */
    fakeDb.refuse.delete('import')
    expect(await useMew.getState().restoreFile(backup)).toBeNull()
    expect(lastMsg().body).toMatch(/^Restored —/)
  })

  it('"download a copy" when this device reads nothing either: the copy is the screen\'s, and one line says what it holds', async () => {
    await fresh(TUE(9, 40))
    await drain()
    fakeDb.refuse.add('chat')
    fakeDb.refuse.add('memory')
    fakeDb.refuse.add('export')
    await say('block 1h for spec review today at 15')
    await vi.advanceTimersByTimeAsync(1_000 + 5_000 + 15_000)
    const line = nudges('storage')
    expect(line).toHaveLength(1)
    downloaded.length = 0
    act(line[0], 'download')
    await vi.waitFor(() => expect(downloaded).toHaveLength(1))
    /* task 278: one line after it says what the copy holds, and the copy is
       the screen as the tap found it, before that line */
    expect(lastMsg().body).toBe(
      'The copy you just downloaded holds what this window shows: the week, captures, the chat on screen, memory and settings.'
    )
    expect(downloaded[0].name).toBe(`mew-backup-${dayKey(TUE(9, 40))}.json`)
    const copy = JSON.parse(downloaded[0].json)
    expect(copy.blocks.map((b: Block) => b.title)).toEqual(
      useMew.getState().blocks.map((b) => b.title)
    )
    expect(copy.chat.map((m: ChatMessage) => m.id)).toEqual(
      chat()
        .slice(0, -1)
        .map((m) => m.id)
    )
    expect(copy.settings.anthropicKey ?? '').toBe('')
  })

  it('a restore that fails while writes are held: the week on screen is written once the store takes writes', async () => {
    await fresh(TUE(9, 40))
    const backup = await useMew.getState().exportData()
    await drain()
    fakeDb.refuse.add('blocks')
    fakeDb.refuse.add('chat')
    fakeDb.refuse.add('import')
    await say('block 1h for spec review today at 15')
    const spec = useMew.getState().blocks.find((b) => /spec review/.test(b.title))!
    expect(fakeDb.blocks.has(spec.id)).toBe(false)
    expect(await useMew.getState().restoreFile(backup)).toBe(
      'That restore stopped before it changed anything, so your week stays as it is, and so does the file, ready for another try.'
    )
    /* the store takes writes again: what the screen holds lands */
    fakeDb.refuse.clear()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(fakeDb.blocks.get(spec.id)).toMatchObject({ title: spec.title, dayKey: spec.dayKey })
    expect(chat().filter((m) => !fakeDb.chat.has(m.id))).toEqual([])
  })

  it('a chat line queues a backup', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    await drain()
    await vi.advanceTimersByTimeAsync(31_000)
    const before = desktopFake.written.length
    const was = JSON.stringify([
      useMew.getState().blocks,
      useMew.getState().captures,
      useMew.getState().memory,
    ])
    await say('thanks, that is all for now')
    expect(
      JSON.stringify([
        useMew.getState().blocks,
        useMew.getState().captures,
        useMew.getState().memory,
      ])
    ).toBe(was) // only the chat changed
    /* PERF 22: a chat line alone takes the chat window (10 minutes), not
       the week's 30 s, and the backup then holds it */
    await vi.advanceTimersByTimeAsync(31_000)
    expect(desktopFake.written).toHaveLength(before)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(desktopFake.written.length).toBeGreaterThan(before)
    expect(desktopFake.written.at(-1)).toContain('thanks, that is all for now')
  })
})

/* ── DS-1: a seeded boot never writes over the owner's backup ──────────
   A reinstall (or a webview reset) boots on an empty profile: MEW seeds the
   demo week and offers the backup it found. The boot's first tick writes
   settings, which arms the 30 s backup timer; that write must not land on the
   owner's backup before the owner answers. */

describe("DS-1: a seeded boot keeps the owner's backup", () => {
  const drain = () => vi.advanceTimersByTimeAsync(0)
  const OWN = "the owner's own block — deep work"
  /* the owner's week on disk, nothing like the seed */
  const ownWeek = (title = OWN) =>
    JSON.stringify({
      blocks: [
        {
          id: uid(),
          title,
          tag: 'work',
          dayKey: dayKey(TUE(9)),
          startMin: 9 * 60,
          endMin: 10 * 60,
          status: 'open',
        },
      ],
      captures: [],
      chat: [],
      memory: [],
      settings: null,
    })
  const titles = () => useMew.getState().blocks.map((b) => b.title)
  const closeWindow = async () => {
    for (const hook of closeFlushRef.all) if (hook.dirty()) await hook.flush()
  }
  /* a seeded desktop boot with the owner's backup on disk, and the app's
     first tick (it writes today's once-a-day keys into settings) */
  async function seededBoot(backup: string | null) {
    desktopFake.tauri = true
    desktopFake.backup = backup
    await fresh(TUE(9, 40))
    await drain()
    await useMew.getState().tick()
    await drain()
  }

  it('restore accepted after the first backup timer still brings back the disk week', async () => {
    const theirs = ownWeek()
    await seededBoot(theirs)
    const offer = nudges('restore')[0]
    expect(offer).toBeDefined()

    await vi.advanceTimersByTimeAsync(31_000) // the boot tick's write armed the timer
    expect(desktopFake.written).toHaveLength(0)

    act(offer, 'accept')
    await vi.waitFor(() => expect(lastMsg().body).toMatch(/^Restored —/))
    expect(titles()).toContain(OWN)
    expect(titles()).not.toContain('Q3 deck — deep work') // the demo week is gone
    /* the file on disk is, byte for byte, the one the offer was made from */
    expect(desktopFake.backup).toBe(theirs)
  })

  it('the tap restores the backup the offer named, even when the file changes after', async () => {
    const theirs = ownWeek()
    await seededBoot(theirs)
    const offer = nudges('restore')[0]
    desktopFake.backup = ownWeek('a later file — not the one offered')
    act(offer, 'accept')
    await vi.waitFor(() => expect(lastMsg().body).toMatch(/^Restored —/))
    expect(titles()).toContain(OWN)
    expect(titles()).not.toContain('a later file — not the one offered')
  })

  it('while the offer is open on the untouched seed, nothing is written, across a restart', async () => {
    const theirs = ownWeek()
    await seededBoot(theirs)
    /* MEW's own writes (the tick's keys, its lines) and a settings change
       leave the seed untouched; the timer and the close write nothing */
    useMew.getState().updateSettings({ mewName: 'Pixie' })
    await vi.advanceTimersByTimeAsync(31_000)
    await closeWindow()
    expect(desktopFake.written).toHaveLength(0)
    expect(desktopFake.backup).toBe(theirs)

    /* the next launch: the offer is still open, so the disk stays held */
    await useMew.getState().hydrate()
    await useMew.getState().tick()
    await vi.advanceTimersByTimeAsync(31_000)
    await closeWindow()
    expect(desktopFake.written).toHaveLength(0)
    expect(desktopFake.backup).toBe(theirs)
    expect(nudges('restore')).toHaveLength(1) // no second offer

    /* the offer from before the restart reads the file, which nothing wrote */
    act(nudges('restore')[0], 'accept')
    await vi.waitFor(() => expect(lastMsg().body).toMatch(/^Restored —/))
    expect(titles()).toContain(OWN)
  })

  it('once the owner works on the demo week with the offer open, the backup is kept and the offer points at it', async () => {
    const theirs = ownWeek()
    await seededBoot(theirs)
    const first = nudges('restore')[0]
    /* the owner plans in the demo week without tapping, and closes MEW: a
       way out keeps a held disk as it is (task 188, one hold rule) */
    await say('block 1h for spec review today at 15')
    await closeWindow()
    expect(desktopFake.ops).toEqual([])
    expect(useMew.getState().settings.backupHold).toBe('offer')
    /* act, at the backup's 30 s timer: the offered backup is kept first, then
       this week is backed up */
    await vi.advanceTimersByTimeAsync(31_000)
    expect(desktopFake.kept).toEqual([theirs])
    expect(desktopFake.ops).toEqual(['keep', 'write'])
    expect(
      JSON.parse(desktopFake.backup!).blocks.some((b: { title: string }) =>
        /spec review/i.test(b.title)
      )
    ).toBe(true)
    const machine = useMew.getState().settings
    expect(machine.backupHold).toBeUndefined()
    expect(machine.backupOffer).toBe('mew-backup-kept-2026-06-09.json')
    /* then offer: one line says where it is, and the tap still restores it */
    const open = nudges('restore').filter((m) => !m.resolved)
    expect(open).toHaveLength(1)
    expect(open[0].body).toBe(
      "Your earlier backup is kept as Documents/MEW/mew-backup-kept-2026-06-09.json, and this week's backups go on from here. Want me to bring it back?"
    )
    expect(useMew.getState().chat.find((m) => m.id === first.id)!.resolved).toBe(
      'kept as a dated copy'
    )

    /* after a restart the tap reads the kept copy, not mew-backup.json,
       which now holds the demo week */
    await useMew.getState().hydrate()
    act(open[0], 'accept')
    await vi.waitFor(() => expect(lastMsg().body).toMatch(/^Restored —/))
    expect(titles()).toContain(OWN)
    expect(titles()).not.toContain('Q3 deck — deep work')
    expect(useMew.getState().settings.backupOffer).toBeUndefined()
  })

  it('declining keeps the old backup under a dated name and says where', async () => {
    const theirs = ownWeek()
    await seededBoot(theirs)
    act(nudges('restore')[0], 'decline')
    await vi.waitFor(() =>
      expect(lastMsg().body).toBe(
        'Starting fresh. Your earlier backup is kept as Documents/MEW/mew-backup-kept-2026-06-09.json.'
      )
    )
    expect(desktopFake.kept).toEqual([theirs])
    expect(desktopFake.written).toHaveLength(0)

    /* from here the fresh week is backed up as usual, after the copy */
    await say('block 1h for spec review today at 15')
    await vi.advanceTimersByTimeAsync(31_000)
    expect(desktopFake.ops).toEqual(['keep', 'write'])
    expect(JSON.parse(desktopFake.backup!).blocks.length).toBeGreaterThan(1)
    expect(useMew.getState().settings.backupHold).toBeUndefined()
  })

  it('a declined offer whose copy is refused writes nothing until the copy is kept', async () => {
    const theirs = ownWeek()
    await seededBoot(theirs)
    desktopFake.keepRefuse = true
    act(nudges('restore')[0], 'decline')
    await vi.waitFor(() =>
      expect(lastMsg().body).toBe(
        'Starting fresh. Your earlier backup stays in Documents/MEW/mew-backup.json, and I keep a copy of it before I write the next backup.'
      )
    )
    await say('block 1h for spec review today at 15')
    await vi.advanceTimersByTimeAsync(31_000)
    await closeWindow()
    expect(desktopFake.written).toHaveLength(0)
    expect(desktopFake.backup).toBe(theirs)

    desktopFake.keepRefuse = false
    await say('block 30m for inbox today at 16:30')
    await vi.advanceTimersByTimeAsync(31_000)
    expect(desktopFake.kept).toEqual([theirs])
    expect(desktopFake.ops).toEqual(['keep', 'write'])
    /* task 113, R2: the copy that line promised is kept, and said where, once */
    const where = `Your earlier backup is kept as Documents/MEW/${keptName(1)}, and this week's backups go on from here.`
    expect(useMew.getState().chat.filter((m) => m.body === where)).toHaveLength(1)
  })

  it('a backup on disk that does not open at boot is kept as it is, and offered once it opens', async () => {
    /* the file is there, and reading it fails (a cloud file offline, a
       locked file): no offer can read it yet */
    const theirs = ownWeek()
    desktopFake.readFails = true
    await seededBoot(theirs)
    expect(useMew.getState().settings.backupHold).toBe('keep')
    const wait = nudges('restore')
    expect(wait).toHaveLength(1)
    expect(wait[0].body).toBe(
      'Your backup in Documents/MEW/mew-backup.json is there and out of reach just now, so I keep it exactly as it is and try it again at the next start.'
    )
    expect(wait[0].actions!.map((x) => x.label)).toEqual(['try again now'])

    /* the owner's first message: still nothing is written over the file,
       and today's dated copy keeps the week on disk meanwhile (ruling 7) */
    await say('block 1h for spec review today at 15')
    await vi.advanceTimersByTimeAsync(31_000)
    await closeWindow()
    expect(desktopFake.written).toHaveLength(0)
    expect(desktopFake.backup).toBe(theirs)
    expect(desktopFake.dated.length).toBeGreaterThan(0)
    expect(desktopFake.dated.at(-1)).toContain('spec review')

    /* "try again now" while it is still out of reach says so, once more */
    act(wait[0], 'retry')
    await vi.waitFor(() =>
      expect(lastMsg().body).toBe(
        'Documents/MEW/mew-backup.json is still out of reach, so it stays as it is, and I try it again at the next start.'
      )
    )

    /* the next start, and the file opens: it is kept, then offered */
    desktopFake.readFails = false
    await useMew.getState().hydrate()
    await drain()
    expect(desktopFake.kept).toEqual([theirs])
    const offer = nudges('restore').filter((m) => !m.resolved)
    expect(offer).toHaveLength(1)
    expect(offer[0].actions!.map((x) => x.id)).toEqual(['accept', 'decline'])
    expect(useMew.getState().settings.backupHold).toBeUndefined()

    /* backups go on after the copy, in that order */
    await say('block 30m for inbox today at 16:30')
    await vi.advanceTimersByTimeAsync(31_000)
    expect(desktopFake.ops.filter((op) => op !== 'dated')).toEqual(['keep', 'write'])
    act(offer[0], 'accept')
    await vi.waitFor(() => expect(lastMsg().body).toMatch(/^Restored —/))
    expect(titles()).toContain(OWN)
  })

  it("with mew-backup.json held unread, the storage line names the held copy, and today's dated copy holds the window too", async () => {
    const theirs = ownWeek()
    desktopFake.readFails = true
    desktopFake.heldOn = true
    await seededBoot(theirs)
    await say('block 1h for spec review today at 15')
    await vi.advanceTimersByTimeAsync(31_000)
    /* this device refuses its writes from here: today's dated copy holds
       the week, and mew-backup.json stays as it is; the line names the held
       copy (task 273: the next start writes today's dated copy again) */
    fakeDb.refuse.add('chat')
    await say('block 30m for inbox today at 16:30')
    await vi.advanceTimersByTimeAsync(1_000 + 5_000 + 15_000)
    const line = nudges('storage')
    expect(line).toHaveLength(1)
    expect(line[0].body).toBe(
      `Your latest changes are held in this window, and I keep writing them to this device every half minute. Everything from this window is safe in Documents/MEW/mew-backup-held-2026-06-09.json, written just now.`
    )
    expect(desktopFake.backup).toBe(theirs)
    expect(desktopFake.dated.at(-1)).toContain('inbox')
    expect(desktopFake.held).toContain('inbox')
  })

  it("two starts on one held day write one dated file: the store keeps its name with the hold, a restore keeps this device's, and it goes with the hold (round 2, R2)", async () => {
    const theirs = ownWeek()
    desktopFake.readFails = true
    await seededBoot(theirs)
    await say('block 1h for spec review today at 15')
    await vi.advanceTimersByTimeAsync(31_000)
    const name = `mew-backup-${dayKey(new Date())}.json`
    expect(desktopFake.datedOwn).toEqual([undefined])
    expect(useMew.getState().settings.backupDated).toBe(name)
    /* a second start the same day hands that name back to the writer */
    vi.setSystemTime(TUE(11))
    useMew.setState({ ...pristine, nowMs: TUE(11).getTime() }, true)
    await useMew.getState().hydrate()
    await drain()
    await say('block 30m for inbox today at 16:30')
    await vi.advanceTimersByTimeAsync(31_000)
    expect(desktopFake.datedOwn.at(-1)).toBe(name)
    /* a restore of a backup that names another device's dated copy keeps
       this device's own */
    const backup = JSON.parse(await useMew.getState().exportData()) as {
      settings: Record<string, unknown>
    }
    backup.settings.backupDated = `mew-backup-${dayKey(new Date())}-7.json`
    await useMew.getState().importData(JSON.stringify(backup))
    await drain()
    expect(useMew.getState().settings.backupDated).toBe(name)
    /* the file opens: the hold lifts, and the name goes with it */
    desktopFake.readFails = false
    await say('block 15m for a stretch today at 17')
    await vi.advanceTimersByTimeAsync(31_000)
    expect(useMew.getState().settings.backupHold).toBeUndefined()
    expect(useMew.getState().settings.backupDated).toBeUndefined()
  })

  it('an untouched seed writes nothing over a backup that arrives after the boot', async () => {
    /* no file at the boot, so no offer; a sync client brings the owner's
       backup down a moment later */
    await seededBoot(null)
    expect(nudges('restore')).toHaveLength(0)
    const theirs = ownWeek()
    desktopFake.backup = theirs

    /* MEW's own writes (the tick's keys, its lines, its scaffold) and a
       settings change leave the seed untouched: the timer and the close write
       nothing over the file */
    useMew.getState().updateSettings({ mewName: 'Pixie' })
    await vi.advanceTimersByTimeAsync(31_000)
    await closeWindow()
    expect(desktopFake.written).toHaveLength(0)
    expect(desktopFake.backup).toBe(theirs)
    expect(useMew.getState().settings.seedPrint).toBeDefined()
  })

  it('a tap on a backup that does not open says so and offers to try again', async () => {
    const theirs = ownWeek()
    await seededBoot(theirs)
    /* a restart, and then the file stops opening (a cloud file offline) */
    await useMew.getState().hydrate()
    desktopFake.readFails = true
    act(nudges('restore')[0], 'accept')
    await vi.waitFor(() =>
      expect(lastMsg().body).toBe(
        'Documents/MEW/mew-backup.json is out of reach just now, so this week stays as it is. I keep that file exactly as it is and try it again at the next start.'
      )
    )
    expect(lastMsg().actions!.map((x) => x.label)).toEqual(['try again now'])
    expect(useMew.getState().settings.backupHold).toBe('keep')
    expect(titles()).toContain('Q3 deck — deep work') // the week stays as it is

    /* it opens: kept, offered, restored */
    desktopFake.readFails = false
    act(lastMsg(), 'retry')
    await vi.waitFor(() => expect(desktopFake.kept).toEqual([theirs]))
    const offer = nudges('restore').filter((m) => !m.resolved)
    expect(offer).toHaveLength(1)
    act(offer[0], 'accept')
    await vi.waitFor(() => expect(lastMsg().body).toMatch(/^Restored —/))
    expect(titles()).toContain(OWN)
  })

  it('an offered file that is not a MEW backup keeps the week, says so once, and is kept before the next write', async () => {
    const notOurs = '{"blocks": [' // opens, and is no MEW backup
    await seededBoot(notOurs)
    act(nudges('restore')[0], 'accept')
    await vi.waitFor(() =>
      expect(lastMsg().body).toBe(
        'That file opened as something other than a MEW backup, so this week stays as it is. The backup stays in Documents/MEW/mew-backup.json, and I keep a copy of it before I write the next backup.'
      )
    )
    expect(
      useMew.getState().chat.filter((m) => /something other than a MEW backup/.test(m.body))
    ).toHaveLength(1)
    expect(useMew.getState().settings.backupHold).toBe('keep')
    expect(titles()).toContain('Q3 deck — deep work')
    await say('block 1h for spec review today at 15')
    await vi.advanceTimersByTimeAsync(31_000)
    expect(desktopFake.kept).toEqual([notOurs])
    expect(desktopFake.ops).toEqual(['keep', 'write'])
  })

  /* SEC 2 with DS-1: the tap restores through restoreBackup, so a file that
     opens and holds no MEW backup (restore safety M4) takes the tap's own
     catch: its one line, a copy owed before the next write, and no line or
     way back of a restore */
  it.each([
    ['JSON of another shape', JSON.stringify({ events: [{ title: 'Weekly review' }] })],
    ['a list of another kind', JSON.stringify({ name: 'Groceries', items: ['milk', 'bread'] })],
    ['an empty object', '{}'],
    ['blocks with no memory array', JSON.stringify({ blocks: [] })],
  ])(
    "an offered file that opens as %s keeps the week, says the tap's one line, and is kept before the next write",
    async (_, notOurs) => {
      const line =
        'That file opened as something other than a MEW backup, so this week stays as it is. The backup stays in Documents/MEW/mew-backup.json, and I keep a copy of it before I write the next backup.'
      await seededBoot(notOurs)
      act(nudges('restore')[0], 'accept')
      await vi.waitFor(() => expect(lastMsg().body).toBe(line))
      expect(
        chat()
          .filter((m) => m.role === 'mew' && /MEW backup|^Restored/.test(m.body))
          .map((m) => m.body)
      ).toEqual([line])
      expect(useMew.getState().settings.backupHold).toBe('keep')
      expect(useMew.getState().settings.backupOffer).toBeUndefined()
      expect(useMew.getState().restoreSnapshot).toBeNull()
      expect(titles()).toContain('Q3 deck — deep work')
      await say('block 1h for spec review today at 15')
      await vi.advanceTimersByTimeAsync(31_000)
      expect(desktopFake.kept).toEqual([notOurs])
      expect(desktopFake.ops).toEqual(['keep', 'write'])
    }
  )

  it("a profile brought back by a tap never brings an open offer's hold with it", async () => {
    await seededBoot(ownWeek())
    expect(useMew.getState().settings.backupHold).toBe('offer')
    /* a copy of this profile taken while its offer was open (a put-back
       snapshot, a file the owner saved), brought back by a tap */
    const copy = JSON.stringify({
      blocks: useMew.getState().blocks,
      captures: [],
      chat: [],
      memory: [],
      settings: { ...useMew.getState().settings },
    })
    await useMew.getState().importData(copy)
    expect(useMew.getState().settings.backupHold).toBeUndefined()
    await say('block 1h for spec review today at 15')
    await vi.advanceTimersByTimeAsync(31_000)
    expect(desktopFake.written).toHaveLength(1)
  })

  it('a copy still owed to a declined offer stays owed through an import', async () => {
    const theirs = ownWeek()
    await seededBoot(theirs)
    desktopFake.keepRefuse = true
    act(nudges('restore')[0], 'decline')
    await vi.waitFor(() => expect(lastMsg().body).toMatch(/^Starting fresh/))
    await useMew.getState().importData(ownWeek('a file the owner opened'))
    expect(useMew.getState().settings.backupHold).toBe('keep')
    desktopFake.keepRefuse = false
    await say('block 1h for spec review today at 15')
    await vi.advanceTimersByTimeAsync(31_000)
    expect(desktopFake.kept).toEqual([theirs])
    expect(desktopFake.ops).toEqual(['keep', 'write'])
  })

  it('a new install with no backup on disk still writes its first one', async () => {
    await seededBoot(null)
    useMew.getState().updateSettings({ mewName: 'Pixie' })
    await vi.advanceTimersByTimeAsync(31_000)
    expect(desktopFake.written).toHaveLength(1)
    expect(useMew.getState().settings.backupHold).toBeUndefined()
  })
})

/* ── brain engine choice: three doors, one wire contract ─────────────── */

describe('brain mode setting', () => {
  it('round-trips through settings persistence with the merge-defaults backfill', async () => {
    await fresh(TUE(9, 40))
    expect(useMew.getState().settings.brainMode).toBe('endpoint') // the default
    useMew.getState().updateSettings({
      brainMode: 'supabase',
      brainEnabled: true,
      brainUrl: 'https://brain.example.dev',
      brainToken: 'mew-serve-key', // the serve's API key — persists locally, never rides in backups
    })
    expect(useMew.getState().settings.brainMode).toBe('supabase')
    /* a fresh hydrate from the same storage keeps the choice */
    await useMew.getState().hydrate()
    expect(useMew.getState().settings.brainMode).toBe('supabase')
    expect(useMew.getState().settings.brainUrl).toBe('https://brain.example.dev')
    expect(useMew.getState().settings.brainToken).toBe('mew-serve-key')
    await vi.advanceTimersByTimeAsync(60_000) // drain any batcher window
  })

  it('mode is presentation; placement is mode-independent and never waits on the brain', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainMode: 'supabase', brainEnabled: true })
    await say('block 30m for inbox today at 15')
    expect(useMew.getState().blocks.some((b) => /inbox/i.test(b.title))).toBe(true) // the week never blocks
    await vi.advanceTimersByTimeAsync(60_000)
  })
})

/* ── interface font setting: presentation-only, persisted, backfilled ──── */

describe('interface font setting', () => {
  it('defaults to hanken so existing users see no change', async () => {
    await fresh(TUE(9, 40))
    expect(useMew.getState().settings.uiFont).toBe('hanken')
  })

  it('round-trips an override through settings persistence', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ uiFont: 'open-sans' })
    expect(useMew.getState().settings.uiFont).toBe('open-sans')
    /* a fresh hydrate from the same storage keeps the choice */
    await useMew.getState().hydrate()
    expect(useMew.getState().settings.uiFont).toBe('open-sans')
    await vi.advanceTimersByTimeAsync(60_000) // drain any batcher window
  })

  it('backfills the default when a pre-uiFont snapshot is restored', async () => {
    await fresh(TUE(9, 40))
    /* a backup written before this field existed — restore must not crash and
       the merge-defaults backfill fills uiFont with the default */
    const legacy = { ...useMew.getState().settings } as Partial<Settings>
    delete legacy.uiFont
    const week = JSON.parse(await useMew.getState().exportData()) as Record<string, unknown>
    await useMew.getState().importData(JSON.stringify({ ...week, settings: legacy }))
    expect(useMew.getState().settings.uiFont).toBe('hanken')
    await vi.advanceTimersByTimeAsync(60_000)
  })
})

/* ── first-run concept tour gate (#160) ──────────────────────────────── */

describe('onboarding tour first-run flag', () => {
  it('defaults to unseen on a fresh seed so the tour shows once', async () => {
    await fresh(TUE(9, 40))
    expect(useMew.getState().settings.hasSeenOnboarding).toBe(false)
  })

  it('dismiss sets the flag, persists it, and a reload keeps the tour gone', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().dismissOnboarding()
    expect(useMew.getState().settings.hasSeenOnboarding).toBe(true)
    expect(fakeDb.settings?.hasSeenOnboarding).toBe(true) // written to storage
    /* re-hydrate from the same storage — the tour must not reappear */
    await useMew.getState().hydrate()
    expect(useMew.getState().settings.hasSeenOnboarding).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
  })

  it('dismiss is idempotent — already-seen never re-persists', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().dismissOnboarding()
    fakeDb.settings = null // prove a second dismiss writes nothing new
    useMew.getState().dismissOnboarding()
    expect(fakeDb.settings).toBeNull()
    expect(useMew.getState().settings.hasSeenOnboarding).toBe(true)
  })

  it('backfills the default when a pre-onboarding snapshot is restored', async () => {
    await fresh(TUE(9, 40))
    /* a backup written before this field existed — the tour treats a missing
       flag as unseen, so a returning user gets the one-time tour, never a crash */
    const legacy = { ...useMew.getState().settings } as Partial<Settings>
    delete legacy.hasSeenOnboarding
    const week = JSON.parse(await useMew.getState().exportData()) as Record<string, unknown>
    await useMew.getState().importData(JSON.stringify({ ...week, settings: legacy }))
    expect(useMew.getState().settings.hasSeenOnboarding).toBe(false)
    await vi.advanceTimersByTimeAsync(60_000)
  })
})

/* ── onboarding v2 guided cursor (#306) ──────────────────────────────── */

describe('onboarding v2 guided steps (#306)', () => {
  it('advance walks tour → keys → calendar → plan, gate still closed', async () => {
    await fresh(TUE(9, 40))
    expect(useMew.getState().onboardingStep).toBe('tour')
    useMew.getState().advanceOnboarding()
    expect(useMew.getState().onboardingStep).toBe('keys')
    useMew.getState().advanceOnboarding()
    expect(useMew.getState().onboardingStep).toBe('calendar')
    useMew.getState().advanceOnboarding()
    expect(useMew.getState().onboardingStep).toBe('plan')
    expect(useMew.getState().settings.hasSeenOnboarding).toBe(false) // nothing completed yet
    await vi.advanceTimersByTimeAsync(60_000)
  })

  it('advancing past plan completes onboarding and resets the (non-persisted) cursor', async () => {
    await fresh(TUE(9, 40))
    for (let i = 0; i < 3; i++) useMew.getState().advanceOnboarding() // → plan
    expect(useMew.getState().onboardingStep).toBe('plan')
    useMew.getState().advanceOnboarding() // plan → done
    expect(useMew.getState().settings.hasSeenOnboarding).toBe(true)
    expect(fakeDb.settings?.hasSeenOnboarding).toBe(true)
    expect(useMew.getState().onboardingStep).toBe('tour')
    await vi.advanceTimersByTimeAsync(60_000)
  })

  it('every step’s "later" leaves clean defaults — no key, no client ID written', async () => {
    await fresh(TUE(9, 40))
    const before = useMew.getState().settings
    for (let i = 0; i < 4; i++) useMew.getState().advanceOnboarding() // walk all the way through
    const after = useMew.getState().settings
    expect(after.anthropicKey).toBe(before.anthropicKey) // keyless floor intact
    expect(after.openaiKey).toBe(before.openaiKey)
    expect(after.googleClientId).toBe(before.googleClientId) // local-only intact
    expect(after.planMode).toBe(before.planMode)
    expect(after.hasSeenOnboarding).toBe(true) // the only thing that flips is the gate
    await vi.advanceTimersByTimeAsync(60_000)
  })

  it('skip-all mid-flow resets the cursor and closes for good', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().advanceOnboarding() // → keys
    useMew.getState().advanceOnboarding() // → calendar
    useMew.getState().dismissOnboarding() // "Skip all"
    expect(useMew.getState().onboardingStep).toBe('tour')
    expect(useMew.getState().settings.hasSeenOnboarding).toBe(true)
    await vi.advanceTimersByTimeAsync(60_000)
  })
})

/* ── preferences change mechanics, not just prose ────────────────────── */

describe('prefs applied at placement', () => {
  it('gym → 07:00 set: "add gym tomorrow" auto-places at 07:00 and credits the rule', async () => {
    await fresh(TUE(9, 40))
    await say('remember that gym is always at 7am')
    await say('add gym tomorrow')
    const tomorrow = addDaysKey(dayKey(TUE(9, 40)), 1)
    const gym = useMew.getState().blocks.find((b) => b.dayKey === tomorrow && /gym/i.test(b.title))!
    expect(gym.startMin).toBe(7 * 60)
    expect(lastMsg().body).toContain('(your standing rule)')
  })

  it('explicit wins: "add gym tomorrow at 6pm" places 18:00, no credit', async () => {
    await fresh(TUE(9, 40))
    await say('remember that gym is always at 7am')
    await say('add gym tomorrow at 6pm')
    const tomorrow = addDaysKey(dayKey(TUE(9, 40)), 1)
    const gym = useMew.getState().blocks.find((b) => b.dayKey === tomorrow && /gym/i.test(b.title))!
    expect(gym.startMin).toBe(18 * 60)
    expect(lastMsg().body).not.toContain('standing rule')
  })

  it('duration-default sizes an unstated block', async () => {
    await fresh(TUE(9, 40))
    await say('remember the deploy always takes 45 min')
    await say('add deploy tomorrow at 9')
    const tomorrow = addDaysKey(dayKey(TUE(9, 40)), 1)
    const dep = useMew
      .getState()
      .blocks.find((b) => b.dayKey === tomorrow && /deploy/i.test(b.title))!
    expect(dep.endMin - dep.startMin).toBe(45)
  })

  /* #328 (gbrain Pillar 2): deterministic apply on the KEYLESS floor. Two
     confirmed rules fill BOTH the unstated time and duration from a single
     "add X" — proving the whole spec resolves before block creation with no
     model in the loop. #327 will feed richer confirmed rules (tag/window) into
     the same resolver seam; here the stated-rule inputs stand in. */
  it('full spec, keyless: one "add gym" lands time AND duration from confirmed rules', async () => {
    await fresh(TUE(9, 40))
    await say('remember that gym is always at 7am')
    await say('remember gym always takes 45 min')
    await say('add gym tomorrow')
    const tomorrow = addDaysKey(dayKey(TUE(9, 40)), 1)
    const gym = useMew.getState().blocks.find((b) => b.dayKey === tomorrow && /gym/i.test(b.title))!
    expect(gym.startMin).toBe(7 * 60) // the time-default chose the slot
    expect(gym.endMin - gym.startMin).toBe(45) // the duration-default sized it
    expect(lastMsg().body).toContain('(your standing rule)')
  })

  it('move-collision drift follows the rulebook: a pref-flexed sync drifts clear, never fixed (#324)', async () => {
    await fresh(TUE(9, 40))
    const tomorrow = addDaysKey(dayKey(TUE(9, 40)), 1)
    // a clean day so the drift is unambiguous (no seed blocks in the way)
    useMew.setState((s) => ({ blocks: s.blocks.filter((b) => b.dayKey !== tomorrow) }))
    await say('remember that the design sync always moves')
    await say('block design sync tomorrow at 10') // pref-flexed → movable, not fixed
    await say('block deck work tomorrow at 14')
    await say('move deck work to tomorrow at 10') // lands on the flexible sync
    const reply = lastMsg().body
    // the flexible sync drifts out of the way in the SAME pass, named — no ask-after
    expect(reply.toLowerCase()).toContain('moved design sync')
    expect(reply).not.toContain('offer to drift it') // the #102 place-then-ask is gone
    expect(reply).not.toContain("can't move") // it's flexible (the pref), not fixed
    const open = useMew
      .getState()
      .blocks.filter((b) => b.dayKey === tomorrow && b.status === 'open')
    const deck = open.find((b) => /deck work/i.test(b.title))!
    const sync = open.find((b) => /design sync/i.test(b.title))!
    expect(deck.startMin).toBe(10 * 60) // placed exactly as asked
    expect(sync.startMin < deck.endMin && deck.startMin < sync.endMin).toBe(false) // no overlap left
  })
})

/* ── pref-drift: the rulebook follows the life it describes ──────────── */

describe('pref-drift validation', () => {
  /** seed the rule, then live three gym evenings against it */
  async function liveAgainstTheRule() {
    await fresh(TUE(9, 40))
    await say('remember that gym is always at 7am')
    for (const [day, hour] of [
      [-3, 18],
      [-2, 18.5],
      [-1, 19],
    ] as const) {
      useMew.setState((s) => ({
        memory: [
          ...s.memory,
          {
            id: uid(),
            ts: TUE(12).getTime(),
            kind: 'completed' as const,
            dayKey: addDaysKey(dayKey(TUE(9, 40)), day),
            title: 'Gym',
            startMin: hour * 60,
            endMin: hour * 60 + 60,
          },
        ],
      }))
    }
    /* stay "active" so drift never outranks the rulebook check (one nudge
       per tick, priority order). The boot tick carried the morning brief
       (#285), so right-size, the roller, then the rulebook each take one. */
    useMew.setState({ lastActivityMs: TUE(10, 29).getTime() })
    await at(TUE(10, 30)) // right-size
    useMew.setState({ lastActivityMs: TUE(10, 59).getTime() })
    await at(TUE(11, 0)) // break-smaller (the seeded roller)
    useMew.setState({ lastActivityMs: TUE(11, 29).getTime() })
    await at(TUE(11, 30)) // pref-drift
  }

  it('three contradictions → exactly one nudge with live update/keep actions', async () => {
    await liveAgainstTheRule()
    const drifts = nudges('pref-drift')
    expect(drifts).toHaveLength(1)
    expect(drifts[0].body).toContain('your rule says gym starts 07:00')
    expect(drifts[0].actions!.map((a) => a.id)).toEqual(['update', 'keep'])
  })

  it('update rewrites the rule — the rulebook upserts to the observed value', async () => {
    const { prefLinesFrom } = await import('../store')
    await liveAgainstTheRule()
    act(nudges('pref-drift')[0], 'update')
    const lines = prefLinesFrom(useMew.getState().memory, null)
    expect(lines.filter((l) => l.startsWith('gym →'))).toHaveLength(1)
    expect(lines.find((l) => l.startsWith('gym →'))).toContain('starts 18:30')
    expect(lastMsg().body).toBe('Remembered — gym starts 18:30.')
  })

  it('keep resolves quietly and the cooldown holds the peace', async () => {
    await liveAgainstTheRule()
    const offer = nudges('pref-drift')[0]
    act(offer, 'keep')
    expect(chat().find((m) => m.id === offer.id)?.resolved).toBeTruthy()
    useMew.setState({ lastActivityMs: TUE(11, 29).getTime() })
    await at(TUE(11, 30))
    useMew.setState({ lastActivityMs: TUE(11, 59).getTime() })
    await at(TUE(12, 0))
    expect(nudges('pref-drift')).toHaveLength(1) // no re-fire inside the cooldown
  })
})

describe('scheduler slice 2 — scored placement + de-dup (#80, #89)', () => {
  it('re-planning an existing block moves it instead of leaving a twin (#89)', async () => {
    await fresh(TUE(9, 40))
    await say('block 1h for sprint planning today at 2pm')
    expect(
      useMew
        .getState()
        .blocks.filter((b) => /sprint planning/i.test(b.title) && b.status === 'open')
    ).toHaveLength(1)
    await say('block 1h for sprint planning today at 4pm') // plan-not-move: would have twinned
    const open = useMew
      .getState()
      .blocks.filter((b) => /sprint planning/i.test(b.title) && b.status === 'open')
    expect(open).toHaveLength(1) // moved onto the new slot, no second copy
    expect(open[0].startMin).toBe(16 * 60)
    expect(lastMsg().body.toLowerCase()).toContain('moved')
  })

  it('a distinct errand is never collapsed into a similarly-named block', async () => {
    await fresh(TUE(9, 40))
    await say('block 15m for order lunch today at 11')
    await say('block 45m for lunch today at 1pm')
    const open = useMew.getState().blocks.filter((b) => b.status === 'open')
    expect(open.some((b) => /^order lunch/i.test(b.title.trim()))).toBe(true)
    expect(open.some((b) => b.title.split('—')[0].trim().toLowerCase() === 'lunch')).toBe(true) // both survive
  })

  it('auto-placed work lands in free air, never over an existing block (#80 floor)', async () => {
    await fresh(TUE(9, 40))
    await say('block 1h for standup today at 10am')
    await say('block 1h for deep work today') // no time → the oracle picks a conflict-free slot
    const open = useMew.getState().blocks.filter((b) => b.status === 'open')
    const standup = open.find((b) => /standup/i.test(b.title))!
    const deep = open.find((b) => /deep work/i.test(b.title))!
    expect(deep).toBeDefined()
    const overlaps = deep.startMin < standup.endMin && standup.startMin < deep.endMin
    expect(overlaps).toBe(false)
  })
})

describe('scheduler: honor explicit times, drift the flexible side (#324, was #102 place-then-offer)', () => {
  it('explicit new work lands as asked and drifts the colliding flexible block clear in the same pass', async () => {
    await fresh(TUE(9, 40))
    const today = dayKey(TUE(9, 40))
    // a clean day so the drift is unambiguous (no seed blocks in the way)
    useMew.setState((s) => ({ blocks: s.blocks.filter((b) => b.dayKey !== today) }))
    await say('block 1h for deep work today at 2pm') // a flexible work block at 14:00
    await say('block 1h for call with sam today at 2pm') // explicit time, same slot
    const open = useMew.getState().blocks.filter((b) => b.status === 'open' && b.dayKey === today)
    const call = open.find((b) => b.title.toLowerCase() === 'call with sam')!
    const deep = open.find((b) => b.title.toLowerCase() === 'deep work')!
    expect(call).toBeDefined()
    expect(deep).toBeDefined()
    expect(call.startMin).toBe(14 * 60) // placed exactly as the user asked
    // #324: the flexible block drifts clear in the same pass — no place-then-ask
    expect(deep.startMin).not.toBe(14 * 60)
    expect(deep.startMin).toBeGreaterThanOrEqual(call.endMin) // pushed later, never earlier
    expect(deep.startMin < call.endMin && call.startMin < deep.endMin).toBe(false) // no overlap left
    // the reply names what moved rather than offering to drift it later
    expect(lastMsg().body.toLowerCase()).toContain('moved deep work')
  })
})

/* #324 — the live transcript: MEW placed the STG/PROD + v1.x-rc pushes over
   lunch, dinner, and the groceries order, then ASKED "want me to drift them?".
   Backwards. New explicit-time work drifts the user's own flexible blocks clear
   in the same pass and names what moved — no lingering overlap, no place-then-
   ask. Whole flow through the REAL store, keyless floor. */
describe('#324 — own-vs-own collision auto-drift (the live transcript)', () => {
  const TODAY = () => dayKey(TUE(9, 40))
  const openOn = () =>
    useMew.getState().blocks.filter((b) => b.dayKey === TODAY() && b.status === 'open')
  const find = (re: RegExp) => openOn().find((b) => re.test(b.title))!
  const overlapsBlock = (
    a: { startMin: number; endMin: number },
    b: { startMin: number; endMin: number }
  ) => a.startMin < b.endMin && b.startMin < a.endMin

  it('pushes land at their times; lunch, the errand, and dinner drift clear, each named, none left overlapping', async () => {
    await fresh(TUE(9, 40))
    useMew.setState((s) => ({ blocks: s.blocks.filter((b) => b.dayKey !== TODAY()) })) // clean slate

    // the user's own flexible blocks (two meals + an errand)
    await say('block 45m for lunch today at 12pm') // 12:00 — a meal
    await say('block 30m for the groceries order today at 12:45pm') // an errand
    await say('block 1h for dinner today at 6:30pm') // 18:30 — a meal

    // a push lands on BOTH the lunch and the errand in one turn
    await say('block 1h for the STG push today at 12pm') // 12:00–13:00
    const stgReply = lastMsg().body
    // a second push lands on dinner
    await say('block 45m for the v1.1-rc push today at 6:30pm') // 18:30–19:15
    const dinnerReply = lastMsg().body

    const stg = find(/stg push/i)
    const v11 = find(/v1\.1-rc push/i)
    const lunch = find(/lunch/i)
    const errand = find(/groceries order/i)
    const dinner = find(/dinner/i)

    // the explicit work landed exactly as asked
    expect(stg.startMin).toBe(12 * 60)
    expect(v11.startMin).toBe(18 * 60 + 30)

    // every flexible block drifted OFF the push it collided with — nothing lingers
    expect(overlapsBlock(lunch, stg)).toBe(false)
    expect(overlapsBlock(errand, stg)).toBe(false)
    expect(overlapsBlock(dinner, v11)).toBe(false)
    expect(lunch.startMin).not.toBe(12 * 60) // it moved
    expect(errand.startMin).not.toBe(12 * 60 + 45) // it moved

    // the meals re-anchored through the circadian scorer, back inside their windows
    expect(lunch.startMin).toBeGreaterThanOrEqual(12 * 60)
    expect(lunch.endMin).toBeLessThanOrEqual(14 * 60)
    expect(dinner.startMin).toBeGreaterThanOrEqual(18 * 60 + 30)
    expect(dinner.endMin).toBeLessThanOrEqual(20 * 60 + 30)

    // the drift is NAMED in the same reply that placed the push — not asked after
    expect(stgReply.toLowerCase()).toContain('moved lunch')
    expect(stgReply.toLowerCase()).toContain('moved') // errand named in the same breath
    expect(stgReply.toLowerCase()).toContain('groceries order')
    expect(dinnerReply.toLowerCase()).toContain('moved dinner')

    // the #102 place-then-ask is gone — no "offer to drift" anywhere
    expect(stgReply).not.toContain('offer to drift it')
    expect(dinnerReply).not.toContain('offer to drift it')

    // nothing at all still overlaps either push (the whole point)
    for (const push of [stg, v11])
      expect(openOn().filter((b) => b.id !== push.id && overlapsBlock(b, push))).toEqual([])
  })

  it('an external meeting is never moved — an honest overlap note, while own flexible blocks still drift', async () => {
    await fresh(TUE(9, 40))
    useMew.setState((s) => ({ blocks: s.blocks.filter((b) => b.dayKey !== TODAY()) }))
    // an EXTERNAL (calendar) block MEW may not move, plus the user's own lunch
    useMew.setState((s) => ({
      blocks: [
        ...s.blocks,
        {
          id: 'ext-board',
          title: 'Board meeting',
          tag: 'work',
          dayKey: TODAY(),
          startMin: 12 * 60,
          endMin: 13 * 60,
          protected: true,
          status: 'open',
          calendarRefs: [],
          estimateSource: 'user',
          external: { calId: 'work', eventId: 'b1' },
        } as Block,
      ],
    }))
    await say('block 45m for lunch today at 12:15pm') // own meal, overlaps the meeting
    await say('block 1h for the STG push today at 12pm') // 12:00–13:00, hits both
    const reply = lastDone().body

    const board = find(/board meeting/i)
    const lunch = find(/lunch/i)
    // the external meeting stays exactly put — a fact, surfaced honestly
    expect(board.startMin).toBe(12 * 60)
    expect(board.endMin).toBe(13 * 60)
    expect(reply.toLowerCase()).toMatch(/board meeting.*can't move|overlaps.*board meeting/i)
    // the user's own lunch still drifts clear in the same pass
    expect(lunch.startMin).not.toBe(12 * 60 + 15)
    expect(reply.toLowerCase()).toContain('moved lunch')
  })
})

describe('scheduler: a long continuous run earns a pacing rest (#103)', () => {
  const SAT = () => addDaysKey(dayKey(TUE(9, 40)), 4) // Saturday — clear afternoon air

  const restsOn = (key: string) =>
    useMew
      .getState()
      .blocks.filter((b) => b.dayKey === key && b.tag === 'rest' && b.status === 'open')

  it('inserts exactly one short, unprotected breather into a >90-min stretch', async () => {
    await fresh(TUE(9, 40))
    // two back-to-back work blocks → 11:30–14:30 continuous (180 min), seam after at 14:30
    await say('block 1.5h for the migration on saturday at 11:30')
    await say('block 1.5h for the rollout on saturday at 13')
    const rests = restsOn(SAT())
    expect(rests).toHaveLength(1)
    const breather = rests[0]
    expect(breather.protected).toBe(false) // absorbable on the next reshape, not sacred rest
    expect(breather.endMin - breather.startMin).toBeLessThanOrEqual(20)
    expect(breather.endMin - breather.startMin).toBeGreaterThanOrEqual(10)
    expect(lastMsg().body.toLowerCase()).toContain('breather')
  })

  it('re-running a reshape over the same day stacks no second rest (idempotent)', async () => {
    await fresh(TUE(9, 40))
    await say('block 1.5h for the migration on saturday at 11:30')
    await say('block 1.5h for the rollout on saturday at 13')
    expect(restsOn(SAT())).toHaveLength(1)
    // a later plan touches the same day again — the pass must not add a twin
    await say('block 30m for inbox on saturday at 16:30')
    expect(restsOn(SAT())).toHaveLength(1)
  })

  it('a short, isolated block gets no breather added', async () => {
    await fresh(TUE(9, 40))
    // 13:00–13:45 sits clear of the seed's Saturday blocks (Groceries ≤11:30,
    // Reading ≥15:00) — a 45-min run, well under the cap, nothing to pace
    await say('block 45m for a quick fix on saturday at 13')
    expect(restsOn(SAT())).toHaveLength(0)
  })
})

/* #115 — a nudge is reflection, not an interrupt: executors' nudges are held
   until the assistant turn finishes, never spliced into the live stream. */

describe('nudges defer until the turn completes', () => {
  const deckToday = () =>
    useMew.getState().blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === dayKey(TUE(0)))!

  it('a model-driven completion parks its nudge after the streamed reply, in order', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const target = deckToday() // 9:00–11:30 deck; completing at 9:40 reclaims ~110 min → next-up
    /* the model streams a two-part reply and completes the deck between the
       parts — exactly the mid-stream tool call that used to splice a card in */
    scriptedModel.chunks = ['On it — ', 'marked done.']
    scriptedModel.midTurn = (exec) => exec.complete({ query: target.title })
    await say('finish the deck')

    const nu = lastNudge('next-up')
    expect(nu).toBeDefined()
    const c = chat()
    const replyIdx = c.findIndex((m) => m.role === 'mew' && m.body.includes('marked done'))
    const nudgeIdx = c.findIndex((m) => m.id === nu.id)
    expect(replyIdx).toBeGreaterThanOrEqual(0)
    // the card lands AFTER the whole reply — parked, not spliced into the stream
    expect(nudgeIdx).toBeGreaterThan(replyIdx)
  })

  it('observes mid-stream that no nudge card exists until the turn ends', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' }) // route through the scripted adapter
    const target = deckToday()
    let midTurnCount = -1
    scriptedModel.chunks = ['Marking that done… ', 'done.']
    scriptedModel.midTurn = (exec) => {
      // first chunk already streamed (thinking flipped false) — the nudge fired
      // here must STILL be held by the in-flight turn, not posted
      exec.complete({ query: target.title })
      midTurnCount = chat().filter((m) => m.role === 'nudge' && m.nudgeType === 'next-up').length
    }
    await say('finish the deck')
    expect(midTurnCount).toBe(0) // held during the turn, even after the first token
    expect(lastNudge('next-up')).toBeDefined() // … then flushed once it ended
  })

  it('a pre-tool reasoning snapshot lands on the reply message, ahead of the mutation (#166)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const target = deckToday()
    // the model thinks first, then completes the deck between the reply parts
    scriptedModel.reasoning = 'the deck is the one open block today — completing it.'
    scriptedModel.chunks = ['On it — ', 'marked done.']
    let plannedBeforeAction: string | undefined
    scriptedModel.midTurn = (exec) => {
      // the reasoning is already pinned to the streamed reply before the tool runs
      const streaming = chat().find((m) => m.role === 'mew' && m.body.includes('On it'))
      plannedBeforeAction = streaming?.reasoning
      exec.complete({ query: target.title })
    }
    await say('finish the deck')

    /* the tool call closes the streamed row (#282: text → card → text), so the
       plan stays pinned to the row it streamed into — the one on the record
       BEFORE the mutation — and is never re-pinned to the post-tool row */
    const reply = chat().find((m) => m.role === 'mew' && m.body.includes('On it'))!
    expect(reply.reasoning).toBe('the deck is the one open block today — completing it.')
    const tail = chat().find((m) => m.role === 'mew' && m.body.includes('marked done'))!
    expect(tail.reasoning).toBeUndefined()
    // it was on the record BEFORE the executor mutated the week
    expect(plannedBeforeAction).toBe('the deck is the one open block today — completing it.')
  })

  it('no reasoning chunk ⇒ no reasoning field (the keyless/opt-out default)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    scriptedModel.chunks = ['done — thursday is held.']
    await say('block thursday morning')
    const reply = chat().find((m) => m.role === 'mew' && m.body.includes('thursday is held'))!
    expect(reply.reasoning).toBeUndefined()
    expect(reply.sources).toBeUndefined()
  })

  it("a reply's sources land on its message, the row after a tool card included (PLANNER 4)", async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const target = deckToday()
    scriptedModel.chunks = ['On it — ', 'marked done.']
    scriptedModel.midTurn = (exec) => {
      exec.complete({ query: target.title })
    }
    scriptedModel.sources = [{ url: 'https://example.org/focus', title: 'A focus study' }]
    await say('finish the deck')
    // the sources arrive at the end of the turn, so they pin to the reply's last row
    const tail = chat().find((m) => m.role === 'mew' && m.body.includes('marked done'))!
    expect(tail.sources).toEqual([{ url: 'https://example.org/focus', title: 'A focus study' }])
    const head = chat().find((m) => m.role === 'mew' && m.body.includes('On it'))!
    expect(head.sources).toBeUndefined()
  })

  it('keyless: a research question answers from the evidence table, its paper as the source (PLANNER 4)', async () => {
    await fresh(TUE(9, 40))
    await say('is a 90-minute focus block better?')
    const reply = lastMsg()
    expect(reply.role).toBe('mew')
    expect(reply.body).toContain('Keep focus in one unbroken stretch')
    expect(reply.body).toContain('How strong: two lab experiments agree (Leroy, 2009).')
    expect(reply.sources).toEqual([
      { url: 'https://doi.org/10.1016/j.obhdp.2009.04.002', title: 'Leroy, 2009' },
    ])
  })

  it('a turn that errors after acting still flushes its parked nudges', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const target = deckToday()
    scriptedModel.chunks = ['Working on it… ']
    scriptedModel.throwAfter = true // hiccup after the tool call
    scriptedModel.midTurn = (exec) => {
      exec.complete({ query: target.title })
    }
    await say('finish the deck')
    expect(useMew.getState().thinking).toBe(false)
    // the connection hiccuped, but nothing fired mid-turn is lost
    expect(lastNudge('next-up')).toBeDefined()
  })

  it('an idle tick nudge (no turn in flight) still posts immediately', async () => {
    // tick nudges post straight to chat: the boot tick's morning brief (#285),
    // then the seeded Tuesday-morning right-size on the next minute
    await fresh(TUE(9, 40))
    expect(lastNudge('morning-brief')).toBeDefined()
    await at(TUE(9, 41))
    expect(lastNudge('right-size')).toBeDefined()
    expect(useMew.getState().queuedNudges).toHaveLength(0)
  })
})

/* #118 — the live working status: each tool sets a short, positive label while
   MEW is mid-turn; speak's finally clears it so the composer is never left
   showing a stale "doing…". */

describe('the working-status label tracks the turn', () => {
  const deckToday = () =>
    useMew.getState().blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === dayKey(TUE(0)))!
  const working = () => useMew.getState().workingStatus

  it('is null at rest, set while a tool runs, and cleared once the turn ends', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' }) // route through the scripted adapter
    expect(working()).toBe(null) // nothing in flight

    const target = deckToday()
    let midTurnLabel: string | null = '<unset>'
    scriptedModel.chunks = ['On it — ', 'marked done.']
    scriptedModel.midTurn = (exec) => {
      exec.complete({ query: target.title }) // the executor sets the live label
      midTurnLabel = working()
    }
    await say('finish the deck')

    expect(midTurnLabel).toBe('marking it done…') // shown while the tool ran
    expect(working()).toBe(null) // cleared in speak's finally
  })

  it('shows the latest tool in a multi-step turn (last label wins)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const target = deckToday()
    const labels: (string | null)[] = []
    scriptedModel.chunks = ['Working… ', 'all set.']
    scriptedModel.midTurn = (exec) => {
      exec.capture('a stray thought')
      labels.push(working())
      exec.complete({ query: target.title })
      labels.push(working())
    }
    await say('jot a thought then finish the deck')

    expect(labels).toEqual(['jotting it down…', 'marking it done…'])
    expect(working()).toBe(null)
  })

  it('stays null through a chat-only turn (no tool fired)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    let midTurnLabel: string | null = '<unset>'
    scriptedModel.chunks = ['Hey — ', 'what should the week hold?']
    scriptedModel.midTurn = () => {
      midTurnLabel = working() // no executor ran, so no label was set
    }
    await say('hi')

    expect(midTurnLabel).toBe(null)
    expect(working()).toBe(null)
  })
})

/* #117 — cancellable turns: a stop control aborts the in-flight turn. The abort
   reaches the adapter's stream; the turn ends within a beat, the partial reply
   stays, committed actions stay, and nothing replays through the rules floor. */

describe('a turn can be stopped mid-stream', () => {
  const deckToday = () =>
    useMew.getState().blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === dayKey(TUE(0)))!

  it('stops cleanly: keeps the partial, clears turn state, fires no fallback', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    /* the model streams the first part, then the user presses stop before the
       rest — the partial that already landed must stay */
    scriptedModel.chunks = ['Working on it — ', 'here is the rest.']
    scriptedModel.midTurn = () => useMew.getState().stopSpeaking()
    await say('plan my afternoon')

    const partial = chat().find((m) => m.role === 'mew' && m.body.includes('Working on it'))
    expect(partial).toBeDefined() // the streamed partial is kept
    expect(partial!.body).not.toContain('here is the rest') // … only what arrived before stop
    // a kind, positive stop note — not a failure, not a "say continue"
    expect(lastMsg().body).toMatch(/stopped — what's above stands/i)
    // never the rules-fallback apology (#116): an abort is not a model failure
    expect(chat().some((m) => /handled it myself|connection hiccuped/i.test(m.body))).toBe(false)
    // turn state is fully cleared
    expect(useMew.getState().thinking).toBe(false)
    expect(useMew.getState().workingStatus).toBe(null)
  })

  it('keeps actions committed before the stop — no rollback', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const target = deckToday()
    /* the tool fires (the week mutates), then the user stops mid-turn */
    scriptedModel.chunks = ['On it — ', 'and more.']
    scriptedModel.midTurn = (exec) => {
      exec.complete({ query: target.title })
      useMew.getState().stopSpeaking()
    }
    await say('finish the deck and tidy the rest')

    // the completion that already committed stays done (honest: tools are the
    // only way the week changes, and a stop never rolls one back)
    const after = useMew.getState().blocks.find((b) => b.id === target.id)!
    expect(after.status).toBe('done')
    // the stop note posted; a parked reflection nudge (#115) may flush after it,
    // so assert presence, not that it's the very last line
    expect(chat().some((m) => /stopped — what's above stands/i.test(m.body))).toBe(true)
    expect(chat().some((m) => /handled it myself|connection hiccuped/i.test(m.body))).toBe(false)
  })

  it('threads the abort signal into the adapter', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    let sawSignal = false
    let abortedInTurn = false
    scriptedModel.chunks = ['Thinking… ', 'done.']
    scriptedModel.midTurn = (_exec, signal) => {
      sawSignal = signal instanceof AbortSignal
      useMew.getState().stopSpeaking()
      abortedInTurn = signal?.aborted ?? false
    }
    await say('what should I do next')

    expect(sawSignal).toBe(true) // the store passes a real signal through
    expect(abortedInTurn).toBe(true) // stopSpeaking() aborts the live turn's signal
  })

  it('a fresh turn after a stop is not aborted by the prior stop', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    // turn 1: stopped mid-stream
    scriptedModel.chunks = ['First — ', 'tail.']
    scriptedModel.midTurn = () => useMew.getState().stopSpeaking()
    await say('start something')
    expect(lastMsg().body).toMatch(/stopped — what's above stands/i)

    // turn 2: runs to completion — the cleared handle must not abort it
    scriptedModel.chunks = ['Second turn — ', 'all done.']
    scriptedModel.midTurn = null
    await say('now finish it')
    expect(lastMsg().body).toContain('all done')
    expect(useMew.getState().thinking).toBe(false)
  })
})

/* #280 — type while MEW works: the composer never locks. send() decides by
   turn phase (idle speaks; mid-turn queues), a second Enter merges into ONE
   combined turn, and every settle path — success, hiccup, stop — drains the
   slot exactly once via speak's finally. Stop with a queued message IS
   stop-and-send: same stopSpeaking(), the settle drain does the send. */

describe('a message typed while MEW works queues, then sends exactly once', () => {
  const userBodies = () =>
    chat()
      .filter((m) => m.role === 'user')
      .map((m) => m.body)
  const queued = () => useMew.getState().queuedSpeak
  const draft = () => useMew.getState().promptDraft

  it('send while idle speaks immediately: no queue, draft consumed', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    scriptedModel.chunks = ['hey — the morning looks clear.']
    useMew.getState().setPromptDraft('hello mew')
    useMew.getState().send('hello mew')
    await settle()
    expect(userBodies().filter((b) => b === 'hello mew')).toHaveLength(1)
    expect(queued()).toBe(null)
    expect(draft()).toBe('') // send() consumed the draft
    expect(lastMsg().body).toContain('the morning looks clear')
  })

  it('send mid-turn queues, then sends as its own next turn — exactly once', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    scriptedModel.chunks = ['on the first thing — ', 'done.']
    let queuedDuring: string | null = null
    scriptedModel.midTurn = () => {
      scriptedModel.midTurn = null // one-shot: the drained turn runs clean
      useMew.getState().send('a thought that arrived mid-turn')
      queuedDuring = queued()
      scriptedModel.chunks = ['and the queued thought — handled.']
    }
    await say('first ask')
    expect(queuedDuring).toBe('a thought that arrived mid-turn')
    await settle() // the drain rides a microtask, then runs a whole turn
    expect(userBodies().filter((b) => b === 'a thought that arrived mid-turn')).toHaveLength(1)
    expect(queued()).toBe(null)
    expect(lastMsg().body).toContain('queued thought — handled')
  })

  it('two Enters mid-turn merge into one combined queued turn', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    scriptedModel.chunks = ['working — ', 'done.']
    scriptedModel.midTurn = () => {
      scriptedModel.midTurn = null
      useMew.getState().send('first thought')
      useMew.getState().send('second thought')
    }
    await say('start')
    await settle()
    const merged = 'first thought\nsecond thought'
    expect(userBodies().filter((b) => b === merged)).toHaveLength(1) // ONE combined turn
    expect(userBodies()).not.toContain('first thought') // never sent alone
    expect(userBodies()).not.toContain('second thought')
    expect(queued()).toBe(null)
  })

  it('a model hiccup still drains the queue — exactly once', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    scriptedModel.chunks = ['partial — ']
    scriptedModel.throwAfter = true // the connection dies after the queue lands
    scriptedModel.midTurn = () => {
      scriptedModel.midTurn = null
      useMew.getState().send('queued past the hiccup')
    }
    await say('start')
    await settle()
    expect(userBodies().filter((b) => b === 'queued past the hiccup')).toHaveLength(1)
    expect(queued()).toBe(null)
    // the failure stayed honest (#116) — and still drained
    expect(chat().some((m) => /connection hiccuped/i.test(m.body))).toBe(true)
  })

  it('stop with a queued message IS stop-and-send: partial stays, stop note first', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    scriptedModel.chunks = ['partial answer — ', 'never arrives.']
    scriptedModel.midTurn = () => {
      scriptedModel.midTurn = null
      useMew.getState().send('the parked follow-up')
      useMew.getState().stopSpeaking() // plain stop — no second code path
      scriptedModel.chunks = ['fresh answer to the parked follow-up.']
    }
    await say('start something')
    await settle()
    // the partial that streamed before the stop is kept, unfinished tail and all
    const partial = chat().find((m) => m.role === 'mew' && m.body.includes('partial answer'))
    expect(partial).toBeDefined()
    expect(partial!.body).not.toContain('never arrives')
    // the stop contract, word-for-word, BEFORE the queued send fires
    const stopIdx = chat().findIndex((m) => m.body === `(stopped — what's above stands.)`)
    const queuedIdx = chat().findIndex(
      (m) => m.role === 'user' && m.body === 'the parked follow-up'
    )
    expect(stopIdx).toBeGreaterThan(-1)
    expect(queuedIdx).toBeGreaterThan(stopIdx)
    // exactly once, and the drained turn ran to completion un-aborted
    expect(userBodies().filter((b) => b === 'the parked follow-up')).toHaveLength(1)
    expect(lastMsg().body).toContain('fresh answer')
    expect(queued()).toBe(null)
  })

  it('cancel returns the queued text to the draft intact — nothing sends', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    scriptedModel.chunks = ['working — ', 'done.']
    scriptedModel.midTurn = () => {
      scriptedModel.midTurn = null
      useMew.getState().send('a reconsidered thought')
      useMew.getState().cancelQueuedSpeak()
    }
    await say('start')
    await settle()
    expect(draft()).toBe('a reconsidered thought') // back in the composer, whole
    expect(queued()).toBe(null)
    expect(userBodies()).not.toContain('a reconsidered thought') // the drain had nothing to send
  })

  it('cancel keeps newer typing too: queued text lands above the draft-in-progress', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    scriptedModel.chunks = ['working — ', 'done.']
    scriptedModel.midTurn = () => {
      scriptedModel.midTurn = null
      useMew.getState().send('queued first')
      useMew.getState().setPromptDraft('typed after')
      useMew.getState().cancelQueuedSpeak()
    }
    await say('start')
    await settle()
    expect(draft()).toBe('queued first\ntyped after') // both thoughts kept, send order
    expect(queued()).toBe(null)
  })

  it('a chip pick mid-turn no-ops — same phase gate as send, no concurrent turn (#254)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    scriptedModel.chunks = ['pick one — ', 'your call.']
    let thinkingAtPick: boolean | null = null
    scriptedModel.midTurn = (exec) => {
      scriptedModel.midTurn = null
      /* the chips land mid-turn (fresh, unsuperseded — only the phase gate
         can park them), and the pick fires while the SAME turn still runs:
         `thinking` is already false (a token streamed) but turnInFlight holds */
      exec.offerChoices({
        prompt: 'where should the deck live?',
        options: [{ label: '15:00', reply: 'place the deck at 15:00' }],
      })
      const offer = chat().find((m) => m.choices?.length === 1)!
      thinkingAtPick = useMew.getState().thinking
      void useMew.getState().pickChoice(offer.id, offer.choices![0].id)
    }
    await say('find a slot for the deck')
    expect(thinkingAtPick).toBe(false) // a thinking-only gate would have let the pick through
    await settle()
    // the mid-turn pick never became a user turn and never marked the chip
    expect(userBodies()).not.toContain('place the deck at 15:00')
    const offer = chat().find((m) => m.choices?.length === 1)!
    expect(offer.choices![0].picked).toBeUndefined()
    // …and once the turn settles, the same pick acts normally
    await useMew.getState().pickChoice(offer.id, offer.choices![0].id)
    expect(userBodies()).toContain('place the deck at 15:00')
  })
})

/* ── power-user surface: quick-capture (#171) + global search (#170) ──────
   The palette is UI; its store contract is what we pin here. Quick-capture is
   the one capture path that fires NO when-where nudge and writes NO chat turn —
   the whole point of "jot it and move on" — so these scenarios guard exactly
   that, plus the auto-place fallback and the read-only search. */
describe('quick-capture (#171) — no chat turn, no when-where nudge', () => {
  it('open mode: creates an open capture, no chat entry, no when-where nudge', async () => {
    await fresh(TUE(9, 40))
    const chatBefore = chat().length
    const res = useMew.getState().quickCapture('Call bank', false)
    expect(res).toEqual({ kind: 'open', message: 'Captured: Call bank' })
    const caps = useMew.getState().captures
    expect(caps.some((c) => c.title === 'Call bank' && c.status === 'open')).toBe(true)
    // the chat thread is untouched — a quick-capture lives in parallel data
    expect(chat().length).toBe(chatBefore)
    expect(nudges('when-where')).toHaveLength(0)
  })

  it('auto-place mode: lands a 30-min block in the first free slot today, no chat turn', async () => {
    await fresh(TUE(12, 0)) // standup just ended 12:00; lunch is 13:00 → a clear gap
    const chatBefore = chat().length
    const res = useMew.getState().quickCapture('Call bank', true)
    expect(res.kind).toBe('placed')
    expect(res.message).toMatch(/^Placed: Call bank \d\d?:\d\d/)
    const blocks = useMew.getState().blocks
    const placed = blocks.find((b) => b.title === 'Call bank' && b.dayKey === dayKey(TUE(12, 0)))!
    expect(placed).toBeDefined()
    expect(placed.endMin - placed.startMin).toBe(30)
    expect(placed.startMin).toBeGreaterThanOrEqual(12 * 60 + 15) // after now+15 floor
    // the capture is recorded as placed and linked to the block
    const cap = useMew.getState().captures.find((c) => c.title === 'Call bank')!
    expect(cap.status).toBe('placed')
    expect(cap.placedBlockId).toBe(placed.id)
    // still no chat turn
    expect(chat().length).toBe(chatBefore)
    expect(nudges('when-where')).toHaveLength(0)
  })

  it('auto-place with no free slot today → falls back to an open capture, honest copy', async () => {
    await fresh(TUE(9, 40))
    /* fill the rest of today so no 30-min slot remains after now+15 */
    const today = dayKey(TUE(9, 40))
    const wall: import('../../domain/types').Block[] = [
      {
        id: uid(),
        title: 'Wall',
        tag: 'work',
        dayKey: today,
        startMin: 9 * 60,
        endMin: 23 * 60,
        protected: true,
        status: 'open',
        calendarRefs: [],
        estimateSource: 'user',
      },
    ]
    useMew.setState((s) => ({ blocks: [...s.blocks.filter((b) => b.dayKey !== today), ...wall] }))
    const res = useMew.getState().quickCapture('Call bank', true)
    expect(res.kind).toBe('open')
    expect(res.message).toMatch(/no free slot today/i)
    expect(
      useMew.getState().captures.some((c) => c.title === 'Call bank' && c.status === 'open')
    ).toBe(true)
  })

  it('respects the quickCaptureMode setting when autoPlace is omitted', async () => {
    await fresh(TUE(12, 0))
    useMew.getState().updateSettings({ quickCaptureMode: 'auto-place' })
    const res = useMew.getState().quickCapture('Email Dana')
    expect(res.kind).toBe('placed')
  })

  it('rapid captures all land, each with its own result (acceptance: 3× in a row)', async () => {
    await fresh(TUE(9, 40))
    const a = useMew.getState().quickCapture('First', false)
    const b = useMew.getState().quickCapture('Second', false)
    const c = useMew.getState().quickCapture('Third', false)
    expect([a.kind, b.kind, c.kind]).toEqual(['open', 'open', 'open'])
    const titles = useMew.getState().captures.map((x) => x.title)
    expect(titles).toEqual(expect.arrayContaining(['First', 'Second', 'Third']))
  })

  it('empty / whitespace input is a gentle no-op (button stays disabled in UI)', async () => {
    await fresh(TUE(9, 40))
    const capsBefore = useMew.getState().captures.length
    const res = useMew.getState().quickCapture('   ', false)
    expect(res.kind).toBe('empty')
    expect(useMew.getState().captures.length).toBe(capsBefore)
  })

  it('clamps a very long title to the 120-char Block.title constraint', async () => {
    await fresh(TUE(9, 40))
    const long = 'x'.repeat(200)
    useMew.getState().quickCapture(long, false)
    const cap = useMew.getState().captures.find((c) => c.title.startsWith('x'))!
    expect(cap.title.length).toBe(120)
  })
})

describe('global search (#170) — read-only, store-level', () => {
  it('searchAll finds a seeded block by partial title and never mutates the week', async () => {
    await fresh(TUE(9, 40))
    const blocksBefore = useMew.getState().blocks
    const r = useMew.getState().searchAll('deck')
    expect(r.block.length).toBeGreaterThan(0)
    expect(r.block.some((h) => /deck/i.test(h.title))).toBe(true)
    // read-only: the block array is the very same reference afterwards
    expect(useMew.getState().blocks).toBe(blocksBefore)
  })

  it('a quick-captured open item is findable in search (the "did I jot X?" answer)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().quickCapture('Renew passport', false)
    const r = useMew.getState().searchAll('passport')
    expect(r.capture.some((h) => h.title === 'Renew passport' && h.detail === 'unplaced')).toBe(
      true
    )
  })

  it('an empty query returns no hits (the palette shows commands instead)', async () => {
    await fresh(TUE(9, 40))
    const r = useMew.getState().searchAll('')
    expect(r.block.length + r.capture.length + r.chat.length).toBe(0)
  })
})

describe('command palette open/close (#169) — store flag', () => {
  it('opens and closes; closing a closed palette is a no-op', async () => {
    await fresh(TUE(9, 40))
    expect(useMew.getState().commandPaletteOpen).toBe(false)
    useMew.getState().openCommandPalette()
    expect(useMew.getState().commandPaletteOpen).toBe(true)
    useMew.getState().closeCommandPalette()
    expect(useMew.getState().commandPaletteOpen).toBe(false)
    useMew.getState().closeCommandPalette() // idempotent
    expect(useMew.getState().commandPaletteOpen).toBe(false)
  })

  it('revealBlock routes to the week view and focuses the block’s day', async () => {
    await fresh(TUE(9, 40))
    const target = useMew.getState().blocks.find((b) => /Q3 deck/.test(b.title))!
    useMew.getState().revealBlock(target.id)
    const s = useMew.getState()
    expect(s.page).toBe('week')
    expect(s.view).toBe('week')
    expect(s.focusedDayKey).toBe(target.dayKey)
  })

  it('revealChatMessage routes to the week page and sets the scroll target', async () => {
    await fresh(TUE(9, 40))
    const msg = chat()[0]
    useMew.getState().revealChatMessage(msg.id)
    expect(useMew.getState().scrollToMsgId).toBe(msg.id)
    expect(useMew.getState().page).toBe('week')
  })
})

/* RFC 5545 RRULE for user-created recurring blocks (#159) — driven through the
   real store: a plan_blocks call carrying a recurrence expands into one linked
   block per occurrence; a single delete drops one, an explicit-all drops the
   whole series; a save/load cycle preserves the rule on every block. Titles
   ("Pilates", "Journal") are deliberately absent from the seed so the counts
   are exactly the expansion, and the executor's own result string is captured
   from the tool call — the streamed reply chunks aren't the tool_result. */
describe('recurring blocks (#159)', () => {
  // Pilates every Mon & Wed at 7:00–8:00 for 12 weeks → 24 blocks (2 × 12)
  const weeklyRule = {
    freq: 'WEEKLY' as const,
    interval: 1,
    byday: ['MO' as const, 'WE' as const],
    count: 24,
  }
  let toolResult = ''

  async function placePilates() {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' }) // route through the scripted adapter
    toolResult = ''
    scriptedModel.chunks = ['On it — ', 'placed.']
    scriptedModel.midTurn = (exec) => {
      toolResult = exec.plan({
        places: [
          {
            title: 'Pilates',
            tag: 'health',
            dayOffset: 0,
            startMin: 7 * 60,
            durationMin: 60,
            rrule: weeklyRule,
          },
        ],
        frees: [],
      })
    }
    await say('pilates every monday and wednesday at 7 for 12 weeks')
  }

  it('expands a 12-week Mon/Wed rule into 24 linked blocks at the right times', async () => {
    await placePilates()
    const blocks = useMew.getState().blocks.filter((b) => b.title === 'Pilates')
    expect(blocks).toHaveLength(24)
    // every block carries the same (truthy) series id and the rule itself
    const ids = new Set(blocks.map((b) => b.recurringBlockId))
    expect(ids.size).toBe(1)
    expect([...ids][0]).toBeTruthy()
    expect(
      blocks.every((b) => b.rrule?.freq === 'WEEKLY' && b.startMin === 420 && b.endMin === 480)
    ).toBe(true)
    // only Mondays and Wednesdays, 12 of each
    const dows = blocks.map((b) => new Date(b.dayKey + 'T00:00:00').getDay())
    expect(dows.filter((d) => d === 1)).toHaveLength(12) // Monday
    expect(dows.filter((d) => d === 3)).toHaveLength(12) // Wednesday
    expect(toolResult).toMatch(/repeats Mon & Wed/i)
    expect(toolResult).toMatch(/24 blocks/)
  })

  it('deleting one occurrence leaves the rule and the rest of the series intact', async () => {
    await placePilates()
    const series = useMew.getState().blocks.filter((b) => b.title === 'Pilates')
    const seriesId = series[0].recurringBlockId
    // a single occurrence comes off (what a per-block delete does) — the series
    // link stays on every other block, so "delete this one" never severs the rest.
    const victim = [...series].sort((a, b) => a.dayKey.localeCompare(b.dayKey))[3]
    useMew.setState({ blocks: useMew.getState().blocks.filter((b) => b.id !== victim.id) })

    const after = useMew.getState().blocks.filter((b) => b.title === 'Pilates')
    expect(after).toHaveLength(23)
    expect(after.every((b) => b.recurringBlockId === seriesId && b.rrule?.freq === 'WEEKLY')).toBe(
      true
    )
    expect(after.some((b) => b.dayKey === victim.dayKey)).toBe(false) // that one day is gone
  })

  it('deleting all sessions through the remove tool clears the whole series and its link', async () => {
    await placePilates()
    let removeResult = ''
    scriptedModel.chunks = ['Okay — ', 'cleared them all.']
    scriptedModel.midTurn = (exec) => {
      removeResult = exec.remove({ query: 'pilates', all: true })
    }
    await say('cancel all my pilates sessions')
    expect(useMew.getState().blocks.some((b) => b.title === 'Pilates')).toBe(false)
    expect(useMew.getState().blocks.some((b) => b.recurringBlockId)).toBe(false) // link drops with the series
    expect(removeResult).toMatch(/Pilates, the whole series: 24 blocks through/) // task 132: what, how many, through when
  })

  it('preserves the rule on every block across a save/load cycle', async () => {
    await placePilates()
    const before = useMew.getState().blocks.filter((b) => b.title === 'Pilates').length
    expect(before).toBe(24)
    // reload the store straight from the faked storage (what dexie persisted)
    await useMew.getState().hydrate()
    const after = useMew.getState().blocks.filter((b) => b.title === 'Pilates')
    expect(after).toHaveLength(before)
    expect(
      after.every(
        (b) =>
          b.rrule?.freq === 'WEEKLY' && b.rrule?.byday?.join() === 'MO,WE' && b.recurringBlockId
      )
    ).toBe(true)
  })

  it('caps an open-ended daily rule at the 52-week window, never flooding the week', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    scriptedModel.chunks = ['On it.']
    scriptedModel.midTurn = (exec) =>
      exec.plan({
        places: [
          {
            title: 'Journal',
            tag: 'private',
            dayOffset: 0,
            startMin: 6 * 60,
            durationMin: 15,
            rrule: { freq: 'DAILY', interval: 1 },
          },
        ],
        frees: [],
      })
    await say('journal every day')
    // open-ended daily → today + 52 weeks (≈365 days), bounded well under 800
    const journals = useMew.getState().blocks.filter((b) => b.title === 'Journal')
    expect(journals.length).toBeGreaterThan(360)
    expect(journals.length).toBeLessThanOrEqual(800)
    expect(journals.every((b) => b.recurringBlockId === journals[0].recurringBlockId)).toBe(true)
  })
})

/* #162 — undo an AI action: undo_last_action reverses the turn's most recent
   mutating tool. The store snapshots the week before each mutating tool and
   restores it; chat (the reply about the undone action) stays as context. */

describe('undo an AI action (#162)', () => {
  const deckToday = () =>
    useMew.getState().blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === dayKey(TUE(0)))!
  const blocksById = (id: string) => useMew.getState().blocks.find((b) => b.id === id)

  it('reverses everything the last plan call placed (the whole tool effect)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const before = useMew.getState().blocks.length
    /* the model places blocks (a long run may also earn an auto-breather), then
       the user says "undo that" — the same turn reverses exactly that plan call,
       breather and all, so the week is byte-for-byte where it started */
    let placedReply = ''
    let undoReply = ''
    let placedCount = 0
    scriptedModel.chunks = ['On it — ', 'and undone.']
    scriptedModel.midTurn = (exec) => {
      placedReply = exec.plan({
        places: [
          { title: 'audit prep', tag: 'work', dayOffset: 1, startMin: 9 * 60, durationMin: 30 },
          { title: 'budget pass', tag: 'work', dayOffset: 1, startMin: 11 * 60, durationMin: 60 },
          { title: 'vendor sync', tag: 'work', dayOffset: 1, startMin: 13 * 60, durationMin: 30 },
        ],
        frees: [],
      })
      placedCount = useMew.getState().blocks.length - before
      undoReply = exec.undoLast()
    }
    await say('block three things tomorrow — actually, undo that')

    expect(placedReply).toMatch(/^Done — /)
    expect(placedCount).toBeGreaterThanOrEqual(3) // the three asked, plus any auto-breather
    expect(undoReply).toMatch(/^Undone — /)
    expect(undoReply).toMatch(/blocks I'd just placed/) // names the reversal, MEW's voice
    // every placed block (and any auto-breather) is gone — the week is exactly as it was
    expect(useMew.getState().blocks.length).toBe(before)
    expect(
      useMew.getState().blocks.some((b) => /audit prep|budget pass|vendor sync/.test(b.title))
    ).toBe(false)
  })

  it('a model that says "undo that" removes the most recent placed blocks (acceptance)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const tomorrow = addDaysKey(dayKey(TUE(0)), 1)
    scriptedModel.chunks = ['placed it — ', 'and rolled it back.']
    scriptedModel.midTurn = (exec) => {
      exec.plan({
        places: [
          { title: 'dentist', tag: 'health', dayOffset: 1, startMin: 15 * 60, durationMin: 60 },
        ],
        frees: [],
      })
      exec.undoLast()
    }
    await say('book the dentist tomorrow at 3 — no wait, undo')
    expect(
      useMew.getState().blocks.some((b) => b.dayKey === tomorrow && /dentist/.test(b.title))
    ).toBe(false)
  })

  it('reverses a move — the block returns to its original day and time', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const deck = deckToday()
    const { id, dayKey: origDay, startMin: origStart } = deck
    scriptedModel.chunks = ['moving it… ', 'put back.']
    scriptedModel.midTurn = (exec) => {
      exec.move({ query: deck.title, toDayOffset: 3, toStartMin: 14 * 60 }) // push to +3 days at 14:00
      undoSawMoved(id, origDay, origStart) // proves the move landed before undo
      exec.undoLast()
    }
    await say('push the deck to friday afternoon — actually never mind')

    const after = blocksById(id)!
    expect(after.dayKey).toBe(origDay)
    expect(after.startMin).toBe(origStart)
  })

  it('reverses a completion: the block reopens and the mew event is cleared', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const deck = deckToday()
    const memBefore = useMew.getState().memory.filter((e) => e.kind === 'completed').length
    scriptedModel.chunks = ['nice — ', 'oh, reverted.']
    scriptedModel.midTurn = (exec) => {
      exec.complete({ query: deck.title })
      exec.undoLast()
    }
    await say("finished the deck — wait that wasn't done, undo")

    expect(blocksById(deck.id)!.status).toBe('open') // reopened
    // the completion memory event logged by complete_task is gone again
    expect(useMew.getState().memory.filter((e) => e.kind === 'completed').length).toBe(memBefore)
    // and it's gone from storage too, not just live state
    expect(
      [...fakeDb.memory.values()].filter((e) => (e as { kind: string }).kind === 'completed').length
    ).toBe(memBefore)
  })

  it('reverses only the LAST tool in a multi-step turn (plan stays, move reverts)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const tomorrow = addDaysKey(dayKey(TUE(0)), 1)
    let movedDay = ''
    scriptedModel.chunks = ['working… ', 'last bit undone.']
    scriptedModel.midTurn = (exec) => {
      exec.plan({
        places: [
          { title: 'briefing', tag: 'work', dayOffset: 1, startMin: 10 * 60, durationMin: 60 },
        ],
        frees: [],
      })
      const placed = useMew.getState().blocks.find((b) => /briefing/.test(b.title))!
      exec.move({ query: placed.title, toDayOffset: 2, toStartMin: 16 * 60 }) // move it again — this is the LAST mutation
      movedDay = useMew.getState().blocks.find((b) => /briefing/.test(b.title))!.dayKey
      exec.undoLast() // reverses only the move, not the plan
    }
    await say('add a briefing tomorrow, then push it to thursday — undo the push')

    const briefing = useMew.getState().blocks.find((b) => /briefing/.test(b.title))
    expect(briefing).toBeDefined() // the plan SURVIVES — only the last action reverses
    expect(movedDay).toBe(addDaysKey(dayKey(TUE(0)), 2)) // it really had moved to thursday
    expect(briefing!.dayKey).toBe(tomorrow) // …and undo put it back to tomorrow
  })

  it('reverses a capture the same turn jotted', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const before = useMew.getState().captures.length
    scriptedModel.chunks = ['jotted — ', 'taken back.']
    scriptedModel.midTurn = (exec) => {
      exec.capture('call the bank')
      exec.undoLast()
    }
    await say('I should call the bank — actually undo that')
    expect(useMew.getState().captures.length).toBe(before)
    expect(useMew.getState().captures.some((c) => /call the bank/.test(c.title))).toBe(false)
    expect(
      [...fakeDb.captures.values()].some((c) =>
        /call the bank/.test((c as { title: string }).title)
      )
    ).toBe(false)
  })

  it('is read-only when nothing has changed this turn — "nothing to undo"', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const before = useMew.getState().blocks.length
    let reply = ''
    scriptedModel.chunks = ['hmm — ', 'ok.']
    scriptedModel.midTurn = (exec) => {
      reply = exec.undoLast() // no mutation happened first
    }
    await say('undo that')
    /* the line says what stands, and what the owner can do next */
    expect(reply).toMatch(/everything on the week stays as it stands/i)
    expect(reply).toMatch(/name what to put back/i)
    expect(useMew.getState().blocks.length).toBe(before) // untouched
  })

  it('does not touch chat — the reply about the undone action stays as context', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const userTurns = () => chat().filter((m) => m.role === 'user').length
    scriptedModel.chunks = ['placed — ', 'and undone, all good.']
    scriptedModel.midTurn = (exec) => {
      exec.plan({
        places: [
          { title: 'errand', tag: 'work', dayOffset: 1, startMin: 12 * 60, durationMin: 30 },
        ],
        frees: [],
      })
      exec.undoLast()
    }
    const before = userTurns()
    await say('block an errand tomorrow then undo it')

    // the user message + the streamed mew reply are both still in the log —
    // undo reverses the WEEK, never the conversation
    expect(userTurns()).toBe(before + 1)
    expect(chat().some((m) => m.role === 'mew' && /all good/.test(m.body))).toBe(true)
  })

  it('snapshot is per-turn: undo reaches the last action, then a fresh undo finds nothing', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    // turn 1: place then undo — the snapshot is consumed
    scriptedModel.chunks = ['done — ', 'undone.']
    scriptedModel.midTurn = (exec) => {
      exec.plan({
        places: [{ title: 'sync', tag: 'work', dayOffset: 1, startMin: 9 * 60, durationMin: 30 }],
        frees: [],
      })
      exec.undoLast()
    }
    await say('add a sync tomorrow then undo')

    // turn 2: a bare "undo that" with nothing new this turn has nothing to take back
    let secondUndo = ''
    scriptedModel.chunks = ['let me see — ', 'ok.']
    scriptedModel.midTurn = (exec) => {
      secondUndo = exec.undoLast()
    }
    await say('undo that')
    expect(secondUndo).toMatch(/everything on the week stays as it stands/i)
  })
})

/** Assert a move committed before the undo runs (keeps the move test honest). */
function undoSawMoved(id: string, origDay: string, origStart: number) {
  const moved = useMew.getState().blocks.find((b) => b.id === id)!
  if (moved.dayKey === origDay && moved.startMin === origStart) {
    throw new Error('expected the block to have moved before undo')
  }
}

describe('structured logging (#181) — a calendar sync failure is logged, not swallowed silently', () => {
  /* a recording sink installed on the app-wide logger (setLoggerSink), so we
     observe exactly what the store's `log` emits without depending on the test
     runner's console interception. */
  type LogCall = { level: string; args: unknown[] }
  const captured: LogCall[] = []
  const recorder = {
    error: (...args: unknown[]) => captured.push({ level: 'error', args }),
    warn: (...args: unknown[]) => captured.push({ level: 'warn', args }),
    info: (...args: unknown[]) => captured.push({ level: 'info', args }),
    debug: (...args: unknown[]) => captured.push({ level: 'debug', args }),
  }

  const triggerSyncFailure = async () => {
    /* a live Google calendar + a client id is all syncNow needs to run; the
       googleAccount mock throws (no network in scenarios), so the sync rejects
       and lands in the catch that now logs through the LoggerPort. */
    useMew.getState().updateSettings({
      googleClientId: 'fake-client-id',
      calendars: [{ id: 'cal-1', name: 'Work', who: 'me', provider: 'google', kind: 'live' }],
    })
    await useMew.getState().syncNow()
  }

  beforeEach(() => {
    captured.length = 0
    setLoggerSink(recorder)
  })
  afterEach(() => setLoggerSink(null))

  it("logs with label 'calendar/sync' and structured, redacted context", async () => {
    await fresh(TUE(9, 40))
    await triggerSyncFailure()

    /* the failure is surfaced to state for the honest Settings copy … */
    expect(useMew.getState().syncError).toBe('no network in scenarios')
    /* … AND logged with a calendar/sync label + structured context. */
    const sync = captured.find((c) => String(c.args[0]).endsWith('calendar/sync'))
    expect(sync, 'expected a calendar/sync error log').toBeDefined()
    const [head, ctx, err] = sync!.args
    expect(sync!.level).toBe('error')
    expect(head).toMatch(/ ERROR store\/calendar\/sync$/)
    expect(ctx).toEqual({ calendars: 1 })
    expect(err).toMatchObject({ name: 'Error', message: 'no network in scenarios' })
  })

  it('redacts a key/url/bearer that an error happens to carry (the privacy law)', async () => {
    await fresh(TUE(9, 40))
    await triggerSyncFailure()
    /* the standing mock message is secret-free; assert the path can't leak by
       checking nothing logged carries a raw key/bearer/https URL. */
    expect(captured.length).toBeGreaterThan(0)
    for (const call of captured) {
      const blob = JSON.stringify(call.args)
      expect(blob).not.toMatch(/sk-[A-Za-z0-9]/)
      expect(blob).not.toMatch(/Bearer\s+\S/)
      expect(blob).not.toMatch(/https?:\/\//)
    }
  })
})

/* ── #250 phase 2: paged boot hydration — the window, the pager, the export ── */
describe('paged boot hydration (#250 phase 2)', () => {
  const TUE_KEY = '2026-06-09'
  const drain = () => vi.advanceTimersByTimeAsync(0)
  /** an old chat row, deterministic (ts, id) so the window edge is exact */
  const oldMsg = (i: number, ts: number): ChatMessage => ({
    id: `old${String(i).padStart(4, '0')}`,
    role: i % 2 ? 'mew' : 'user',
    body: `line ${i}`,
    ts,
  })
  /** a big profile: `total` chat rows + one block so hydrate takes the loaded
      branch (an empty week would re-seed and hide the window) */
  async function freshBigProfile(start: Date, total: number) {
    fakeDb.reset()
    mirrors.length = 0
    vi.setSystemTime(start)
    /* a lived-in profile at 9:40 already had its morning brief AND its day
       proposal (PLANNER slice 6): each persisted key travels with the
       artifact its hydrate heal checks — the brief with its delivered card
       in chat (#285), the proposal with its message in today's chat — so
       the boot tick stays silent and the window arithmetic below stays exact
       (re-fire honesty is pinned in the ritual/proposal suites; here it must
       hold) */
    fakeDb.settings = {
      ...DEFAULT_SETTINGS,
      nudgeLastFired: {
        'morning-brief': { ts: start.getTime() - 70 * 60_000, key: dayKey(start) },
        'day-proposal': { ts: start.getTime() - 70 * 60_000, key: dayKey(start) },
      },
    }
    const base = start.getTime() - total * 60_000
    for (let i = 0; i < total; i++) {
      const m = oldMsg(i, base + i * 60_000)
      /* the newest row is that delivered brief card, and the one before it
         the day proposal — same ids/ts, so every window and cursor
         assertion below is untouched */
      fakeDb.chat.set(
        m.id,
        i === total - 1
          ? { ...m, role: 'nudge' as const, nudgeType: 'morning-brief' as const }
          : i === total - 2
            ? {
                ...m,
                choices: [{ id: 'day-use', label: 'use this day', reply: 'propose today again' }],
              }
            : m
      )
    }
    fakeDb.blocks.set('b-anchor', {
      id: 'b-anchor',
      title: 'Deep work',
      tag: 'work',
      dayKey: TUE_KEY,
      startMin: 9 * 60,
      endMin: 10 * 60,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
    })
    /* a lunch already on the day, as a lived-in profile has */
    fakeDb.blocks.set('b-lunch', {
      id: 'b-lunch',
      title: 'Lunch',
      tag: 'private',
      dayKey: TUE_KEY,
      startMin: 13 * 60,
      endMin: 13 * 60 + 45,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
    })
    useMew.setState(
      {
        ...pristine,
        lastTickDay: dayKey(start),
        nowMs: start.getTime(),
        lastActivityMs: start.getTime(),
      },
      true
    )
    await useMew.getState().hydrate()
  }

  it('boot hydrates only the newest 200 messages of a 260-message profile — and knows more wait in storage', async () => {
    await freshBigProfile(TUE(9, 40), 260)
    const s = useMew.getState()
    expect(s.chat.length).toBe(200)
    expect(s.chat[0].id).toBe('old0060') // the oldest 60 stayed in storage
    expect(s.chat[s.chat.length - 1].id).toBe('old0259')
    expect(s.chatHasEarlier).toBe(true)
    expect(fakeDb.chat.size).toBe(260) // hydration is a read, never a trim
  })

  it('loadEarlierChat prepends the previous page until storage is exhausted, then flips the flag', async () => {
    await freshBigProfile(TUE(9, 40), 260)
    expect(await useMew.getState().loadEarlierChat()).toBe(50)
    expect(useMew.getState().chat.length).toBe(250)
    expect(useMew.getState().chat[0].id).toBe('old0010')
    expect(useMew.getState().chatHasEarlier).toBe(true)
    /* the final, short page carries the rest and retires the sentinel */
    expect(await useMew.getState().loadEarlierChat()).toBe(10)
    expect(useMew.getState().chat.length).toBe(260)
    expect(useMew.getState().chat[0].id).toBe('old0000')
    expect(useMew.getState().chatHasEarlier).toBe(false)
    expect(await useMew.getState().loadEarlierChat()).toBe(0) // idempotent at the head
    /* the window prepends OLDER rows only — order stays (ts, id) ascending */
    const chatNow = useMew.getState().chat
    for (let i = 1; i < chatNow.length; i++)
      expect(chatNow[i].ts).toBeGreaterThanOrEqual(chatNow[i - 1].ts)
  })

  it('concurrent sentinel fires coalesce to ONE page — no doubled prepend', async () => {
    await freshBigProfile(TUE(9, 40), 260)
    const [a, b] = await Promise.all([
      useMew.getState().loadEarlierChat(),
      useMew.getState().loadEarlierChat(),
    ])
    expect(a).toBe(50)
    expect(b).toBe(50) // the same in-flight page, not a second one
    expect(useMew.getState().chat.length).toBe(250)
  })

  it('a small profile boots whole: no earlier flag, nothing to page', async () => {
    await freshBigProfile(TUE(9, 40), 40)
    expect(useMew.getState().chat.length).toBe(40)
    expect(useMew.getState().chatHasEarlier).toBe(false)
    expect(await useMew.getState().loadEarlierChat()).toBe(0)
  })

  it('the live tail is unmoved: speaking appends past the window exactly as before', async () => {
    await freshBigProfile(TUE(9, 40), 260)
    await say('block thursday morning for the deck')
    const s = useMew.getState()
    /* the turn appends user → tool receipt (#282) → reply, all past the window */
    expect(s.chat[s.chat.length - 1].body).toMatch(/^Done — /)
    expect(s.chat[s.chat.length - 2].role).toBe('tool')
    expect(s.chat[s.chat.length - 3].body).toBe('block thursday morning for the deck')
    await vi.advanceTimersByTimeAsync(60_000) // drain the chat batcher
  })

  it('export reads the TABLE: all 260 messages travel while the window holds 200', async () => {
    await freshBigProfile(TUE(9, 40), 260)
    expect(useMew.getState().chat.length).toBe(200)
    const backup = JSON.parse(await useMew.getState().exportData()) as { chat: ChatMessage[] }
    expect(backup.chat.length).toBe(260)
    expect(backup.chat.some((m) => m.id === 'old0000')).toBe(true) // beyond the window
    await drain()
  })
})

/* ── #250 phase 2: chat → facts condensation at the day-debrief moment ── */

describe('chat condensation at the debrief (#250 phase 2)', () => {
  const TUE_KEY = '2026-06-09'
  /** the condensation pass chains one await per step per day — drain a
      generous microtask budget without touching the fake-timer clock */
  const settle = async (turns = 60) => {
    for (let i = 0; i < turns; i++) await Promise.resolve()
  }
  const awake = async (d: Date) => {
    useMew.setState({ lastActivityMs: d.getTime() })
    await at(d)
  }
  /** plant a past day's chat directly in storage (the boot window doesn't
      reach it — exactly the shape of a long-lived profile) */
  const plantDay = (dayOffset: number, mkMsgs: (ts0: number) => ChatMessage[]): string[] => {
    /* 10:00 on TUE_KEY+dayOffset — JS Date normalizes the negative day */
    const ts0 = new Date(2026, 5, 9 + dayOffset, 10, 0).getTime()
    const msgs = mkMsgs(ts0)
    for (const m of msgs) fakeDb.chat.set(m.id, m)
    return msgs.map((m) => m.id)
  }
  const storyDay = (dayOffset: number) =>
    plantDay(dayOffset, (ts0) => [
      { id: `u-${dayOffset}`, role: 'user', body: 'block the deck review', ts: ts0 },
      {
        id: `m-${dayOffset}`,
        role: 'mew',
        body: 'Done — 9:00–10:00 is held for the deck review.',
        ts: ts0 + 1,
      },
      { id: `n-${dayOffset}`, role: 'nudge', body: 'time for a breather', ts: ts0 + 2 },
    ])
  /** the day must have a story for the debrief to fire: one completed block */
  const liveDayStory = async () => {
    await at(TUE(11, 30))
    const deck = useMew
      .getState()
      .blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === TUE_KEY)!
    useMew.getState().toggleComplete(deck.id)
  }
  const debriefMoment = async () => {
    await awake(TUE(18, 15)) // close-loop takes the first wind-down slot
    await awake(TUE(18, 16)) // the story lands — and the condensation pass runs
    await settle()
  }

  it('brain on: whole days older than 14 days distill into digests and prune; the boundary day stays', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset()
    const oldIds = storyDay(-15) // beyond the horizon — condenses
    const edgeIds = storyDay(-14) // the first kept day — must NOT condense
    await liveDayStory()
    await debriefMoment()

    /* the digest landed: one recallable page, story only (nudges out) */
    const digest = brainFake.ingests.find(
      (p) => p.slug === `week/${addDaysKey(TUE_KEY, -15)}-chat`
    ) as { slug: string; body?: string } | undefined
    expect(digest).toBeDefined()
    expect(digest!.body).toContain('- you: block the deck review')
    expect(digest!.body).toContain('- mew: Done — 9:00–10:00 is held for the deck review.')
    expect(digest!.body).not.toContain('breather')
    /* the raw rows pruned — the nudge included (engine chatter) */
    for (const id of oldIds) expect(fakeDb.chat.has(id)).toBe(false)
    /* boundary exactness: day −14 is inside the horizon, untouched, no digest */
    for (const id of edgeIds) expect(fakeDb.chat.has(id)).toBe(true)
    expect(brainFake.ingests.some((p) => p.slug === `week/${addDaysKey(TUE_KEY, -14)}-chat`)).toBe(
      false
    )
    await vi.advanceTimersByTimeAsync(60_000) // drain the chat batcher
  })

  it('an ingest that silently fails prunes NOTHING — un-condensed history is never destroyed', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset()
    brainFake.dropIngests = true // the port swallows failures; the page never lands
    const oldIds = storyDay(-15)
    await liveDayStory()
    await debriefMoment()
    for (const id of oldIds) expect(fakeDb.chat.has(id)).toBe(true) // still here, un-condensed
    await vi.advanceTimersByTimeAsync(60_000)
  })

  it('the failed pass retries at the next debrief and prunes once the digest provably lands', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset()
    brainFake.dropIngests = true
    const oldIds = storyDay(-15)
    await liveDayStory()
    await debriefMoment()
    expect(fakeDb.chat.has(oldIds[0])).toBe(true)

    /* next evening: the brain is healthy again — same digest, now provable */
    brainFake.dropIngests = false
    const WED = (h: number, m = 0) => new Date(2026, 5, 10, h, m)
    useMew.setState({ lastActivityMs: WED(11, 0).getTime() })
    await at(WED(11, 0))
    const wedBlock = useMew
      .getState()
      .blocks.find((b) => b.dayKey === addDaysKey(TUE_KEY, 1) && b.status === 'open' && !b.external)
    if (wedBlock) useMew.getState().toggleComplete(wedBlock.id)
    useMew.setState({ lastActivityMs: WED(18, 15).getTime() })
    await at(WED(18, 15))
    useMew.setState({ lastActivityMs: WED(18, 16).getTime() })
    await at(WED(18, 16))
    await settle()
    for (const id of oldIds) expect(fakeDb.chat.has(id)).toBe(false) // condensed this time
    await vi.advanceTimersByTimeAsync(60_000)
  })

  it('brain off: the debrief still speaks, but nothing condenses and nothing prunes — ever', async () => {
    await fresh(TUE(9, 40))
    const oldIds = storyDay(-15)
    await liveDayStory()
    await debriefMoment()
    expect(nudges('debrief')).toHaveLength(1) // the story still lands in chat
    expect(brainFake.ingests).toHaveLength(0)
    for (const id of oldIds) expect(fakeDb.chat.has(id)).toBe(true) // brainless profiles prune nothing
  })

  it('a nudge-only old day prunes without a digest — engine chatter carries no story', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset()
    const nudgeIds = plantDay(-20, (ts0) => [
      { id: 'n-only', role: 'nudge', body: 'stretch break?', ts: ts0 },
    ])
    await liveDayStory()
    await debriefMoment()
    expect(fakeDb.chat.has(nudgeIds[0])).toBe(false)
    expect(brainFake.ingests.some((p) => p.slug === `week/${addDaysKey(TUE_KEY, -20)}-chat`)).toBe(
      false
    )
    await vi.advanceTimersByTimeAsync(60_000)
  })

  it('after condensation the export carries exactly what the table still holds — the digest replaced the raw rows', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ brainEnabled: true })
    brainFake.reset()
    const oldIds = storyDay(-15)
    await liveDayStory()
    await debriefMoment()
    const backup = JSON.parse(await useMew.getState().exportData()) as { chat: ChatMessage[] }
    const exported = new Set(backup.chat.map((m) => m.id))
    for (const id of oldIds) expect(exported.has(id)).toBe(false) // pruned rows are gone for real
    expect(backup.chat.length).toBe(fakeDb.chat.size) // and nothing else went missing
    await vi.advanceTimersByTimeAsync(60_000)
  })
})

/* #153 — honest fallback copy per failure class. When a model adapter fails and
   the rules floor answers, the note must say WHERE the fix lives: Settings for
   a dead key or model id, "rejected" for a model that refused the request (a
   tool-less local model does this every turn), "busy" only for real transients
   — and a retry is claimed ONLY where one actually ran (the local adapter's
   SDK backoff; remote fails fast to the chain, #156). */
describe('honest fallback copy per failure class (#153)', () => {
  /** an AI-SDK-shaped failure: APICallError carries `statusCode` */
  const sdkErr = (statusCode: number) =>
    Object.assign(new Error(`sdk ${statusCode}`), { statusCode })

  async function remoteFail(err: unknown) {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'remote', anthropicKey: 'sk-ant-test' })
    scriptedModel.remoteError = err
    await say('hello pixie')
  }
  async function localFail(err: unknown) {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    scriptedModel.localError = err
    await say('hello pixie')
  }
  const note = () =>
    chat()
      .filter((m) => m.role === 'mew' && m.body.startsWith('('))
      .pop()!

  it('a rejected key (401) points at Settings — never "busy"', async () => {
    await remoteFail(sdkErr(401))
    expect(note().body).toMatch(/your API key was rejected — open Settings to check it/)
    // the rules floor still answered — degradation stayed graceful
    expect(chat().some((m) => /what should the week hold/i.test(m.body))).toBe(true)
  })

  it('an unknown model id (404) points at the model name in Settings', async () => {
    await remoteFail(sdkErr(404))
    expect(note().body).toMatch(/that model was out of reach — check the model name in Settings/)
  })

  it('a refused request (400) says rejected — not busy, not unreachable', async () => {
    await remoteFail(sdkErr(400))
    expect(note().body).toMatch(/the model rejected that request/)
  })

  it('a remote 429 reads busy WITHOUT claiming a retry that never ran', async () => {
    await remoteFail(sdkErr(429))
    expect(note().body).toMatch(/the model was busy/)
    expect(note().body).not.toMatch(/I retried/)
  })

  it('an unclassifiable failure stays honest: could not reach, no diagnosis invented', async () => {
    await remoteFail(new Error('mystery'))
    expect(note().body).toMatch(/the model was out of reach just now/)
  })

  it('a local 503 claims its retry truthfully — the SDK backoff really ran (#116)', async () => {
    /* the SDK's own shape once its retries are spent: AI_RetryError, with
       the last answer inside (a 503 is retryable, so it never comes bare) */
    await localFail(
      Object.assign(new Error('Failed after 3 attempts. Last error: sdk 503'), {
        name: 'AI_RetryError',
        lastError: sdkErr(503),
      })
    )
    expect(note().body).toMatch(/the local model was busy — I retried/)
  })

  it('a local failure after one request reads busy, and claims no retry (task 139)', async () => {
    /* the SDK throws its own error when no retry went out */
    await localFail(new TypeError('Failed to fetch'))
    expect(note().body).toMatch(/the model was busy/)
    expect(note().body).not.toMatch(/I retried/)
  })

  it('a tool-less local model (400 every turn) reads rejected, not busy', async () => {
    await localFail(sdkErr(400))
    expect(note().body).toMatch(/the model rejected that request/)
    expect(note().body).not.toMatch(/busy/)
  })

  it('a local unknown model tag (404) points at Settings too', async () => {
    await localFail(sdkErr(404))
    expect(note().body).toMatch(/check the model name in Settings/)
  })
})

/* ── #282 — tool-call activity cards: every executor invocation leaves one
   receipt row in the log, born at the seam where tools actually run. The
   scenarios pin the whole lifecycle: append-as-running before the work,
   immutable settle after it, mid-turn chronology (text → card → text),
   persistence + the running→interrupted hydration mapping, the keyless floor,
   and the model-thread exclusion. */
describe('tool-call activity cards (#282)', () => {
  const toolCards = () => chat().filter((m) => m.role === 'tool')
  const deckToday = () =>
    useMew.getState().blocks.find((b) => /Q3 deck/.test(b.title) && b.dayKey === dayKey(TUE(0)))!

  it('a keyless rules-floor turn leaves one settled card through the same wrappers', async () => {
    /* pre-ritual boot: the cards counted here are the TURN's own — a 9:40
       boot adds the sustenance scaffold's plan receipt (#299, pinned there) */
    await fresh(TUE(8, 0))
    await say('block thursday morning for the deck')

    const cards = toolCards()
    expect(cards).toHaveLength(1)
    expect(cards[0].tool).toMatchObject({ name: 'plan', verb: 'placing blocks', state: 'done' })
    expect(cards[0].tool!.target).toContain('Thursday')
    /* the receipt precedes the confirmation — strictly chronological */
    const c = chat()
    const replyIdx = c.findIndex((m) => m.role === 'mew' && /^Done — /.test(m.body))
    expect(c.indexOf(cards[0])).toBeGreaterThanOrEqual(0)
    expect(c.indexOf(cards[0])).toBeLessThan(replyIdx)
    /* persisted settled via the existing chat path */
    expect((fakeDb.chat.get(cards[0].id) as ChatMessage).tool!.state).toBe('done')
  })

  it('mid-turn ordering: a tool call closes the streamed row, so text → card → text lands as two mew rows', async () => {
    await fresh(TUE(8, 0)) // pre-ritual: the first role:'tool' row must be this turn's (#299)
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const target = deckToday()
    scriptedModel.chunks = ['first — ', 'second.']
    scriptedModel.midTurn = (exec) => exec.complete({ query: target.title })
    await say('finish the deck')

    const c = chat()
    const first = c.findIndex((m) => m.role === 'mew' && m.body === 'first — ')
    const card = c.findIndex((m) => m.role === 'tool')
    const second = c.findIndex((m) => m.role === 'mew' && m.body === 'second.')
    expect(first).toBeGreaterThanOrEqual(0)
    expect(second).toBeGreaterThanOrEqual(0)
    expect(first).toBeLessThan(card)
    expect(card).toBeLessThan(second)
    expect(c[first].id).not.toBe(c[second].id) // a NEW mew row after the tool
    /* the closed row persisted at close, the tail at stream end, the card settled */
    expect(fakeDb.chat.get(c[first].id)).toBeDefined()
    expect(fakeDb.chat.get(c[second].id)).toBeDefined()
    expect(c[card].tool).toMatchObject({ name: 'complete', state: 'done' })
    expect(useMew.getState().blocks.find((b) => b.id === target.id)!.status).toBe('done')
  })

  it('the card is on screen as running BEFORE the tool settles (append precedes the work)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    let midState: string | undefined
    scriptedModel.chunks = ['looking.']
    scriptedModel.midTurn = (exec) => {
      /* async tool: the receipt row exists (running) the moment the executor
         is invoked; it settles when the promise does */
      void exec.queryBrain('how much time has the deck taken this week')
      midState = toolCards().at(-1)?.tool?.state
    }
    await say('how much has the deck eaten')

    expect(midState).toBe('running')
    expect(toolCards().at(-1)!.tool).toMatchObject({
      name: 'queryBrain',
      verb: 'checking what I know',
      state: 'done',
    })
  })

  it('repeat calls in one turn leave distinct cards (one per invocation)', async () => {
    await fresh(TUE(8, 0)) // pre-ritual: card count is this turn's alone (#299)
    useMew.getState().updateSettings({ modelLocation: 'local' })
    scriptedModel.chunks = ['two reads.']
    scriptedModel.midTurn = (exec) => {
      exec.analyze(0)
      exec.analyze(1)
    }
    await say('read today and tomorrow')

    const cards = toolCards()
    expect(cards).toHaveLength(2)
    expect(cards[0].id).not.toBe(cards[1].id)
    expect(cards.map((m) => m.tool!.state)).toEqual(['done', 'done'])
    expect(cards.map((m) => m.tool!.target)).toEqual(['today', 'tomorrow'])
  })

  it('offerChoices leaves no card (its chips ARE the artifact); undo_last_action leaves one', async () => {
    await fresh(TUE(8, 0)) // pre-ritual: card names are this turn's alone (#299)
    useMew.getState().updateSettings({ modelLocation: 'local' })
    scriptedModel.chunks = ['on it.']
    scriptedModel.midTurn = (exec) => {
      exec.plan({
        places: [{ title: 'deep work', tag: 'work', dayOffset: 1, startMin: 540, durationMin: 60 }],
        frees: [],
      })
      exec.offerChoices({
        prompt: 'keep it?',
        options: [
          { label: 'yes', reply: 'keep it' },
          { label: 'no', reply: 'undo that' },
        ],
      })
      exec.undoLast()
    }
    await say('plan tomorrow morning')

    expect(toolCards().map((m) => m.tool!.name)).toEqual(['plan', 'undoLast'])
    expect(toolCards()[1].tool).toMatchObject({ verb: 'taking that back', state: 'done' })
    expect(chat().some((m) => m.choices?.length === 2)).toBe(true) // the chips message itself
  })

  it('a model option cannot give its posted chip an id or family', async () => {
    await fresh(TUE(8, 0))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    scriptedModel.chunks = ['offer.']
    scriptedModel.midTurn = (exec) => {
      void runTool(
        'offer_choices',
        {
          prompt: 'keep it?',
          options: [
            { label: 'keep both', reply: 'keep both', family: 'ack', id: 'keep' },
            { label: 'yes', reply: 'yes' },
          ],
        },
        exec
      )
    }
    await say('offer me a choice')
    const offer = askedChips().at(-1)!
    expect(offer.choices!.map((c) => ({ id: c.id, label: c.label, family: c.family }))).toEqual([
      { id: 'c1', label: 'keep both', family: undefined },
      { id: 'c2', label: 'yes', family: undefined },
    ])

    scriptedModel.midTurn = null
    scriptedModel.chunks = ['the model answered.']
    await useMew.getState().pickChoice(offer.id, 'c2')
    const replies = chat().filter(
      (m) => m.role === 'mew' && m.body === 'the model answered.'
    ).length
    await say('keep both')
    expect(chat().filter((m) => m.role === 'mew' && m.body === 'the model answered.')).toHaveLength(
      replies + 1
    )
    expect(chat().some((m) => m.role === 'user' && m.body === 'keep both')).toBe(true)
  })

  it('a tool that throws settles error with a MEW-voiced note, logs the raw error, and rethrows unchanged', async () => {
    await fresh(TUE(9, 40))
    const captured: { args: unknown[] }[] = []
    setLoggerSink({
      error: (...args: unknown[]) => captured.push({ args }),
      warn: () => {},
      info: () => {},
      debug: () => {},
    })
    try {
      const boom = new Error('ECONNRESET raw provider junk')
      let thrown: unknown = null
      try {
        runToolWithCard('plan', undefined, () => {
          throw boom
        })
      } catch (e) {
        thrown = e
      }
      expect(thrown).toBe(boom) // identity preserved — the model sees the failure exactly as before

      const card = toolCards().at(-1)!
      expect(card.tool).toMatchObject({ name: 'plan', state: 'error', note: TOOL_ERROR_NOTE })
      expect(card.tool!.note).not.toMatch(/ECONNRESET/) // never a raw error in the transcript
      /* the raw error went to the devtools log, labeled by tool */
      const logged = captured.find((c) => String(c.args[0]).endsWith('tool/plan'))
      expect(logged).toBeDefined()
      expect(logged!.args[2]).toMatchObject({ message: 'ECONNRESET raw provider junk' })
      /* the error settle persisted */
      expect((fakeDb.chat.get(card.id) as ChatMessage).tool!.state).toBe('error')
    } finally {
      setLoggerSink(null)
    }
  })

  it('an async tool that rejects settles error and rethrows the same rejection', async () => {
    await fresh(TUE(9, 40))
    const boom = new Error('brain fell over')
    await expect(runToolWithCard('queryBrain', undefined, () => Promise.reject(boom))).rejects.toBe(
      boom
    )
    expect(toolCards().at(-1)!.tool).toMatchObject({ name: 'queryBrain', state: 'error' })
  })

  it('a crash mid-tool replays as interrupted — never a live shimmer from history', async () => {
    await fresh(TUE(9, 40))
    /* what openToolCard persists at append, never settled — the app "died" */
    const crashed: ChatMessage = {
      id: 'crash-1',
      role: 'tool',
      body: '',
      ts: TUE(9, 41).getTime(),
      tool: { name: 'plan', verb: 'placing blocks', target: 'thursday', state: 'running' },
    }
    fakeDb.chat.set(crashed.id, crashed)
    /* reboot over the SAME storage (fresh() would wipe it) */
    useMew.setState(
      {
        ...pristine,
        lastTickDay: dayKey(TUE(9, 42)),
        nowMs: TUE(9, 42).getTime(),
        lastActivityMs: TUE(9, 42).getTime(),
      },
      true
    )
    await useMew.getState().hydrate()

    const card = chat().find((m) => m.id === 'crash-1')!
    expect(card.tool!.state).toBe('interrupted')
    /* storage converged through the same delta putChat the live path uses */
    expect((fakeDb.chat.get('crash-1') as ChatMessage).tool!.state).toBe('interrupted')
  })

  it('buildThread keeps role:tool rows out of the model thread (receipts are for humans)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' })
    /* even a card that (defensively) carries a body must never ride along */
    useMew.setState((s) => ({
      chat: [
        ...s.chat,
        {
          id: 'card-x',
          role: 'tool' as const,
          body: 'receipt text a model must never see',
          ts: TUE(9, 41).getTime(),
          tool: { name: 'plan', verb: 'placing blocks', state: 'done' as const },
        },
      ],
    }))
    scriptedModel.chunks = ['ok.']
    await say('hello again')

    const thread = scriptedModel.lastThread!
    expect(thread.length).toBeGreaterThan(0)
    expect(thread.some((t) => t.text.includes('receipt text'))).toBe(false)
  })
})

/* ── the tray companion (#283): remote controls, metronome, diff-gate ── */

describe('the tray companion (#283)', () => {
  const lastPush = () => desktopFake.trayPushes[desktopFake.trayPushes.length - 1]

  it('the shell metronome IS a store tick: the clock advances with no webview timer', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    expect(desktopFake.shellTick).toBeTypeOf('function')
    vi.setSystemTime(TUE(9, 47))
    desktopFake.shellTick!()
    expect(useMew.getState().nowMs).toBe(TUE(9, 47).getTime())
  })

  it('tray pushes are diff-gated: countdown-minute flips repaint, raw ticks do not', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    await at(TUE(9, 43)) // deck live 9:00–11:30 → 107 min left
    expect(lastPush()).toEqual({ state: 'focus', tooltip: 'Q3 deck — 107 min left' })

    /* two more ticks inside the same minute — same shape, zero repaints */
    const n = desktopFake.trayPushes.length
    await at(new Date(2026, 5, 9, 9, 43, 5))
    await at(new Date(2026, 5, 9, 9, 43, 20))
    expect(desktopFake.trayPushes.length).toBe(n)

    /* the countdown flips a minute → exactly one repaint */
    await at(TUE(9, 44))
    expect(desktopFake.trayPushes.length).toBe(n + 1)
    expect(lastPush().tooltip).toBe('Q3 deck — 106 min left')
  })

  it('the dot walks the day: focus while a block holds you, idle-with-next between, rest in rest', async () => {
    desktopFake.tauri = true
    await fresh(TUE(12, 10)) // standup ended 12:00; lunch at 13:00
    await at(TUE(12, 10))
    expect(lastPush()).toEqual({
      state: 'idle',
      tooltip: 'next: Lunch, away from screen at 13:00',
    })
    await at(TUE(18, 5)) // Rest — earned, 18:00–19:00
    expect(lastPush()).toEqual({ state: 'rest', tooltip: 'Rest — 55 min left' })
  })

  it("tray 'done' completes the LIVE block through the checkbox door: memory event + celebration", async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    desktopFake.trayAction!('done')
    const s = useMew.getState()
    const today = dayKey(TUE(9, 40))
    const deck = s.blocks.find((b) => b.title === 'Q3 deck — deep work' && b.dayKey === today)!
    expect(deck.status).toBe('done')
    expect(
      s.memory.some(
        (e) => e.kind === 'completed' && e.dayKey === today && e.title === 'Q3 deck — deep work'
      )
    ).toBe(true)
    expect(s.celebratePulse).toBeGreaterThan(0)
  })

  it("tray 'done' with nothing live degrades to a quiet toast — no error, no mutation", async () => {
    desktopFake.tauri = true
    await fresh(TUE(21, 0)) // every block of the day has ended
    const statuses = useMew.getState().blocks.map((b) => `${b.id}:${b.status}`)
    desktopFake.trayAction!('done')
    expect(mirrors.some((m) => m.body === 'nothing live right now — all yours')).toBe(true)
    expect(useMew.getState().blocks.map((b) => `${b.id}:${b.status}`)).toEqual(statuses)
  })

  it("tray 'start next' pulls the next block to now through startNow — the start-by nudge's own door", async () => {
    desktopFake.tauri = true
    await fresh(TUE(12, 10))
    desktopFake.trayAction!('start-next')
    const s = useMew.getState()
    const lunch = s.blocks.find(
      (b) => b.title === 'Lunch, away from screen' && b.dayKey === dayKey(TUE(12, 10))
    )!
    expect(lunch.startMin).toBe(12 * 60 + 10)
    expect(lunch.startedAt).toBe(TUE(12, 10).getTime())
    expect(chat().some((m) => m.role === 'mew' && /^Started — /.test(m.body))).toBe(true)
  })

  it("tray 'start next' with nothing queued stays quiet and positive", async () => {
    desktopFake.tauri = true
    await fresh(TUE(21, 0))
    desktopFake.trayAction!('start-next')
    expect(mirrors.some((m) => m.body === 'nothing queued today — the day is yours')).toBe(true)
  })

  it("tray 'quick-capture' opens the palette on the capture pane; 'open' mutates nothing", async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    const blocksBefore = useMew.getState().blocks
    const capturesBefore = useMew.getState().captures
    desktopFake.trayAction!('quick-capture')
    expect(useMew.getState().commandPaletteOpen).toBe(true)
    expect(useMew.getState().commandPaletteMode).toBe('capture')
    desktopFake.trayAction!('open')
    /* neither route mutates anything itself — the overlay (a human) does */
    expect(useMew.getState().blocks).toBe(blocksBefore)
    expect(useMew.getState().captures).toBe(capturesBefore)
  })

  it('a web run (no shell) never registers tray listeners through the store wire-up', async () => {
    /* the once-guard subscribes on the first tauri=true hydrate of this file;
       what stays pinned here is the observable web contract: with tauri=false
       every push is gated off — ticks repaint nothing */
    desktopFake.tauri = false
    await fresh(TUE(9, 40))
    const n = desktopFake.trayPushes.length
    await at(TUE(9, 41))
    await at(TUE(9, 42))
    expect(desktopFake.trayPushes.length).toBe(n)
  })
})

/* ── the OS-global capture hotkey (#284): hydrate registers, the shell
   validates rebinds, refusals stay kind ──────────────────────────────── */

describe('the global capture hotkey (#284)', () => {
  const store = () => useMew.getState()

  it('ships enabled by default; hydrate pushes the persisted binding to the shell', async () => {
    expect(DEFAULT_SETTINGS.globalCaptureHotkey).toBe('CmdOrCtrl+Shift+C')
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    expect(desktopFake.hotkeyCalls).toEqual(['CmdOrCtrl+Shift+C'])
    expect(store().hotkeyCollision).toBe(false)
    /* the default persists — the next boot reads it back, not the constant */
    expect((fakeDb.settings as Settings).globalCaptureHotkey).toBe('CmdOrCtrl+Shift+C')
  })

  it('a web run pushes nothing — the shell seam stays untouched', async () => {
    desktopFake.tauri = false
    await fresh(TUE(9, 40))
    expect(desktopFake.hotkeyCalls).toEqual([])
  })

  it('a rebind re-registers through the shell and persists only what the OS accepted', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    const ok = await store().applyCaptureHotkey('Alt+Space')
    expect(ok).toBe(true)
    expect(desktopFake.hotkeyCalls).toEqual(['CmdOrCtrl+Shift+C', 'Alt+Space'])
    expect(store().settings.globalCaptureHotkey).toBe('Alt+Space')
    await settle()
    expect((fakeDb.settings as Settings).globalCaptureHotkey).toBe('Alt+Space')
  })

  it('a refused binding flips the collision flag and keeps the old binding, in Settings and storage', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    desktopFake.hotkeyRefuse = true
    const ok = await store().applyCaptureHotkey('Ctrl+Alt+P')
    expect(ok).toBe(false)
    expect(store().hotkeyCollision).toBe(true)
    expect(store().settings.globalCaptureHotkey).toBe('CmdOrCtrl+Shift+C')
    await settle()
    expect((fakeDb.settings as Settings).globalCaptureHotkey).toBe('CmdOrCtrl+Shift+C')
    /* picking a free key clears the note in the same session — no restart */
    desktopFake.hotkeyRefuse = false
    await store().applyCaptureHotkey('Ctrl+Alt+M')
    expect(store().hotkeyCollision).toBe(false)
    expect(store().settings.globalCaptureHotkey).toBe('Ctrl+Alt+M')
  })

  it('disable releases immediately, persists null, and the next boot re-pushes the release', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    await store().applyCaptureHotkey(null)
    expect(desktopFake.hotkeyCalls).toEqual(['CmdOrCtrl+Shift+C', null])
    expect(store().settings.globalCaptureHotkey).toBeNull()
    await settle()
    /* a re-hydrate (relaunch, or a restore) reads the persisted null — the
       release is pushed again, never a resurrected binding */
    await store().hydrate()
    expect(desktopFake.hotkeyCalls).toEqual(['CmdOrCtrl+Shift+C', null, null])
    expect(store().settings.globalCaptureHotkey).toBeNull()
  })

  it('the trigger rides the tray route: a second fire while already open re-lands, never toggles', async () => {
    desktopFake.tauri = true
    await fresh(TUE(9, 40))
    desktopFake.trayAction!('quick-capture')
    desktopFake.trayAction!('quick-capture')
    expect(store().commandPaletteOpen).toBe(true)
    expect(store().commandPaletteMode).toBe('capture')
  })
})

/* ── #293 · plan mode: propose → pick → byte-exact apply ─────────────────
   Proposing is chat-only data (one picker message, week untouched); the pick
   is the one mutation, routed through the SAME plan executor plan_blocks
   uses. Keyless throughout: the braindump rides the rules floor. */

describe('#293 — plan mode scenario picker', () => {
  const BRAINDUMP =
    'block the deck, block budget review, block a gym session, block inbox sweep, block errands, block reading time'

  /** The keyless propose: braindump in, ONE picker message out. */
  const propose = async () => {
    await fresh(TUE(9, 40))
    await say(BRAINDUMP)
    return lastMsg()
  }

  it('a keyless 6-task braindump posts ONE picker message — ≥2 named, zero-overlap scenarios, week untouched', async () => {
    await fresh(TUE(9, 40))
    const blocksBefore = useMew.getState().blocks
    await say(BRAINDUMP)

    const pickers = chat().filter((m) => (m.scenarios?.length ?? 0) > 0)
    expect(pickers).toHaveLength(1)
    const msg = pickers[0]
    expect(msg.role).toBe('mew')
    expect(msg.body).toMatch(/ways this week could hold it — pick the one that feels right/)
    expect(msg.scenarios!.length).toBeGreaterThanOrEqual(2)
    for (const sc of msg.scenarios!) {
      expect(sc.name).toBeTruthy()
      expect(sc.line).toBeTruthy()
      expect(sc.places.length).toBeGreaterThan(0)
      /* zero-overlap preview: every stored place still lands conflict-free
         against the live week (the post-time validation, re-checked here) */
      expect(validateScenario(useMew.getState().blocks, sc)).toBe(true)
    }
    /* proposing mutated NOTHING — same blocks, and the floor stayed quiet
       (the picker IS the reply; no prose echo behind it) */
    expect(useMew.getState().blocks).toBe(blocksBefore)
    expect(lastMsg().id).toBe(msg.id)
    /* the picker persisted with its scenarios (replay fuel) */
    expect((fakeDb.chat.get(msg.id) as ChatMessage).scenarios!.length).toBe(msg.scenarios!.length)
  })

  it('the pick applies the STORED places byte-exactly through the plan executor', async () => {
    const msg = await propose()
    const sc = msg.scenarios![0]
    const before = useMew.getState().blocks
    const todayKey = dayKey(TUE(9, 40))

    useMew.getState().pickScenario(msg.id, sc.id)

    const after = useMew.getState().blocks
    const added = after.filter((b) => !before.some((p) => p.id === b.id))
    /* the quote landed verbatim: every stored place is a block at exactly the
       previewed day, start, length, title, and tag (outcome deep-equal — the
       executor received the stored places, nothing re-derived) */
    for (const p of sc.places) {
      const landed = added.filter(
        (b) =>
          b.title === p.title &&
          b.tag === p.tag &&
          b.dayKey === addDaysKey(todayKey, p.dayOffset) &&
          b.startMin === p.startMin &&
          b.endMin === p.startMin + p.durationMin
      )
      expect(landed).toHaveLength(1)
    }
    /* nothing else landed except the plan path's own pacing breathers —
       exactly what a plan_blocks call with these places would leave */
    const extras = added.filter((b) => !sc.places.some((p) => p.title === b.title))
    expect(extras.every((b) => b.title === 'Breather' && b.tag === 'rest')).toBe(true)

    /* the receipt card (one executor invocation) + the plan-voice confirmation */
    const card = chat().findLast((m) => m.role === 'tool')!
    expect(card.tool).toMatchObject({ name: 'plan', verb: 'placing blocks', state: 'done' })
    expect(lastMsg().body).toMatch(/^Done — /)

    /* picked persists with the message — the picker rehydrates settled */
    const settled = chat().find((m) => m.id === msg.id)!
    expect(settled.scenarios!.find((x) => x.id === sc.id)!.picked).toBe(true)
    expect(
      (fakeDb.chat.get(msg.id) as ChatMessage).scenarios!.find((x) => x.id === sc.id)!.picked
    ).toBe(true)
  })

  it('liveness is the chips grammar: picked → inert, newer user message → inert', async () => {
    const msg = await propose()
    useMew.getState().pickScenario(msg.id, msg.scenarios![0].id)
    const turns = chat().length
    const blocks = useMew.getState().blocks.length
    /* a second pick — same or sibling scenario — is a no-op */
    useMew.getState().pickScenario(msg.id, msg.scenarios![1].id)
    expect(chat()).toHaveLength(turns)
    expect(useMew.getState().blocks).toHaveLength(blocks)

    /* a fresh picker superseded by a newer user message goes inert unpicked */
    const msg2 = await propose()
    await say('hello')
    const turns2 = chat().length
    const blocks2 = useMew.getState().blocks.length
    useMew.getState().pickScenario(msg2.id, msg2.scenarios![0].id)
    expect(chat()).toHaveLength(turns2)
    expect(useMew.getState().blocks).toHaveLength(blocks2)
    expect(
      scenariosActive(
        chat(),
        chat().find((m) => m.id === msg2.id)!
      )
    ).toBe(false)
  })

  it('a pick mid-turn parks — turnInFlight gates it exactly like pickChoice', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ modelLocation: 'local' }) // the scripted model
    const blocksBefore = useMew.getState().blocks.length
    scriptedModel.chunks = ['on it.']
    scriptedModel.midTurn = (exec) => {
      /* the model posts the picker mid-turn, then a click lands while the
         turn is still mewing — the phase gate must swallow it */
      exec.proposeScenarios({
        prompt: '',
        tasks: [
          { title: 'deck', tag: 'work' },
          { title: 'budget review', tag: 'work' },
          { title: 'inbox sweep', tag: 'work' },
        ],
      })
      const m = chat().find((x) => (x.scenarios?.length ?? 0) > 0)!
      useMew.getState().pickScenario(m.id, m.scenarios![0].id)
    }
    await say('plan my week for me')
    expect(useMew.getState().blocks).toHaveLength(blocksBefore) // the mid-turn pick parked

    /* the same pick works once the turn settled — the cards were never dead,
       only parked (what looks pickable is pickable again) */
    const m = chat().find((x) => (x.scenarios?.length ?? 0) > 0)!
    useMew.getState().pickScenario(m.id, m.scenarios![0].id)
    expect(useMew.getState().blocks.length).toBeGreaterThan(blocksBefore)
  })

  it('a stale scenario refuses kindly and re-offers — never a lying apply', async () => {
    const msg = await propose()
    const sc = msg.scenarios![0]
    const todayKey = dayKey(TUE(9, 40))
    /* the week moves under the plan without any user message (a drag, a sync):
       land a fixture block exactly on the first previewed slot */
    const p = sc.places[0]
    useMew.setState((s) => ({
      blocks: [
        ...s.blocks,
        {
          id: 'stale-squatter',
          title: 'Landed meeting',
          tag: 'work' as const,
          dayKey: addDaysKey(todayKey, p.dayOffset),
          startMin: p.startMin,
          endMin: p.startMin + 30,
          protected: true,
          status: 'open' as const,
          calendarRefs: [],
          estimateSource: 'user' as const,
        },
      ],
    }))
    const blocksBefore = useMew.getState().blocks.length

    useMew.getState().pickScenario(msg.id, sc.id)

    /* nothing applied — no previewed title landed, no picked flag */
    expect(useMew.getState().blocks.filter((b) => b.title === p.title)).toHaveLength(0)
    expect(
      chat()
        .find((m) => m.id === msg.id)!
        .scenarios!.some((x) => x.picked)
    ).toBe(false)
    /* the kind refusal and the fresh look are one reply (task 102): the new
       picker leads with why it is fresh, and nothing asks first */
    expect(chat().filter((m) => /want a fresh look/.test(m.body))).toEqual([])
    const pickers = chat().filter((m) => (m.scenarios?.length ?? 0) > 0)
    expect(pickers.length).toBeGreaterThanOrEqual(2) // the stale one + the fresh offer
    const freshOffer = pickers[pickers.length - 1]
    expect(freshOffer.id).not.toBe(msg.id)
    expect(chat().at(-1)!.id).toBe(freshOffer.id)
    expect(freshOffer.body).toMatch(/^the week moved under this plan, so here is a fresh look\. /)
    for (const s2 of freshOffer.scenarios!) {
      expect(validateScenario(useMew.getState().blocks, s2)).toBe(true)
    }
    /* and the squatter's week stands untouched beyond the fixture itself */
    expect(useMew.getState().blocks).toHaveLength(blocksBefore)
  })

  it('"undo that" as the very next turn takes the picked plan back (#162 reach)', async () => {
    const msg = await propose()
    const sc = msg.scenarios![0]
    const before = useMew.getState().blocks
    useMew.getState().pickScenario(msg.id, sc.id)
    expect(useMew.getState().blocks.length).toBeGreaterThan(before.length)

    useMew.getState().updateSettings({ modelLocation: 'local' })
    let undoReply = ''
    scriptedModel.chunks = ['undoing — ', 'done.']
    scriptedModel.midTurn = (exec) => {
      undoReply = exec.undoLast()
    }
    await say('undo that — wrong shape')
    expect(undoReply).toMatch(/^Undone — /)
    expect(useMew.getState().blocks).toHaveLength(before.length)
    expect(useMew.getState().blocks.filter((b) => b.title === sc.places[0].title)).toHaveLength(0)
  })

  it("planMode 'off' keeps the one-pass place; 'always' proposes already at two", async () => {
    await fresh(TUE(9, 40))
    await useTheDay() // dinner and the breather on the day, as the morning had them
    useMew.getState().updateSettings({ planMode: 'off' })
    await say(BRAINDUMP)
    expect(chat().some((m) => (m.scenarios?.length ?? 0) > 0)).toBe(false)
    /* placed in one pass. #22: the evening is real now, so five land Tuesday
       (before, two "couldn't hold — the day is full" while 18:30–22:30 sat
       empty) and the day-load kindness line leads the reply. #116: the sixth
       has no hour left inside today's hours from 9:40, and it is never
       back-filled into 8:00–9:00, which had already gone by. Task 101: it
       lands on the nearest day with room, tonight past the usual end one tap
       away */
    expect(lastMsg().body).toMatch(
      /^that's \S+h of work against your usual \S+ — want me to keep it kind\?$/
    )
    for (const title of ['deck', 'budget review', 'gym session', 'inbox sweep', 'errands'])
      expect(
        useMew.getState().blocks.some((b) => b.title === title && b.dayKey === dayKey(TUE(9, 40))),
        title
      ).toBe(true)
    expect(
      useMew
        .getState()
        .blocks.filter((b) => b.title === 'reading time')
        .map((b) => [b.dayKey, b.startMin, b.endMin])
    ).toEqual([[addDaysKey(dayKey(TUE(9, 40)), 1), 12 * 60, 13 * 60]])
    /* #292: the reply says the other option once, and the card names it */
    expect(
      chat().some((m) =>
        m.body.includes(
          'Wednesday 12:00–13:00 is held for reading time — the nearest day with room; the other option is one tap away on screen'
        )
      )
    ).toBe(true)
    expect(
      chat().some((m) =>
        m.body.includes('today 22:30–23:30 is the other option (past your usual 22:30)')
      )
    ).toBe(true)
    expect(
      chat().some((m) =>
        m.choices?.some((c) => c.appliesPreview && c.label === 'today 22:30 instead')
      )
    ).toBe(true)

    await fresh(TUE(9, 40))
    useMew.getState().updateSettings({ planMode: 'always' })
    await say('block the deck, block budget review')
    const msg = lastMsg()
    expect(msg.scenarios!.length).toBeGreaterThanOrEqual(2)
    expect(useMew.getState().blocks.some((b) => b.title === 'deck')).toBe(false) // still a proposal
  })

  it('the picker replays from persisted chat — settled flags intact, no re-validation at render', async () => {
    const msg = await propose()
    useMew.getState().pickScenario(msg.id, msg.scenarios![0].id)

    /* reload: same storage, fresh store — scenarios and the picked flag came
       back; liveness derives settled without ever touching the week */
    useMew.setState(
      { ...pristine, lastTickDay: dayKey(TUE(9, 41)), nowMs: TUE(9, 41).getTime() },
      true
    )
    await useMew.getState().hydrate()
    const back = chat().find((m) => m.id === msg.id)!
    expect(back.scenarios!.length).toBeGreaterThanOrEqual(2)
    expect(back.scenarios![0].picked).toBe(true)
    expect(scenariosActive(chat(), back)).toBe(false)
  })

  it('one honest shape falls through to prose — no picker theater', async () => {
    await fresh(TUE(9, 40))
    await say('cleanup my calendar so that i could restart and plan')
    useMew.getState().updateSettings({ modelLocation: 'local' })
    let result = ''
    scriptedModel.chunks = ['looking.']
    scriptedModel.midTurn = (exec) => {
      /* one huge task on an empty week: every profile collapses to the same
         earliest fit, the engine dedupes to ONE scenario, and the executor
         suggests it in prose instead of a one-card picker */
      result = exec.proposeScenarios({
        prompt: '',
        tasks: [{ title: 'mega build', tag: 'work', durationMin: 600 }],
      })
    }
    await say('plan the mega build')
    expect(result).toMatch(/^One shape fits — /)
    expect(result).toMatch(/mega build/)
    expect(chat().some((m) => (m.scenarios?.length ?? 0) > 0)).toBe(false)
    expect(useMew.getState().blocks.some((b) => b.title === 'mega build')).toBe(false)
  })
})

/* ── #349 — gbrain week-scaffolding: draft next week the owner's usual way ──
   The marquee at WEEK scale. weekScaffold (pinned pure in scaffold.test.ts)
   builds the draft; here the STORE proves the product laws end to end: it is a
   plan-mode PREVIEW that commits ONLY on an owner accept, through the SAME plan
   executor plan_blocks uses — MEW never auto-fills a week. The offer dedupes;
   with no learned shape yet it stays honest. Keyless throughout (the local rules
   floor), so every flow here doubles as the zero-key proof. */

describe('#349 — gbrain week-scaffolding', () => {
  const REVIEW: LearnedRule = {
    match: 'weekly review',
    tag: 'work',
    durationMin: 60,
    window: 'afternoon',
  }
  const DEEP: LearnedRule = { match: 'deep work', tag: 'work', durationMin: 90, window: 'morning' }

  it('proposeScaffold posts ONE preview and places NOTHING pre-acceptance (human-in-the-loop)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().confirmTaskRule(REVIEW)
    useMew.getState().confirmTaskRule(DEEP)
    const before = useMew.getState().blocks

    const posted = useMew.getState().proposeScaffold()
    expect(posted).toBe(true)

    const pickers = chat().filter((m) => (m.scenarios?.length ?? 0) > 0)
    expect(pickers).toHaveLength(1)
    const sc = pickers[0].scenarios![0]
    expect(sc.name).toBe('your usual week')
    expect(sc.places.length).toBeGreaterThan(0)
    /* zero-overlap, appliable-as-previewed: every stored place lands
       conflict-free against the live week (the picker's post-time gate) */
    expect(validateScenario(useMew.getState().blocks, sc)).toBe(true)
    /* the pin: proposing mutates nothing — the week is byte-identical until the
       owner accepts. MEW never auto-fills. */
    expect(useMew.getState().blocks).toBe(before)
  })

  it('accepting the draft places the stored blocks byte-exactly through the plan executor', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().confirmTaskRule(REVIEW)
    useMew.getState().confirmTaskRule(DEEP)
    useMew.getState().proposeScaffold()
    const msg = chat()
      .filter((m) => (m.scenarios?.length ?? 0) > 0)
      .pop()!
    const sc = msg.scenarios![0]
    const before = useMew.getState().blocks
    const todayKey = dayKey(TUE(9, 40))

    useMew.getState().pickScenario(msg.id, sc.id)

    const after = useMew.getState().blocks
    const added = after.filter((b) => !before.some((p) => p.id === b.id))
    /* the quote landed verbatim: every stored place is a block at exactly the
       previewed day, start, length, title and tag — the executor received the
       stored places, nothing re-derived (#102) */
    for (const p of sc.places) {
      const landed = added.filter(
        (b) =>
          b.title === p.title &&
          b.tag === p.tag &&
          b.dayKey === addDaysKey(todayKey, p.dayOffset) &&
          b.startMin === p.startMin &&
          b.endMin === p.startMin + p.durationMin
      )
      expect(landed).toHaveLength(1)
    }
    /* one executor invocation (the same door plan_blocks uses) + the plan-voice
       confirmation; the picked flag persists so the preview rehydrates settled */
    const card = chat().findLast((m) => m.role === 'tool')!
    expect(card.tool).toMatchObject({ name: 'plan', state: 'done' })
    expect(lastMsg().body).toMatch(/^Done — /)
    expect(
      chat()
        .find((m) => m.id === msg.id)!
        .scenarios!.find((x) => x.id === sc.id)!.picked
    ).toBe(true)
  })

  it('offers to rough out the coming week once, dedupes, and the chip only opens the preview', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().confirmTaskRule(REVIEW)
    await at(TUE(10, 0)) // a regular tick: the coming week is empty AND a rhythm is learned
    const offers = nudges('scaffold-week')
    expect(offers).toHaveLength(1)
    expect(offers[0].actions!.map((a) => a.id)).toEqual(['draft', 'later'])

    // deduped: another tick the same coming week does not re-offer (nudgeLastFired)
    await at(TUE(11, 0))
    expect(nudges('scaffold-week')).toHaveLength(1)

    // the offer itself places nothing — the chip only opens the preview
    const before = useMew.getState().blocks
    act(offers[0], 'draft')
    expect(chat().filter((m) => (m.scenarios?.length ?? 0) > 0)).toHaveLength(1)
    expect(useMew.getState().blocks).toBe(before)
  })

  it('with no learned shape yet, an on-demand draft stays honest — no scenario, no week touched', async () => {
    await fresh(TUE(9, 40)) // seeded memory has outcomes, but zero confirmed rules/recurrences
    const before = useMew.getState().blocks

    const posted = useMew.getState().proposeScaffold()

    expect(posted).toBe(false)
    expect(chat().filter((m) => (m.scenarios?.length ?? 0) > 0)).toHaveLength(0)
    expect(lastMsg().body).toMatch(/don't know your week yet/i)
    expect(useMew.getState().blocks).toBe(before)
  })
})

/* ── #304 — the weekly planning ritual ──────────────────────────────────
   Sunday's shaping invite (once per ISO week, persisted weekKey, heal-safe)
   and the "plan my week" turn: a pure composition of EXISTING tools —
   read-only generation through the #293 picker, one apply on the pick. The
   suite runs the keyless rules floor, so every flow pin here doubles as the
   zero-key proof; the scripted-model scenario pins the keyed shape. */

describe('#304 — the weekly planning ritual', () => {
  /** Sunday, June 14 2026 — its ISO week's Monday is June 8. */
  const SUN = (h: number, m = 0) => new Date(2026, 5, 14, h, m)
  const RITUAL_WEEK = weekKey(SUN(0))
  const restartAt = async (d: Date) => {
    vi.setSystemTime(d)
    useMew.setState(
      { ...pristine, lastTickDay: dayKey(d), nowMs: d.getTime(), lastActivityMs: d.getTime() },
      true
    )
    await useMew.getState().hydrate()
  }
  const queuedRituals = () =>
    useMew.getState().queuedNudges.filter((m) => m.nudgeType === 'weekly-ritual')

  it('fires once on Sunday at the set time — key persisted, restarts held, next ticks silent', async () => {
    await fresh(SUN(17, 5)) // boot tick belongs to the (late) morning brief
    await at(SUN(17, 6))
    expect(nudges('weekly-ritual')).toHaveLength(1)
    const card = lastNudge('weekly-ritual')
    expect(card.body).toMatch(/shape the coming week/)
    expect(card.actions).toEqual([{ id: 'plan', label: 'plan my week', kind: 'primary' }])
    /* the dedupe key rides Settings as machine state — one per ISO week */
    expect(fakeDb.settings?.nudgeLastFired?.['weekly-ritual']?.key).toBe(RITUAL_WEEK)
    /* it announces itself by name in the mirror, like the daily rituals */
    expect(mirrors.some((m) => m.title === 'mew — weekly ritual')).toBe(true)

    await at(SUN(17, 7))
    await at(SUN(17, 20))
    expect(nudges('weekly-ritual')).toHaveLength(1) // once — the key holds

    /* a mid-evening relaunch: the delivered card keeps its key */
    await restartAt(SUN(17, 40))
    await at(SUN(17, 41))
    expect(nudges('weekly-ritual')).toHaveLength(1)
  })

  it('restart while parked in quiet hours: the heal re-arms it — one invite, never zero, never two', async () => {
    await fresh(SUN(18, 0))
    useMew.getState().updateSettings({ weeklyRitualMin: 19 * 60 }) // inside default quiet
    /* one nudge per tick: the wind-down cards (debrief, wrap) own the first
       quiet ticks; the ritual takes its own a couple of minutes in — exactly
       the minute-ticker cadence production runs on */
    for (let m = 0; m <= 3 && !queuedRituals().length; m++) {
      useMew.setState({ lastActivityMs: SUN(19, m).getTime() })
      await at(SUN(19, m)) // due, but quiet: fired into the queue, chat untouched
    }
    expect(nudges('weekly-ritual')).toHaveLength(0)
    expect(queuedRituals()).toHaveLength(1)
    expect(fakeDb.settings?.nudgeLastFired?.['weekly-ritual']?.key).toBe(RITUAL_WEEK)

    /* the queue dies with the app — chat is the source of truth: this week's
       key with no delivered card drops, so the invite can fire again */
    await restartAt(SUN(19, 30))
    for (let m = 31; m <= 34 && !queuedRituals().length; m++) {
      useMew.setState({ lastActivityMs: SUN(19, m).getTime() })
      await at(SUN(19, m))
    }
    expect(nudges('weekly-ritual')).toHaveLength(0)
    expect(queuedRituals()).toHaveLength(1)

    /* Monday morning: quiet ends. The parked invite was Sunday's ("shape the
       coming week"), and the week has begun: it stays with Sunday, and
       Monday's own fresh start is the one invite to shape it (the morning
       after: a queued line about a day that has ended stays with that day).
       Monday itself can never re-fire a Sunday ritual. */
    for (const m of [30, 31, 32]) {
      useMew.setState({ lastActivityMs: new Date(2026, 5, 15, 8, m).getTime() })
      await at(new Date(2026, 5, 15, 8, m))
    }
    expect(nudges('weekly-ritual')).toHaveLength(0)
    expect(nudges('fresh-start')).toHaveLength(1)
    expect(queuedRituals()).toHaveLength(0)
  })

  it("the chip's words become an ordinary user turn — the nudge invites, the turn works", async () => {
    await fresh(SUN(17, 5))
    await at(SUN(17, 6))
    const card = lastNudge('weekly-ritual')
    const blocksBefore = useMew.getState().blocks

    act(card, 'plan')
    await settle()

    /* the chip posted its words through the same speak() door typing uses */
    const userTurns = chat().filter((m) => m.role === 'user')
    expect(userTurns[userTurns.length - 1].body).toBe('plan my week')
    expect(chat().find((m) => m.id === card.id)?.resolved).toBe('plan my week')
    /* the keyless route answered with ONE picker — zero shaping questions
       (the floor has none to ask: fewer questions, same picker) */
    const pickers = chat().filter((m) => (m.scenarios?.length ?? 0) > 0)
    expect(pickers).toHaveLength(1)
    expect(pickers[0].scenarios!.length).toBeGreaterThanOrEqual(2)
    expect(askedChips()).toHaveLength(0)
    /* generation is read-only — the week is untouched until the pick */
    expect(useMew.getState().blocks).toBe(blocksBefore)
    /* the invite accepted into outcome learning */
    expect(
      useMew
        .getState()
        .memory.some(
          (e: MemoryEvent) =>
            e.kind === 'nudge_outcome' &&
            e.nudgeType === 'weekly-ritual' &&
            e.outcome === 'accepted'
        )
    ).toBe(true)
  })

  it('a seeded 12-meeting week: picker honors the meetings and best hours; the pick lands byte-exact (#102: one apply)', async () => {
    await fresh(SUN(17, 5))
    /* twelve fixed inbound meetings across Mon–Thu afternoons — external by
       source, so "never moved" is the law being exercised, not a courtesy */
    const meetings: typeof pristine.blocks = []
    for (let d = 0; d < 4; d++) {
      for (const [i, startMin] of [13 * 60, 14.5 * 60, 16 * 60].entries()) {
        meetings.push({
          id: `mtg-${d}-${i}`,
          title: `Sync ${d + 1}.${i + 1}`,
          tag: 'work',
          dayKey: addDaysKey(dayKey(SUN(0)), d + 1),
          startMin,
          endMin: startMin + 45,
          protected: true,
          status: 'open',
          calendarRefs: [],
          estimateSource: 'user',
          external: { calId: 'cal-a', eventId: `evt-${d}-${i}` },
        })
      }
    }
    useMew.setState((s) => ({ blocks: [...s.blocks, ...meetings] }))
    const before = useMew.getState().blocks

    await say('plan my week')

    /* ≤3 questions (keyless: zero) → ONE picker, ≥2 scenarios, all valid
       against the live week including all twelve meetings (zero overlaps) */
    expect(askedChips()).toHaveLength(0)
    const pickers = chat().filter((m) => (m.scenarios?.length ?? 0) > 0)
    expect(pickers).toHaveLength(1)
    const msg = pickers[0]
    expect(msg.scenarios!.length).toBeGreaterThanOrEqual(2)
    for (const sc of msg.scenarios!) {
      expect(sc.places.length).toBeGreaterThan(0)
      expect(validateScenario(useMew.getState().blocks, sc)).toBe(true)
    }
    /* best hours honored: the seeded history wins mornings, so one shape
       lays every deep-work anchor before noon */
    expect(
      msg.scenarios!.some((sc) => {
        const deeps = sc.places.filter((p) => /^Deep work/.test(p.title))
        return deeps.length > 0 && deeps.every((p) => p.startMin < 12 * 60)
      })
    ).toBe(true)
    expect(useMew.getState().blocks).toBe(before) // generation read-only

    /* the pick: stored places land byte-exact through ONE plan invocation */
    const cardsBefore = chat().filter((m) => m.role === 'tool').length
    const sc = msg.scenarios![0]
    useMew.getState().pickScenario(msg.id, sc.id)
    const after = useMew.getState().blocks
    const added = after.filter((b) => !before.some((p) => p.id === b.id))
    for (const p of sc.places) {
      const landed = added.filter(
        (b) =>
          b.title === p.title &&
          b.tag === p.tag &&
          b.dayKey === addDaysKey(sc.todayKey, p.dayOffset) &&
          b.startMin === p.startMin &&
          b.endMin === p.startMin + p.durationMin
      )
      expect(landed).toHaveLength(1)
    }
    const extras = added.filter((b) => !sc.places.some((p) => p.title === b.title))
    expect(extras.every((b) => b.title === 'Breather' && b.tag === 'rest')).toBe(true)
    /* #102 pinned: exactly one executor invocation applied the whole plan */
    const planCards = chat()
      .filter((m) => m.role === 'tool')
      .slice(cardsBefore)
    expect(planCards).toHaveLength(1)
    expect(planCards[0].tool).toMatchObject({ name: 'plan', state: 'done' })
    /* every meeting stands exactly where the calendar put it */
    for (const m of meetings) {
      expect(after.find((b) => b.id === m.id)).toMatchObject({
        dayKey: m.dayKey,
        startMin: m.startMin,
        endMin: m.endMin,
      })
    }
  })

  it('keyed shape: chip questions one per turn, then ONE propose — read-only until the pick', async () => {
    await fresh(SUN(17, 5))
    useMew.getState().updateSettings({ modelLocation: 'local' }) // the scripted model
    const blocksBefore = useMew.getState().blocks

    /* round 1 — the recipe's shaping question rides offer_choices and ends the turn */
    let asked = ''
    scriptedModel.chunks = ['reading the week.']
    scriptedModel.midTurn = (exec) => {
      asked = exec.offerChoices({
        prompt: 'what matters most this week?',
        options: [
          { label: 'the deck', reply: 'the deck matters most — plan the week around it' },
          { label: 'the roadmap', reply: 'the roadmap matters most — plan the week around it' },
        ],
      })
    }
    await say('plan my week')
    expect(asked).toMatch(/^The options are on screen as clickable chips/)
    const question = askedChips()[0]
    expect(useMew.getState().blocks).toBe(blocksBefore)

    /* the answer arrives as the next user turn; the model closes with ONE propose */
    scriptedModel.chunks = ['here are the shapes.']
    scriptedModel.midTurn = (exec) => {
      exec.proposeScenarios({
        prompt: '',
        tasks: [
          { title: 'The deck', tag: 'work', durationMin: 120 },
          { title: 'Deep work I', tag: 'work', durationMin: 90 },
          { title: 'Deep work II', tag: 'work', durationMin: 90 },
        ],
      })
    }
    await useMew.getState().pickChoice(question.id, question.choices![0].id)
    scriptedModel.midTurn = null

    /* one question round (≤3 by recipe), one picker, nothing placed yet */
    expect(askedChips()).toHaveLength(1)
    const picker = chat().find((m) => (m.scenarios?.length ?? 0) > 0)!
    expect(picker.scenarios!.length).toBeGreaterThanOrEqual(2)
    expect(useMew.getState().blocks).toBe(blocksBefore)

    /* the pick is the one apply */
    useMew.getState().pickScenario(picker.id, picker.scenarios![0].id)
    expect(
      useMew.getState().blocks.filter((b) => b.title === 'The deck' && b.status === 'open')
    ).toHaveLength(1)
  })

  it('the ritual invite survives outside the ritual: "plan my week" typed cold still opens the picker', async () => {
    await fresh(SUN(17, 5)) // no chip involved — the words alone route
    const pickersBefore = chat().filter((m) => (m.scenarios?.length ?? 0) > 0).length
    await say('plan the week')
    const pickers = chat().filter((m) => (m.scenarios?.length ?? 0) > 0)
    expect(pickers.length).toBe(pickersBefore + 1)
    /* and the block grammar never saw it — no "my week"/"the week" block */
    expect(useMew.getState().blocks.some((b) => /^(my|the) week$/i.test(b.title))).toBe(false)
  })
})

/* ── conversational multi-turn editing (#320) ──────────────────────────────
   The keyless floor now carries context across turns: a referent set when the
   executor touches one block (or the user taps it), resolved for "it / that /
   the one after lunch / 30 min earlier" — never a wrong-block mutation. */
describe('conversational multi-turn editing (#320, keyless floor)', () => {
  const today = () => dayKey(new Date(useMew.getState().nowMs))
  const blk = (over: Partial<Block>): Block => ({
    id: uid(),
    title: 'X',
    tag: 'work',
    dayKey: dayKey(TUE(9, 40)),
    startMin: 9 * 60,
    endMin: 10 * 60,
    protected: true,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  })

  it('block the deck → "move it 30 min earlier" → "make that 90 min": one block, each step (AC1)', async () => {
    await fresh(TUE(9, 40))
    await say('block the deck thursday at 9')
    const thu = addDaysKey(dayKey(TUE(9, 40)), 2)
    const deck0 = useMew.getState().blocks.find((b) => b.title === 'deck' && b.dayKey === thu)!
    expect(deck0).toBeDefined()
    expect(deck0.startMin).toBe(9 * 60)
    const id = deck0.id

    await say('move it 30 min earlier')
    const deck1 = useMew.getState().blocks.find((b) => b.id === id)!
    expect(deck1.startMin).toBe(8 * 60 + 30) // 9:00 − 30
    expect(deck1.dayKey).toBe(thu) // a relative shift stays on the same day

    await say('make that 90 min')
    const deck2 = useMew.getState().blocks.find((b) => b.id === id)!
    expect(deck2.endMin - deck2.startMin).toBe(90)
    // only ever the ONE deck block on thursday was touched
    expect(
      useMew.getState().blocks.filter((b) => b.title === 'deck' && b.dayKey === thu)
    ).toHaveLength(1)
  })

  it('positional: "move the block after lunch to 4pm" resolves against the live week (AC2)', async () => {
    await fresh(TUE(9, 40))
    const d = today()
    useMew.setState({
      blocks: [
        blk({
          id: 'lunch',
          title: 'Lunch',
          tag: 'private',
          dayKey: d,
          startMin: 12 * 60,
          endMin: 13 * 60,
        }),
        blk({ id: 'inbox', title: 'Inbox', dayKey: d, startMin: 14 * 60, endMin: 15 * 60 }),
      ],
    })
    await say('move the block after lunch to 4pm')
    expect(useMew.getState().blocks.find((b) => b.id === 'inbox')!.startMin).toBe(16 * 60)
    expect(useMew.getState().blocks.find((b) => b.id === 'lunch')!.startMin).toBe(12 * 60) // untouched
  })

  it('relative "push it back an hour" parses against the referent, clamped like a move (AC3)', async () => {
    await fresh(TUE(9, 40))
    const d = today()
    useMew.setState({
      blocks: [blk({ id: 'x', title: 'Draft', dayKey: d, startMin: 10 * 60, endMin: 11 * 60 })],
    })
    useMew.getState().noteReferent('x')
    await say('push it back an hour')
    expect(useMew.getState().blocks.find((b) => b.id === 'x')!.startMin).toBe(11 * 60) // 10:00 + 60
  })

  it('absent referent → a kind ask, never a wrong-block mutation (AC4)', async () => {
    await fresh(TUE(9, 40))
    const before = useMew.getState().blocks.map((b) => `${b.id}:${b.startMin}`)
    await say('move it 30 min earlier') // nothing touched yet this session
    expect(lastMsg().body).toMatch(/which block|tap it|name it/i)
    expect(useMew.getState().blocks.map((b) => `${b.id}:${b.startMin}`)).toEqual(before) // no mutation
  })

  it('an external referent refuses to move — not ours to move (AC5, law)', async () => {
    await fresh(TUE(9, 40))
    const d = today()
    useMew.setState({
      blocks: [
        blk({
          id: 'ext',
          title: 'Design sync',
          dayKey: d,
          startMin: 15 * 60,
          endMin: 16 * 60,
          external: { calId: 'cal', eventId: 'e1' },
        }),
      ],
    })
    useMew.getState().noteReferent('ext') // e.g. the user tapped it
    await say('move it 30 min earlier')
    expect(lastMsg().body).toMatch(/connected calendar|not mine to move/i)
    expect(useMew.getState().blocks.find((b) => b.id === 'ext')!.startMin).toBe(15 * 60) // unmoved
  })

  it('a block-tap sets the referent so "make it 45" lands on what you tapped (parity, keyless)', async () => {
    await fresh(TUE(9, 40))
    const d = today()
    useMew.setState({
      blocks: [
        blk({ id: 'a', title: 'Alpha', dayKey: d, startMin: 9 * 60, endMin: 10 * 60 }),
        blk({ id: 'b', title: 'Beta', dayKey: d, startMin: 11 * 60, endMin: 12 * 60 }),
      ],
    })
    useMew.getState().noteReferent('b') // tap Beta
    await say('make it 45')
    expect(useMew.getState().blocks.find((b) => b.id === 'b')!.endMin).toBe(11 * 60 + 45)
    expect(useMew.getState().blocks.find((b) => b.id === 'a')!.endMin).toBe(10 * 60) // Alpha untouched
  })

  it('day rollover clears the referent — yesterday’s "it" means nothing today', async () => {
    await fresh(TUE(9, 40))
    useMew.setState({
      blocks: [blk({ id: 'x', title: 'Draft', startMin: 10 * 60, endMin: 11 * 60 })],
    })
    useMew.getState().noteReferent('x')
    expect(useMew.getState().lastReferent?.blockId).toBe('x')
    await at(new Date(2026, 5, 10, 9, 0)) // next day tick
    expect(useMew.getState().lastReferent).toBeNull()
  })
})

describe('gbrain Pillar 1 — learn from doing (#327)', () => {
  /* three past mornings blocking "the deck" as 90-min deep work — the signature
     detectTaskRules forms a candidate from. Replaces memory outright so the
     seed's own history can't muddy the detection. */
  const deckHistory = (): MemoryEvent[] =>
    [1, 2, 3].map((d): MemoryEvent => ({
      id: uid(),
      ts: TUE(9, 0).getTime() - d * 86_400_000,
      kind: 'completed',
      dayKey: addDaysKey(dayKey(TUE(9, 40)), -d),
      title: 'the deck',
      tag: 'work',
      plannedMin: 90,
      startMin: 9 * 60,
      endMin: 10 * 60 + 30,
      deep: true,
      attention: 'focus',
    }))

  /* the learn pass waits for a regular tick (never the boot tick), so seed
     memory is swapped for the fixture before that first tick fires it */
  async function offerFrom(history: MemoryEvent[]) {
    await fresh(TUE(9, 40))
    useMew.setState({ memory: history })
    await at(TUE(9, 41))
    return lastNudge('learn-offer')
  }

  it('offers a repeated pattern once, then "yes, always" remembers it forever', async () => {
    const offer = await offerFrom(deckHistory())
    expect(offer).toBeDefined()
    expect(offer.body).toMatch(/the deck.*a few times.*want me to just do that/i)
    expect(offer.actions!.map((a) => a.label)).toEqual(['yes, always', 'not a rule'])

    /* confirm → a confirmed rule lands in local memory; the learnedRules seam
       (confirmedRulesFrom) returns it for #328's resolver, silently forever */
    act(offer, 'confirm')
    expect(confirmedRulesFrom(useMew.getState().memory)).toEqual([
      expect.objectContaining({
        match: 'the deck',
        durationMin: 90,
        tag: 'work',
        window: 'morning',
      }),
    ])

    /* offer-once-then-silent: no second offer later the same day … */
    await at(TUE(9, 42))
    expect(nudges('learn-offer')).toHaveLength(1)
    /* … and a confirmed pattern is never re-offered the next day */
    await at(new Date(2026, 5, 10, 9, 40))
    expect(nudges('learn-offer')).toHaveLength(1)
  })

  it('"not a rule" records a dismissal and never re-offers', async () => {
    const gymHistory: MemoryEvent[] = [1, 2, 3].map((d): MemoryEvent => ({
      id: uid(),
      ts: TUE(18, 0).getTime() - d * 86_400_000,
      kind: 'completed',
      dayKey: addDaysKey(dayKey(TUE(9, 40)), -d),
      title: 'gym',
      tag: 'health',
      plannedMin: 60,
      startMin: 18 * 60,
      endMin: 19 * 60,
    }))
    const offer = await offerFrom(gymHistory)
    expect(offer).toBeDefined()
    expect(offer.body).toMatch(/gym/i)

    act(offer, 'dismiss')
    expect(dismissedMatchesFrom(useMew.getState().memory)).toContain('gym')
    expect(confirmedRulesFrom(useMew.getState().memory)).toHaveLength(0)

    /* the next day the dismissed pattern stays silent — still just the one offer */
    await at(new Date(2026, 5, 10, 9, 40))
    expect(nudges('learn-offer').filter((m) => m.payload?.match === 'gym')).toHaveLength(1)
  })

  it('confirmed rules survive a restart (the local-memory floor)', async () => {
    const offer = await offerFrom(deckHistory())
    act(offer, 'confirm')

    /* reload: fresh store state, same storage — the confirmed rule persisted */
    useMew.setState(
      { ...pristine, lastTickDay: dayKey(TUE(9, 41)), nowMs: TUE(9, 41).getTime() },
      true
    )
    await useMew.getState().hydrate()
    expect(confirmedRulesFrom(useMew.getState().memory)).toEqual([
      expect.objectContaining({ match: 'the deck', durationMin: 90, window: 'morning' }),
    ])
  })

  it('a confirmed rule ingests to gbrain as a page when a brain is on', async () => {
    await fresh(TUE(9, 40))
    ownersWeek(useMew, fakeDb) // task 108: the history is the owner's
    useMew.getState().updateSettings({ brainEnabled: true })
    await settle()
    useMew.setState({ memory: deckHistory() })
    await at(TUE(9, 41))
    const offer = lastNudge('learn-offer')
    expect(offer).toBeDefined()

    act(offer, 'confirm')
    await settle()
    expect(brainFake.ingests.map((p) => p.slug)).toContain('rule/the-deck')
  })
})

describe('memory console edits (#330) — through the real store', () => {
  const RULE = {
    match: 'console deck',
    durationMin: 90,
    tag: 'work' as const,
    window: 'morning' as const,
    stated: 'Console deck — learned from what you do',
  }

  it('confirms a task rule: it applies (confirmedRulesFrom) and persists', async () => {
    await fresh(TUE(9, 40))
    expect(confirmedRulesFrom(useMew.getState().memory).some((r) => r.match === RULE.match)).toBe(
      false
    )
    useMew.getState().confirmTaskRule(RULE)
    expect(confirmedRulesFrom(useMew.getState().memory).some((r) => r.match === RULE.match)).toBe(
      true
    )
    /* persisted to storage — a learned_rule event for this match landed */
    const persisted = [...fakeDb.memory.values()] as MemoryEvent[]
    expect(persisted.some((e) => e.kind === 'learned_rule' && e.rule?.match === RULE.match)).toBe(
      true
    )
  })

  it('forgets a rule: it stops applying, is removed from ingest, and will not re-learn at once', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().confirmTaskRule(RULE)
    useMew.getState().forgetRule(RULE.match)

    const mem = useMew.getState().memory
    // stops applying — gone from the resolver's confirmed set
    expect(confirmedRulesFrom(mem).some((r) => r.match === RULE.match)).toBe(false)
    // removed from ingest — the learned_rule event itself is deleted, in state and storage
    expect(mem.some((e) => e.kind === 'learned_rule' && e.rule?.match === RULE.match)).toBe(false)
    expect(
      [...fakeDb.memory.values()].some(
        (e) =>
          (e as MemoryEvent).kind === 'learned_rule' &&
          (e as MemoryEvent).rule?.match === RULE.match
      )
    ).toBe(false)
    // won't instantly re-learn — the dismissal is recorded
    expect(dismissedMatchesFrom(mem)).toContain(RULE.match)
  })

  it('re-enables a forgotten pattern: the dismissal is dropped so it can be offered again', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().confirmTaskRule(RULE)
    useMew.getState().forgetRule(RULE.match)
    expect(dismissedMatchesFrom(useMew.getState().memory)).toContain(RULE.match)

    useMew.getState().reEnableRule(RULE.match)
    expect(dismissedMatchesFrom(useMew.getState().memory)).not.toContain(RULE.match)
  })

  it('saves and forgets a standing rule through the local rulebook', async () => {
    await fresh(TUE(9, 40))
    const pref = {
      kind: 'time-default' as const,
      match: 'console gym',
      value: 'starts 07:00',
      stated: 'console gym at 7am',
    }
    useMew.getState().saveStandingPref(pref)
    expect(
      activePrefsFrom(useMew.getState().memory, null).some((p) => p.match === pref.match)
    ).toBe(true)

    useMew.getState().forgetStandingPref(pref)
    expect(
      activePrefsFrom(useMew.getState().memory, null).some((p) => p.match === pref.match)
    ).toBe(false)
    expect(
      [...fakeDb.memory.values()].some(
        (e) =>
          (e as MemoryEvent).kind === 'preference' && (e as MemoryEvent).pref?.match === pref.match
      )
    ).toBe(false)
  })
})

/* ── #325 — reshape without flailing: a correction is one acknowledgment + one
   reshape sweep. MEW_VOICE asks the model for this; the store enforces it as
   the net for when the model ignores the voice (the live bug: five "you're
   right" messages + repeated find_slot — Dinner to move ONE block). Two
   guardrails, both turn-scoped: a read-only slot query for the same target
   collapses to one call, and a chain of standalone apology rows collapses to
   one. Composes with meal-sanity (#323) and collision-drift (#324) — the
   reshape still lands. */
describe('reshape without flailing (#325)', () => {
  const toolCards = () => chat().filter((m) => m.role === 'tool')
  const mewRows = () => chat().filter((m) => m.role === 'mew')
  const dinnerToday = () =>
    useMew.getState().blocks.find((b) => /Dinner/.test(b.title) && b.dayKey === dayKey(TUE(0)))

  it('isAcknowledgmentOnly flags grovel but never the fix line (the classifier)', () => {
    for (const yes of [
      "you're right",
      "You're right.",
      "**you're absolutely right**",
      'Fair point.',
      'good catch!',
      'my apologies',
      'sorry about that',
      'oops — sorry',
      "you're right, fair point, good catch",
      "and sorry, you're right",
    ])
      expect(isAcknowledgmentOnly(yes)).toBe(true)

    for (const no of [
      "moved dinner to 20:00 — here's the evening",
      "you're right — moved it to 20:00",
      "sorry, I can't see that yet",
      'done — thursday 9:00 to 12:00 is held for the deck',
      'all set.',
      '',
      'first — ',
    ])
      expect(isAcknowledgmentOnly(no)).toBe(false)
  })

  it('per-turn dedup: an identical read-only slot query collapses to one call and one card', async () => {
    await fresh(TUE(8, 0)) // pre-ritual: no scaffold slot-finds of its own (#299)
    useMew.getState().updateSettings({ modelLocation: 'local' })
    const seen: string[] = []
    scriptedModel.chunks = ['looking.']
    scriptedModel.midTurn = (exec) => {
      seen.push(exec.suggestSlots({ title: 'Dinner', tag: 'private', durationMin: 45 })) // runs
      seen.push(exec.suggestSlots({ title: 'Dinner', tag: 'private', durationMin: 45 })) // identical → cached
      seen.push(exec.suggestSlots({ title: 'Dinner', tag: 'private', durationMin: 90 })) // different duration → runs
      seen.push(exec.findSlot({ durationMin: 45, dayOffset: 0 })) // different tool → runs
      seen.push(exec.findSlot({ durationMin: 45, dayOffset: 0 })) // identical → cached
    }
    await say('find dinner a slot')

    // two distinct suggest_slots questions ran (45 once, 90 once); the repeat did not
    expect(toolCards().filter((m) => m.tool?.name === 'suggestSlots')).toHaveLength(2)
    // find_slot for the same window ran exactly once
    expect(toolCards().filter((m) => m.tool?.name === 'findSlot')).toHaveLength(1)
    // the collapsed calls returned the first answer verbatim — the executor already had it
    expect(seen[1]).toBe(seen[0])
    expect(seen[4]).toBe(seen[3])
  })

  it('a flailed correction lands as one acknowledgment + one reshape (the live-bug transcript)', async () => {
    await fresh(TUE(8, 0))
    useMew.getState().updateSettings({ modelLocation: 'local' })

    // a dinner block to correct, placed in an ordinary prior turn (stated time,
    // so meal-sanity keeps it — #323)
    scriptedModel.chunks = ['ok.']
    scriptedModel.midTurn = (exec) =>
      exec.plan({
        places: [
          {
            title: 'Dinner',
            tag: 'private',
            dayOffset: 0,
            startMin: 19 * 60,
            startStated: true,
            durationMin: 45,
          },
        ],
        frees: [],
      })
    await say('dinner at 7')
    scriptedModel.reset()

    // the correction turn: the model grovels ("you're right / fair point / good
    // catch") AND re-asks suggest_slots for the same target three times before
    // it finally reshapes. The store must cap it at ≤1 ack row, ≤1 slot-find,
    // and one move — then done.
    scriptedModel.steps = [
      { text: "you're right — " },
      { tool: (e) => e.suggestSlots({ title: 'Dinner', tag: 'private', durationMin: 45 }) }, // first: runs
      { text: 'fair point, ' },
      { tool: (e) => e.suggestSlots({ title: 'Dinner', tag: 'private', durationMin: 45 }) }, // dedup
      { text: "you're right again, " },
      { tool: (e) => e.suggestSlots({ title: 'Dinner', tag: 'private', durationMin: 45 }) }, // dedup
      { text: 'good catch. ' },
      { tool: (e) => e.move({ query: 'Dinner', toDayOffset: 0, toStartMin: 20 * 60 }) }, // the ONE reshape sweep
      { text: 'all set.' },
    ]
    await say('align dinner better — it should be at 8')
    await settle()

    // ≤1 apology line survived: the grovel chain collapsed to a single ack
    expect(mewRows().filter((m) => isAcknowledgmentOnly(m.body))).toHaveLength(1)
    // ≤1 slot-find per target this turn: the repeated suggest_slots collapsed
    expect(toolCards().filter((m) => m.tool?.name === 'suggestSlots')).toHaveLength(1)
    // the reshape is one sweep and it lands (composes with #323/#324)
    const moves = toolCards().filter((m) => m.tool?.name === 'move')
    expect(moves).toHaveLength(1)
    expect(moves[0].tool!.state).toBe('done')
    expect(dinnerToday()?.startMin).toBe(20 * 60)
  })
})

/* #346 — weekly review + roll-forward. The whole ritual driven through the REAL
   store: the read-only presenter sees the right carried set, roll-forward moves
   ONLY owner-selected flexible blocks through the executor (mews/external/fixed
   refused at the gate, pinned both ways), and the once-a-week offer dedupes.
   Positive voice pinned throughout — no shame or streak vocabulary. */
describe('#346 — weekly review + roll-forward', () => {
  /* Friday, June 12 2026 — the same seeded week (June 8 Monday). Friday is the
     review offer's window. */
  const FRI = (h: number, m = 0) => new Date(2026, 5, 12, h, m)

  const blk = (over: Partial<Block>): Block => ({
    id: uid(),
    title: 'X',
    tag: 'work',
    dayKey: '2026-06-10',
    startMin: 9 * 60,
    endMin: 10 * 60,
    protected: true,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  })

  it('presenter sees own+flexible carried; roll-forward moves ONLY selected, via the executor', async () => {
    await fresh(FRI(10)) // before the wrap → no auto-offer to muddy this
    const wk = weekKey(FRI(10)) // 2026-06-08
    const target = addDaysKey(wk, 7) // 2026-06-15 (next Monday)

    const mew = blk({ title: 'Q3 deck', tag: 'work', dayKey: '2026-06-08', status: 'done' })
    const carryWork = blk({ title: 'Roadmap draft', tag: 'work', dayKey: '2026-06-10' })
    const carryGym = blk({ title: 'Gym', tag: 'private', dayKey: '2026-06-11' })
    const ext = blk({
      title: 'Product sync',
      dayKey: '2026-06-10',
      external: { calId: 'c', eventId: 'e' },
    })
    const fixed = blk({ title: 'Interview with Dana', tag: 'work', dayKey: '2026-06-12' })
    useMew.setState({ blocks: [mew, carryWork, carryGym, ext, fixed] })

    // the read-only presenter: carried = own+flexible+open only; mews celebrated
    const review = useMew.getState().openWeeklyReview()
    expect([...review.carried.map((b) => b.id)].sort()).toEqual([carryGym.id, carryWork.id].sort())
    expect(review.mews.map((b) => b.id)).toEqual([mew.id])
    expect(useMew.getState().weeklyReviewOpen).toBe(true)

    // the owner selects ONE flexible block — and (adversarially) also hands in a
    // mew id and an external id, which the gate MUST refuse.
    useMew.getState().rollForward([carryWork.id, mew.id, ext.id], target)

    const after = useMew.getState().blocks
    const targetDays = new Set(Array.from({ length: 7 }, (_, i) => addDaysKey(target, i)))
    const inTarget = (title: string) =>
      after.some(
        (b) =>
          b.status === 'open' && targetDays.has(b.dayKey) && b.title.split('—')[0].trim() === title
      )

    expect(inTarget('Roadmap draft')).toBe(true) // the selected flexible block rolled
    expect(inTarget('Product sync')).toBe(false) // external refused — never moved
    expect(inTarget('Q3 deck')).toBe(false) // a mew is history, refused
    expect(inTarget('Gym')).toBe(false) // not selected — stays put
    // the external event itself never moved
    expect(after.find((b) => b.id === ext.id)?.dayKey).toBe('2026-06-10')

    // it went THROUGH the executor: a plan tool card records the roll
    expect(chat().some((m) => m.role === 'tool' && m.tool?.name === 'plan')).toBe(true)
    // positive voice: the confirmation celebrates, never shames
    const confirm = chat().find((m) => /Rolled forward/.test(m.body))
    expect(confirm).toBeTruthy()
    expect(confirm!.body).not.toMatch(/\b(missed|failed|behind|overdue|streak|broke|broken)\b/i)
  })

  it('roll-forward refuses to move anything when nothing selectable is passed', async () => {
    await fresh(FRI(10))
    const target = addDaysKey(weekKey(FRI(10)), 7)
    const mew = blk({ title: 'Q3 deck', dayKey: '2026-06-08', status: 'done' })
    const ext = blk({ title: 'Sync', dayKey: '2026-06-10', external: { calId: 'c', eventId: 'e' } })
    useMew.setState({ blocks: [mew, ext] })
    const before = useMew.getState().blocks.length
    useMew.getState().rollForward([mew.id, ext.id, 'ghost-id'], target) // all illegitimate
    expect(useMew.getState().blocks).toHaveLength(before) // nothing placed, nothing moved
  })

  it('offers the weekly review once per ISO week, only from Friday evening (deduped)', async () => {
    await fresh(FRI(10))
    useMew.setState({
      blocks: [
        blk({ title: 'Q3 deck', dayKey: '2026-06-08', status: 'done' }),
        blk({ title: 'Roadmap draft', dayKey: '2026-06-10', status: 'open' }),
      ],
    })
    const offers = () => chat().filter((m) => m.nudgeType === 'weekly-review')

    await at(FRI(10)) // Friday morning, before the wrap → silent
    expect(offers()).toHaveLength(0)

    await at(FRI(17, 35)) // Friday evening → the offer fires, exactly once
    expect(offers()).toHaveLength(1)

    await at(FRI(18))
    await at(FRI(19, 30)) // re-ticks add nothing — once per ISO week
    expect(offers()).toHaveLength(1)

    // positive voice + it opens the review, it doesn't roll anything itself
    expect(offers()[0].body).not.toMatch(/\b(missed|failed|behind|overdue|streak|broke|broken)\b/i)
    const openAction = offers()[0].actions?.find((a) => a.id === 'open')
    expect(openAction).toBeTruthy()
    act(offers()[0], 'open')
    expect(useMew.getState().weeklyReviewOpen).toBe(true)
  })
})

/* ── task 221: quiet hours hold the offers a tick makes ─────────────────
   Settings says of quiet hours: "Queued nudges wait for morning." The learn,
   weekly-review, week-scaffold and inbox offers are nudges a tick posts, and
   they wait as the rest do: found inside quiet hours, none posts then, and
   each is offered once after they end, true for the week as it is then. */
describe('task 221: quiet hours hold the offers a tick makes', () => {
  const WED = (h: number, m = 0) => new Date(2026, 5, 10, h, m)
  const FRI = (h: number, m = 0) => new Date(2026, 5, 12, h, m)
  const SAT = (h: number, m = 0) => new Date(2026, 5, 13, h, m)
  /* three past mornings on "the deck": the learn pass's candidate */
  const deckHistory = (): MemoryEvent[] =>
    [1, 2, 3].map((d): MemoryEvent => ({
      id: uid(),
      ts: TUE(9, 0).getTime() - d * 86_400_000,
      kind: 'completed',
      dayKey: addDaysKey(dayKey(TUE(9, 40)), -d),
      title: 'the deck',
      tag: 'work',
      plannedMin: 90,
      startMin: 9 * 60,
      endMin: 10 * 60 + 30,
      deep: true,
      attention: 'focus',
    }))
  const RHYTHM: LearnedRule = {
    match: 'weekly review',
    tag: 'work',
    durationMin: 60,
    window: 'afternoon',
  }

  it('a learn offer found inside quiet hours waits, and is offered once when they end', async () => {
    await fresh(TUE(19, 0))
    useMew.setState({ memory: deckHistory() })
    await at(TUE(19, 1))
    await at(TUE(23, 0))
    expect(nudges('learn-offer')).toEqual([])
    await at(WED(8, 31))
    expect(nudges('learn-offer')).toHaveLength(1)
    await at(WED(9, 0))
    expect(nudges('learn-offer')).toHaveLength(1)
  })

  it('outside quiet hours, a learn offer posts at the tick that finds it, as before', async () => {
    await fresh(TUE(9, 40))
    useMew.setState({ memory: deckHistory() })
    await at(TUE(9, 41))
    expect(nudges('learn-offer')).toHaveLength(1)
  })

  /** Friday 10:00, before the wrap: a week with a done block and an open
      one, in the store and on disk */
  const reviewWeek = async () => {
    await fresh(FRI(10))
    const day = (over: Partial<Block>): Block => ({
      id: uid(),
      title: 'x',
      tag: 'work',
      dayKey: '2026-06-08',
      startMin: 9 * 60,
      endMin: 10 * 60,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
      ...over,
    })
    const blocks = [
      day({ title: 'Q3 deck', status: 'done' }),
      day({ title: 'Roadmap draft', dayKey: '2026-06-10' }),
    ]
    for (const b of blocks) fakeDb.blocks.set(b.id, b)
    useMew.setState({ blocks: [...useMew.getState().blocks, ...blocks] })
  }
  /** the same storage, a fresh window */
  const restartAt = async (d: Date) => {
    vi.setSystemTime(d)
    useMew.setState(
      { ...pristine, lastTickDay: dayKey(d), nowMs: d.getTime(), lastActivityMs: d.getTime() },
      true
    )
    await useMew.getState().hydrate()
  }

  it("the weekly review, due on a Friday evening inside quiet hours, waits for Saturday's morning and is offered once", async () => {
    await reviewWeek()
    await at(FRI(19, 0))
    await at(FRI(22, 0))
    expect(nudges('weekly-review')).toEqual([])
    await at(SAT(8, 31))
    expect(nudges('weekly-review')).toHaveLength(1)
    await at(SAT(9, 0))
    expect(nudges('weekly-review')).toHaveLength(1)
  })

  it('a weekly review held from a Friday evening outlives a restart before the morning: it is offered once on Saturday', async () => {
    await reviewWeek()
    await at(FRI(19, 0))
    await restartAt(FRI(23, 0))
    await at(FRI(23, 1))
    expect(nudges('weekly-review')).toEqual([])
    await at(SAT(8, 31))
    expect(nudges('weekly-review')).toHaveLength(1)
    await at(SAT(9, 0))
    expect(nudges('weekly-review')).toHaveLength(1)
  })

  /** the review's held mark, in the store and on disk */
  const heldMark = () => [
    (useMew.getState().engine.lastFired as Record<string, unknown>)['review-held'],
    (fakeDb.settings?.nudgeLastFired as Record<string, unknown> | undefined)?.['review-held'],
  ]

  it('a hold that runs into the next week makes none, and its mark is gone', async () => {
    await reviewWeek()
    await at(FRI(19, 0))
    await at(new Date(2026, 5, 15, 8, 31)) // Monday: MEW was asleep all weekend
    await at(new Date(2026, 5, 15, 9, 0))
    expect(nudges('weekly-review')).toEqual([])
    expect(heldMark()).toEqual([undefined, undefined])
  })

  it('no double: a review made after a hold is not made again that week, across a restart', async () => {
    await reviewWeek()
    await at(FRI(19, 0))
    await at(SAT(8, 31))
    expect(nudges('weekly-review')).toHaveLength(1)
    expect(heldMark()).toEqual([undefined, undefined])
    await restartAt(SAT(12, 0))
    await at(SAT(12, 1))
    await at(new Date(2026, 5, 14, 10, 0)) // Sunday
    expect(nudges('weekly-review')).toHaveLength(1)
  })

  it('the week-scaffold offer found inside quiet hours waits for the morning', async () => {
    await fresh(TUE(19, 0))
    useMew.getState().confirmTaskRule(RHYTHM)
    await at(TUE(19, 1))
    expect(nudges('scaffold-week')).toEqual([])
    await at(WED(8, 31))
    expect(nudges('scaffold-week')).toHaveLength(1)
  })

  it('an inbox offer found inside quiet hours waits, and is offered once in the morning', async () => {
    await fresh(TUE(19, 0))
    useMew.getState().capture('call the bank')
    await at(TUE(19, 1))
    expect(nudges('inbox-offer')).toEqual([])
    await at(WED(8, 31))
    expect(nudges('inbox-offer')).toHaveLength(1)
  })

  it('an inbox item placed overnight is not offered in the morning: an offer gone stale is never made', async () => {
    await fresh(TUE(19, 0))
    const { item } = useMew.getState().capture('call the bank')
    await at(TUE(19, 1))
    const offer = useMew
      .getState()
      .inboxOffers()
      .find((o) => o.itemId === item!.id)!
    expect(useMew.getState().placeFromInbox(item!.id, offer)).toBe(true)
    await at(WED(8, 31))
    expect(nudges('inbox-offer')).toEqual([])
  })
})

/* ── quick-capture inbox (#348) ───────────────────────────────────────
   The inbox holds intents that hold NO time; gbrain OFFERS a fitting slot the
   owner confirms; placement routes through the executor — never auto-scheduled.
   Driven through the REAL store on the keyless floor. */
describe('quick-capture inbox (#348)', () => {
  it('capture adds a WAITING item that holds no grid time (no auto-schedule)', async () => {
    await fresh(TUE(9, 40))
    const blocksBefore = useMew.getState().blocks.length
    const res = useMew.getState().capture('call the bank')
    expect(res.kind).toBe('open')
    const item = useMew.getState().captures.find((c) => c.title === 'call the bank')!
    expect(item.status).toBe('open')
    // holds NO time: the week is untouched — no block, no slot consumed
    expect(useMew.getState().blocks.length).toBe(blocksBefore)
    expect(useMew.getState().blocks.some((b) => b.title === 'call the bank')).toBe(false)
  })

  it('a fitting slot triggers an OFFER the owner confirms → the executor places it', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().capture('call the bank')
    const blocksBefore = useMew.getState().blocks.length
    // gbrain OFFERS — a nudge with confirm/dismiss chips, NOT a placement
    useMew.getState().offerNextInboxPlacement()
    const offer = lastNudge('inbox-offer')!
    expect(offer).toBeTruthy()
    expect(offer.actions?.map((a) => a.id)).toEqual(['place', 'notnow'])
    // the offer alone schedules NOTHING (human-in-the-loop, never auto)
    expect(useMew.getState().blocks.length).toBe(blocksBefore)
    // the owner CONFIRMS → the executor places it, and the item becomes a block
    act(offer, 'place')
    expect(useMew.getState().blocks.length).toBe(blocksBefore + 1)
    const placed = useMew.getState().captures.find((c) => c.title === 'call the bank')!
    expect(placed.status).toBe('placed')
    expect(placed.placedBlockId).toBeTruthy()
    expect(useMew.getState().blocks.some((b) => b.id === placed.placedBlockId)).toBe(true)
  })

  it('placeFromInbox routes through the executor, sized by the duration hint', async () => {
    await fresh(TUE(9, 40))
    const res = useMew.getState().capture('email the printer repair', { durationMin: 45 })
    const id = res.item!.id
    const offer = useMew
      .getState()
      .inboxOffers()
      .find((o) => o.itemId === id)!
    expect(offer.durationMin).toBe(45)
    const ok = useMew.getState().placeFromInbox(id, offer)
    expect(ok).toBe(true)
    const placed = useMew.getState().captures.find((c) => c.id === id)!
    expect(placed.status).toBe('placed')
    const block = useMew.getState().blocks.find((b) => b.id === placed.placedBlockId)!
    expect(block.endMin - block.startMin).toBe(45)
  })

  it('“not now” keeps the item WAITING and dedupes the offer for the day', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().capture('call the bank')
    useMew.getState().offerNextInboxPlacement()
    const offer = lastNudge('inbox-offer')!
    act(offer, 'notnow')
    const item = useMew.getState().captures.find((c) => c.title === 'call the bank')!
    expect(item.status).toBe('open') // still waiting — the intent is never lost
    expect(item.lastOfferedDay).toBe(dayKey(TUE(9, 40)))
    const before = nudges('inbox-offer').length
    // a second pass the same day offers nothing new (offer-once per item/day)
    useMew.getState().offerNextInboxPlacement()
    expect(nudges('inbox-offer').length).toBe(before)
  })

  it('captures persist across a reload (local-first, keyless)', async () => {
    await fresh(TUE(9, 40))
    useMew.getState().capture('water the plants', { tag: 'private' })
    await settle()
    // reload: drop in-memory captures, re-hydrate from on-device storage
    useMew.setState({ captures: [] })
    await useMew.getState().hydrate()
    const item = useMew.getState().captures.find((c) => c.title === 'water the plants')
    expect(item).toBeTruthy()
    expect(item!.status).toBe('open')
    expect(item!.tag).toBe('private')
  })

  it('capture + the offer work with NO key (the keyless floor)', async () => {
    await fresh(TUE(9, 40))
    expect(useMew.getState().settings.anthropicKey).toBe('') // no key, no brain
    useMew.getState().capture('call the bank')
    useMew.getState().offerNextInboxPlacement()
    expect(lastNudge('inbox-offer')).toBeTruthy()
  })

  it('captures via chat lead-ins — “add X to my list” / “remind me to X”', async () => {
    await fresh(TUE(9, 40))
    const blocksBefore = useMew.getState().blocks.length
    await say('add milk to my list')
    await settle()
    await say('remind me to call the plumber')
    await settle()
    const titles = useMew.getState().captures.map((c) => c.title)
    expect(titles).toContain('milk')
    expect(titles).toContain('call the plumber')
    // chat capture also holds no time — nothing landed on the grid
    expect(useMew.getState().blocks.length).toBe(blocksBefore)
  })
})
