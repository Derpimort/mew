/* The desktop shell's side of the desktop adapter (PERF 6): the Tauri calls
   behind adapters/desktop.ts, in their own chunk. desktop.ts loads it only
   inside the shell, so the web's first load carries none of it. The shell
   exposes its API on `window.__TAURI__` (withGlobalTauri), so the web bundle
   carries zero @tauri-apps packages in its module graph. Backup writes are
   silent-but-logged — the backup must never block the week. */

import { logger } from './logger'
import type { Caller, McpHttpRequest, McpHttpResponse } from './mcp/server'
import { browserUrl } from '../domain/links'
import {
  CHATGPT_USAGE_URL,
  CLAUDE_SETUP_URL,
  isTauri,
  OAUTH_PORTS,
  SNAPSHOT_FILE,
  type Snapshot,
} from './desktop'
import { OAUTH_RESPONSE_HTML } from './oauthLandingPage'
import { publishSignInLink, shareableLink } from './signInLink'

const log = logger.withContext('desktop')

interface TauriFs {
  mkdir(path: string, opts: { baseDir: number; recursive?: boolean }): Promise<void>
  writeTextFile(
    path: string,
    contents: string,
    opts: { baseDir: number; mode?: number }
  ): Promise<void>
  readTextFile(path: string, opts: { baseDir: number }): Promise<string>
  readDir(path: string, opts: { baseDir: number }): Promise<{ name: string }[]>
  remove(path: string, opts: { baseDir: number }): Promise<void>
  rename(
    oldPath: string,
    newPath: string,
    opts: { oldPathBaseDir: number; newPathBaseDir: number }
  ): Promise<void>
}

/* SEC 2: every copy MEW writes to Documents/MEW is the owner's alone to
   read: the fs plugin opens a new file with this mode on unix (Windows
   ignores it). A file already there keeps the mode it has, so each copy is
   written as a new temp file and renamed into place (writeWhole, below). */
const PRIVATE = { mode: 0o600 } as const

interface TauriApi {
  fs: TauriFs
  path: {
    BaseDirectory: { Document: number }
    documentDir(): Promise<string>
    join(...parts: string[]): Promise<string>
  }
  opener: { openPath(path: string): Promise<void>; openUrl(url: string): Promise<void> }
  window: {
    getCurrentWindow(): {
      onCloseRequested(
        cb: (e: { preventDefault(): void }) => void | Promise<void>
      ): Promise<unknown>
    }
  }
  core: { invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> }
  /* the app namespace (core:app:default grants its read-only calls) */
  app?: { getVersion(): Promise<string> }
  event: { listen<T>(name: string, cb: (e: { payload: T }) => void): Promise<() => void> }
}

const api = (): TauriApi | null =>
  isTauri() ? ((window as unknown as { __TAURI__?: TauriApi }).__TAURI__ ?? null) : null

const DIR = 'MEW'
const LATEST = `${DIR}/mew-backup.json`
const KEEP = 14
const DATED = /^mew-backup-(\d{4}-\d{2}-\d{2})\.json$/
/* DS-1: the files a restore offer may read: mew-backup.json, or a copy kept
   from it (task 109: or a held copy). A name from settings is checked here,
   so it never reaches outside the folder */
const OFFERABLE = /^mew-backup(-(kept|held)-\d{4}-\d{2}-\d{2}(-\d+)?)?\.json$/
/* Task 109: the copies a reload's line keeps while this device refuses its
   writes and the close journal too. No backup writes one, and the rotation
   below prunes only mew-backup-<day>.json */
const HELD = /^mew-backup-held-(\d{4}-\d{2}-\d{2})(?:-(\d+))?\.json$/

/* DATA-SAFETY m2: every copy MEW writes to Documents/MEW goes to a temp file
   first and is renamed over its name, so a write cut off partway leaves the
   copy before it whole. The temp file is made new each time with mode 0600,
   the owner's alone to read on unix (Windows ignores the mode), so a copy an
   older MEW left readable by others is the owner's alone after its next
   write. */
async function writeWhole(t: TauriApi, path: string, json: string): Promise<void> {
  const baseDir = t.path.BaseDirectory.Document
  const temp = `${path}.tmp`
  /* a temp file a cut write left: gone first, so the new one takes the mode */
  await t.fs.remove(temp, { baseDir }).catch(() => {})
  await t.fs.writeTextFile(temp, json, { baseDir, ...PRIVATE })
  await t.fs.rename(temp, path, { oldPathBaseDir: baseDir, newPathBaseDir: baseDir })
}

/* DS-1 ruling 7, and round 2 (R2): the dated copy this run writes while
   mew-backup.json is held, by day. Today's dated name when it is free; when
   a copy of that name is there already (a same-day reinstall), the next
   free one (-2, -3, …). That one is rewritten whole for the rest of the day,
   so MEW never writes over a dated copy it did not write, and the week
   always reaches the disk. */
let held: { day: string; file: string } | null = null
const LATEST_NAME = 'mew-backup.json'

/* local calendar date — backups rotate on the user's day, not UTC's */
const localDay = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Latest snapshot + a dated rotation, pruned to the newest KEEP days. true
    once it is on disk, false when a write failed (logged; the next change
    tries again), null in a plain browser.

    `dated: false` (PERF 11): the latest snapshot alone. The store writes the
    dated copy with its first backup of each local day, and the rest of that
    day's backups keep mew-backup.json current, so the folder is read and
    pruned once a day too.

    `datedOnly` (DS-1 ruling 7): while mew-backup.json is held as it is,
    today's dated copy alone, so backups keep going; it answers with the file
    name it wrote. It never replaces a dated copy this run did not write:
    when the owner's own from earlier today is there, the week goes to the
    next free dated name (-2, -3, …), rewritten whole for the rest of the day
    (round 2, R2). `own` is the name this profile wrote at an earlier start
    that day, kept by the store with the hold, so a restart rewrites that
    one. Nothing is pruned: the dated copies from before the hold are the
    owner's way back. */
export async function writeBackup(
  json: string,
  opts: { datedOnly?: boolean; own?: string; dated?: boolean } = {}
): Promise<boolean | string | null> {
  const t = api()
  if (!t) return null
  try {
    const baseDir = t.path.BaseDirectory.Document
    await t.fs.mkdir(DIR, { baseDir, recursive: true })
    const day = localDay()
    const dated = `mew-backup-${day}.json`
    if (opts.datedOnly) {
      if (held?.day !== day) {
        /* `own`: the dated copy this profile wrote at an earlier start today
           (the store keeps it with the hold), so a restart rewrites it */
        const ownToday =
          !!opts.own && new RegExp(`^mew-backup-${day}(-\\d+)?\\.json$`).test(opts.own)
        const names = new Set((await t.fs.readDir(DIR, { baseDir })).map((e) => e.name))
        let file = ownToday ? opts.own! : dated
        if (!ownToday) for (let n = 2; names.has(file); n++) file = `mew-backup-${day}-${n}.json`
        held = { day, file }
      }
      await writeWhole(t, `${DIR}/${held.file}`, json)
      return held.file
    }
    await writeWhole(t, LATEST, json)
    if (opts.dated === false) return true
    await writeWhole(t, `${DIR}/${dated}`, json)
    const entries = await t.fs.readDir(DIR, { baseDir })
    const rotation = entries
      .map((e) => e.name)
      .filter((n) => DATED.test(n))
      .sort() // ISO dates sort chronologically
    for (const stale of rotation.slice(0, Math.max(0, rotation.length - KEEP))) {
      await t.fs.remove(`${DIR}/${stale}`, { baseDir })
    }
    return true
  } catch (err) {
    log.warn('backup/write', { note: 'will retry on the next change' }, err)
    return false
  }
}

/** MEMORY S6: the copy kept from before the brain became where memory is
    kept. Undated, so the rotation above never prunes it. */
const BEFORE_BRAIN = `${DIR}/mew-backup-before-brain.json`

/** Keep the local copy as it is before memory moves into the brain. The
    first one written is the one kept: a later move (another brain, or a move
    picked up again) leaves it as it is. A copy that does not read as one
    whole backup (a write cut off partway, m1) is written again. true once it
    is on disk, false when it could not be written, null in a plain browser
    (no disk to keep it on). */
export async function writeSafetyBackup(json: () => Promise<string>): Promise<boolean | null> {
  const t = api()
  if (!t) return null
  const baseDir = t.path.BaseDirectory.Document
  try {
    const kept: unknown = JSON.parse(await t.fs.readTextFile(BEFORE_BRAIN, { baseDir }))
    if (kept && typeof kept === 'object') return true
  } catch {
    /* not there yet, or not whole: write it */
  }
  try {
    await t.fs.mkdir(DIR, { baseDir, recursive: true })
    await writeWhole(t, BEFORE_BRAIN, await json())
    return true
  } catch (err) {
    log.warn('backup/before-brain', { note: 'the move waits for this copy' }, err)
    return false
  }
}

/** MEMORY S6b: keep the copy from before a restore (or a put-back), in
    place of the last one (desktop.ts names the two files), written whole
    (writeWhole). true once it is on disk, false when it could not be
    written, null in a plain browser (no disk: the store keeps it in memory
    instead). */
export async function writeRestoreSnapshot(
  json: string,
  which: Snapshot = 'restore'
): Promise<boolean | null> {
  const t = api()
  if (!t) return null
  try {
    const baseDir = t.path.BaseDirectory.Document
    await t.fs.mkdir(DIR, { baseDir, recursive: true })
    /* forward join J2: the only way back from a restore is written whole,
       through a temp file renamed into place, so a write cut off partway
       (the second one after the import too) leaves the copy before it, and
       one an older MEW left readable by others is the owner's alone */
    await writeWhole(t, `${DIR}/${SNAPSHOT_FILE[which]}`, json)
    return true
  } catch (err) {
    log.warn(`backup/before-${which}`, { note: 'the copy is kept in memory until a reload' }, err)
    return false
  }
}

/** The copy from before the last restore (or put-back), or null when there
    is none (or no disk). Task 141: a copy that is there and does not open
    (a mode change, a file another process holds, a cloud-only file while
    offline) rejects, so the way back it holds stays offered and is read
    again; null is only a copy the folder lists without. */
export async function readRestoreSnapshot(which: Snapshot = 'restore'): Promise<string | null> {
  const t = api()
  if (!t) return null
  try {
    return await t.fs.readTextFile(`${DIR}/${SNAPSHOT_FILE[which]}`, {
      baseDir: t.path.BaseDirectory.Document,
    })
  } catch (err) {
    if (await copyGone(t, SNAPSHOT_FILE[which])) return null
    throw err
  }
}

/** Whether `file` is gone from Documents/MEW: the folder lists without it.
    A folder that does not list is made again (every backup write makes it
    too) and listed once more, so one that is gone lists empty; one that is
    there and does not list keeps the copy as there. */
async function copyGone(t: TauriApi, file: string): Promise<boolean> {
  const baseDir = t.path.BaseDirectory.Document
  const without = async () =>
    !(await t.fs.readDir(DIR, { baseDir })).some((entry) => entry.name === file)
  try {
    return await without()
  } catch {
    try {
      await t.fs.mkdir(DIR, { baseDir, recursive: true })
      return await without()
    } catch {
      return false
    }
  }
}

/* Task 274: a kept name is picked and taken in one line. keepBackup and
   endHeldCopy each list the folder, pick the next free
   mew-backup-kept-<day>[-n].json, then write or rename to it: two at once
   would pick one name, and the second rename would replace the first copy.
   Each keep starts once the one before it has ended, however it ended. */
let keptLine: Promise<unknown> = Promise.resolve()
function inKeptLine<T>(keep: () => Promise<T>): Promise<T> {
  const turn = keptLine.then(keep)
  keptLine = turn.catch(() => {})
  return turn
}

/** DS-1: the backup a declined restore offer named, kept as
    mew-backup-kept-<day>.json (a second one that day takes -2, -3, …). The
    rotation above only prunes mew-backup-<day>.json, so it never reaches
    these. The display path once the copy is on disk, null when it could not
    be written (in a plain browser too). */
export async function keepBackup(json: string): Promise<string | null> {
  const t = api()
  if (!t) return null
  const baseDir = t.path.BaseDirectory.Document
  return inKeptLine(async () => {
    try {
      await t.fs.mkdir(DIR, { baseDir, recursive: true })
      const names = new Set((await t.fs.readDir(DIR, { baseDir })).map((e) => e.name))
      const day = localDay()
      let name = `mew-backup-kept-${day}.json`
      for (let n = 2; names.has(name); n++) name = `mew-backup-kept-${day}-${n}.json`
      await writeWhole(t, `${DIR}/${name}`, json)
      return `Documents/${DIR}/${name}`
    } catch (err) {
      log.warn(
        'backup/keep',
        { note: 'the earlier backup stays as it is until a copy is kept' },
        err
      )
      return null
    }
  })
}

/** The names in Documents/MEW. */
const namesIn = async (t: TauriApi): Promise<Set<string>> =>
  new Set((await t.fs.readDir(DIR, { baseDir: t.path.BaseDirectory.Document })).map((e) => e.name))

/** The next free name in `names`: `<stem>.json`, then `<stem>-2.json`, … */
function freeName(names: Set<string>, stem: string): string {
  let name = `${stem}.json`
  for (let n = 2; names.has(name); n++) name = `${stem}-${n}.json`
  return name
}

/** Task 109: the copy a reload's line keeps while this device refuses its
    writes and the close journal too, as mew-backup-held-<day>.json (a second
    that day takes -2, -3, …), written whole. `own`, the name the line's copy
    has already, is written over. Each start offers every held copy back,
    the newest first by when it was written, until it is answered
    (endHeldCopy). The name written, or null when none could be
    (in a plain browser too). */
export async function keepHeldCopy(json: string, own?: string): Promise<string | null> {
  const t = api()
  if (!t) return null
  try {
    await t.fs.mkdir(DIR, { baseDir: t.path.BaseDirectory.Document, recursive: true })
    const name =
      own && HELD.test(own) ? own : freeName(await namesIn(t), `mew-backup-held-${localDay()}`)
    await writeWhole(t, `${DIR}/${name}`, json)
    return name
  } catch (err) {
    log.warn('backup/held', { note: 'the line offers a download in its place' }, err)
    return null
  }
}

/** Task 109: the held copies in the folder, oldest first (by day, then by
    number). A folder that does not read lists none, and the next start
    reads it again. */
export async function heldCopies(): Promise<string[]> {
  const t = api()
  if (!t) return []
  const order = (name: string) => {
    const [, day, n] = HELD.exec(name)!
    return `${day}/${String(Number(n ?? 1)).padStart(6, '0')}`
  }
  try {
    return [...(await namesIn(t))]
      .filter((name) => HELD.test(name))
      .sort((a, b) => order(a).localeCompare(order(b)))
  } catch {
    return []
  }
}

/** Task 109: a held copy answered, renamed to the next free
    mew-backup-kept-<its day>.json, which no start offers. The kept name, or
    null when the copy stays as it is (and the next start offers it again). */
export async function endHeldCopy(file: string): Promise<string | null> {
  const t = api()
  const day = HELD.exec(file)?.[1]
  if (!t || !day) return null
  const baseDir = t.path.BaseDirectory.Document
  return inKeptLine(async () => {
    try {
      const name = freeName(await namesIn(t), `mew-backup-kept-${day}`)
      await t.fs.rename(`${DIR}/${file}`, `${DIR}/${name}`, {
        oldPathBaseDir: baseDir,
        newPathBaseDir: baseDir,
      })
      return name
    } catch (err) {
      log.warn('backup/held', { note: 'offered again at the next start' }, err)
      return null
    }
  })
}

/** DS-1: whether mew-backup.json (or the kept copy named) is on disk. When
    the folder cannot be read the answer is yes, so a caller that keeps an
    existing backup keeps it. */
export async function hasBackup(file: string = LATEST_NAME): Promise<boolean> {
  const t = api()
  if (!t || !OFFERABLE.test(file)) return false
  try {
    const entries = await t.fs.readDir(DIR, { baseDir: t.path.BaseDirectory.Document })
    return entries.some((e) => e.name === file)
  } catch {
    return true
  }
}

/** mew-backup.json, or the kept copy named; null when it does not read. */
export async function readBackup(file: string = LATEST_NAME): Promise<string | null> {
  const t = api()
  if (!t || !OFFERABLE.test(file)) return null
  try {
    return await t.fs.readTextFile(`${DIR}/${file}`, { baseDir: t.path.BaseDirectory.Document })
  } catch {
    return null
  }
}

/** Date of the newest rotation — what "found a backup from <date>" says. */
export async function latestBackupDate(): Promise<string | null> {
  const t = api()
  if (!t) return null
  try {
    const entries = await t.fs.readDir(DIR, { baseDir: t.path.BaseDirectory.Document })
    const dates = entries
      .map((e) => DATED.exec(e.name)?.[1])
      .filter((d): d is string => !!d)
      .sort()
    return dates[dates.length - 1] ?? null
  } catch {
    return null
  }
}

/** Task 307: a copy the owner asked for, as the shell wrote it. */
export interface SavedCopy {
  /** its name in the folder: mew-backup-<day>.json, or "… (2).json" and on
      when that name is taken, as the shell never writes over a file */
  file: string
  /** the folder as stored text names it: "Downloads", or "Documents/MEW"
      on a computer with no Downloads folder */
  folder: string
  /** the whole path, which carries the system user's name: for the
      confirmation while it is on screen, never a chat line, a backup or a log */
  path: string
}

/** Task 307: the shell writes `json` as a new file (save_backup_copy in the
    shell's lib.rs, mew_agent::save_copy). Rejects with the shell's reason, in
    words that name no path. */
export async function saveBackupCopy(name: string, json: string): Promise<SavedCopy> {
  const t = api()
  if (!t) throw new Error('a copy the shell writes needs the desktop app')
  return t.core.invoke<SavedCopy>('save_backup_copy', { name, json })
}

/** Task 307: "show in folder": the shell opens the folder with the copy
    selected, for a copy it saved under `file` since MEW started. Rejects for
    any other name. */
export async function revealSavedCopy(file: string): Promise<void> {
  const t = api()
  if (!t) throw new Error('showing a copy needs the desktop app')
  await t.core.invoke('reveal_saved_copy', { file })
}

export async function openBackupFolder(): Promise<void> {
  const t = api()
  if (!t) return
  try {
    await t.opener.openPath(await t.path.join(await t.path.documentDir(), DIR))
  } catch (err) {
    log.warn('backup/open-folder', {}, err)
  }
}

/** Close = hide-to-tray (#283): the shell intercepts CloseRequested and hides
    the window, so the process (and this webview) lives on — quit is the tray
    menu's job. The close is claimed FIRST, unconditionally: the guest wrapper
    destroys the window whenever a handler returns unclaimed, which would tear
    down what the shell just hid. Then a dirty backup flushes in the
    background — the snapshot lands at the "I closed it" moment instead of
    waiting out the 30s coalescer under a hidden window's throttled timers.
    A real exit (the tray's quit, the macOS app menu's Quit, an update's
    install) asks for every registered flush through mew://flush-backup
    before the shell stops the brain (task 188). ONE listener answers that
    ask, however many flushes registered (the backup, the brain outbox): it
    runs each one that has work (dirty, or a write still under way) and
    sends the one answer, `backup_flushed`, after the last of them settles,
    at once when none has work. The first answer lets the exit go on, so a
    second answerer would cut the slower write (B1). The shell waits 3
    seconds at most. Task 276: the exit offers each flush WRITES_SHARE ms
    of them for writes still on their way. The store's takes it, and its
    held copy and backup have the rest; the brain outbox's flush takes no
    share, and the answer waits for it. Past the share the 3 s is the
    shell's cut (the temp file keeps the last backup whole). The window's
    close sets no bound (the app lives on). */
type ExitFlush = { isDirty: () => boolean; flush: (writesWithin?: number) => Promise<void> }
/** Task 276: the first half of the shell's 3 s (FLUSH_WAIT in the shell's
    lib.rs), for a write still on its way: the held copy (rows held or
    sent), the backup's export and its write through the temp file have
    the second half */
const WRITES_SHARE = 1_500
/* the flushes an exit asks for, kept with the shell they listen on (one
   shell per app; a test's fake shell starts a list of its own) */
let exitAsk: { shell: TauriApi; flushes: ExitFlush[] } | null = null

function answerExit(t: TauriApi, flushes: readonly ExitFlush[]): void {
  const answer = () => {
    t.core.invoke('backup_flushed').catch((err) => log.warn('backup/exit-answer', {}, err))
  }
  const due = flushes.filter((f) => f.isDirty())
  if (!due.length) {
    answer()
    return
  }
  /* each runs now; a sync throw becomes that flush's rejection */
  void Promise.allSettled(due.map((f) => (async () => f.flush(WRITES_SHARE))())).then((results) => {
    for (const r of results) {
      if (r.status === 'rejected') log.warn('backup/exit-time', {}, r.reason)
    }
    answer()
  })
}

export function registerCloseFlush(
  isDirty: () => boolean,
  flush: (writesWithin?: number) => Promise<void>
): void {
  const t = api()
  if (!t) return
  try {
    const w = t.window.getCurrentWindow()
    void w.onCloseRequested((e) => {
      e.preventDefault()
      if (!isDirty()) return
      flush().catch((err) => log.warn('backup/close-time', {}, err))
    })
  } catch (err) {
    log.warn('close-hook/unavailable', {}, err)
  }
  const ask = exitAsk && exitAsk.shell === t ? exitAsk : listenForExit(t)
  ask.flushes.push({ isDirty, flush })
}

/** The one exit listener on this shell, with the list it answers for. */
function listenForExit(t: TauriApi): { shell: TauriApi; flushes: ExitFlush[] } {
  const ask = { shell: t, flushes: [] as ExitFlush[] }
  exitAsk = ask
  void t.event.listen('mew://flush-backup', () => answerExit(t, ask.flushes))
  return ask
}

/** Raise the MEW window — show if hidden, unminimize, focus — for a
    notification click that must land back on the week. The window ops live
    behind one shell command (`focus_main_window`), so the webview needs no
    core:window capability grants. Outside the shell, or if the shell
    refuses, this quietly does nothing: the nudge still lives in chat. */
export async function focusMainWindow(): Promise<void> {
  const t = api()
  if (!t) return
  try {
    await t.core.invoke('focus_main_window')
  } catch (err) {
    log.warn('focus/unavailable', {}, err)
  }
}

/* ── OAuth loopback (Google blocks sign-in inside embedded webviews) ──── */

/** The state a loopback hit carries: from its query, or from a fragment (the
    landing page re-posts a fragment as a query). Null when it carries none. */
export function loopbackState(url: string): string | null {
  try {
    const u = new URL(url)
    return u.searchParams.get('state') ?? new URLSearchParams(u.hash.slice(1)).get('state')
  } catch {
    return null
  }
}

/** Run an OAuth round-trip through the system browser: start the loopback,
    open the auth URL built for the bound port, resolve with the redirect URL
    that carries the response. Times out rather than hang the Settings flow.
    `state` is the value the auth URL sends: only a hit that brings it back
    settles the sign-in (SEC 4). Any other hit on the loopback port (a local
    process posting ?error=x, a page with another state) gets the landing page
    and changes nothing.
    Task 296: the link opened is the built one as one fully percent-encoded
    line, and the same link is on offer to copy ("copy the sign-in link",
    signInLink.ts) for exactly as long as the loopback listens: a browser or
    profile other than the default one finishes the sign-in through this same
    loopback, with this same state. The offer ends with the wait. */
export async function oauthLoopback(
  state: string,
  buildAuthUrl: (port: number) => string | Promise<string>,
  timeoutMs = 120_000
): Promise<string> {
  const t = api()
  if (!t) throw new Error('sign-in via the system browser needs the desktop shell')
  /* SEC 4: the state is what settles the flow, so each sign-in brings its own */
  if (!state) throw new Error('sign-in via the system browser needs its own state')
  const port = await t.core.invoke<number>('plugin:oauth|start', {
    config: { ports: OAUTH_PORTS, response: OAUTH_RESPONSE_HTML },
  })
  const cleanups: Array<() => void> = []
  try {
    const redirect = new Promise<string>((resolve) => {
      void t.event
        .listen<string>('oauth://url', (e) => {
          const url = String(e.payload)
          /* first hit is the bare redirect (fragment stayed in the browser);
             only the re-posted, response-bearing URL with this sign-in's own
             state settles the flow (SEC 4). A hit the loopback could not read
             is answered by the plugin and changes nothing here either. */
          if (/[?&#](access_token|code|error)=/.test(url) && loopbackState(url) === state)
            resolve(url)
        })
        .then((un) => cleanups.push(un))
    })
    /* when the loopback stops listening: the copy offer's line names it */
    const until = Date.now() + timeoutMs
    const timeout = new Promise<never>((_, reject) => {
      const id = setTimeout(
        () =>
          reject(
            new Error(
              `sign-in timed out after ${Math.round(timeoutMs / 1000)}s — the browser tab may have been closed`
            )
          ),
        timeoutMs
      )
      cleanups.push(() => clearTimeout(id))
    })
    const link = shareableLink(await Promise.resolve(buildAuthUrl(port)))
    cleanups.push(publishSignInLink(link, until))
    await t.opener.openUrl(link)
    /* a settled redirect (token OR error) means the human is done in the
       browser — raise MEW so the leftover tab isn't their problem. Never on
       timeout: nobody came back. Best-effort per focusMainWindow's contract. */
    return await Promise.race([
      redirect.then(
        (url) => {
          void focusMainWindow()
          return url
        },
        (err: unknown) => {
          void focusMainWindow()
          throw err
        }
      ),
      timeout,
    ])
  } finally {
    for (const c of cleanups) c()
    void t.core.invoke('plugin:oauth|cancel', { port }).catch(() => {})
  }
}

/* ── managed brain sidecar (the shell spawns gbrain; MEW just listens) ── */

export interface BrainEndpoint {
  url: string
  token: string
}

/** The sidecar's current endpoint — null in a browser, before the first
    handshake completes, or after the shell gave up on restarts. */
export async function brainEndpoint(): Promise<BrainEndpoint | null> {
  const t = api()
  if (!t) return null
  try {
    return (await t.core.invoke<BrainEndpoint | null>('brain_endpoint')) ?? null
  } catch {
    return null
  }
}

/** Fires on every (re)spawn handshake — a restart means a new port+token. */
export function onBrainEndpoint(cb: (e: BrainEndpoint) => void): void {
  const t = api()
  if (!t) return
  void t.event.listen<BrainEndpoint>('mew://brain-endpoint', (e) => cb(e.payload))
}

/** Fires on the sidecar's lifecycle beats — "starting" on each spawn,
    "retrying" after a death, "unavailable" once the shell gives up (#249).
    Connected is not a beat: it arrives as the onBrainEndpoint handshake,
    which alone carries credentials. Payload stays a plain string so the
    webview needs no shared type with the shell. */
export function onBrainStatus(cb: (status: string) => void): void {
  const t = api()
  if (!t) return
  void t.event.listen<string>('mew://brain-status', (e) => cb(String(e.payload)))
}

/** The last beat the shell kept — pull side of onBrainStatus, for a webview
    that mounted after "starting" fired (React boots slower than the manager
    thread) or reloaded after the give-up, when no beat will ever re-fire.
    Null in a browser or before the shell's first beat. */
export async function brainStatus(): Promise<string | null> {
  const t = api()
  if (!t) return null
  try {
    return (await t.core.invoke<string>('brain_status')) || null
  } catch {
    return null
  }
}

/** Task 297: the running app's version, as the shell says it (the app
    namespace's getVersion, which reads tauri.conf.json's version). Null in a
    browser, or from a shell without that namespace. */
export async function shellVersion(): Promise<string | null> {
  const t = api()
  if (!t?.app) return null
  return (await t.app.getVersion()) || null
}

/* ── self-update (the shell stages, the human decides) ────────────────── */

/** Fires when the shell has an update downloaded and parked, with its version. */
export function onUpdateReady(cb: (version: string) => void): void {
  const t = api()
  if (!t) return
  void t.event.listen<string>('mew://update-ready', (e) => cb(String(e.payload)))
}

/** Hand the staged update to the installer. On Windows the installer takes over and MEW
    exits; on macOS and Linux the shell installs it, shuts MEW down as a quit does and starts
    it again. Either way MEW goes by design; an install that fails rejects with its words. */
export async function applyUpdate(): Promise<void> {
  const t = api()
  if (!t) throw new Error('updates need the desktop shell')
  await t.core.invoke('apply_update')
}

/* ── system tray (#283: the app you never open — it's already there) ──── */

/** What the tray icon's dot says at a glance — decided webview-side
    (domain/tray.ts) and pushed to the shell, never computed in Rust. */
export type TrayDot = 'focus' | 'rest' | 'idle'

/** Tray routes the shell can send. The webview owns every payload's
    semantics; the shell only raises the window for open/quick-capture. */
export type TrayAction = 'start-next' | 'done' | 'open' | 'quick-capture'

/** Fires on every tray remote-control: menu picks and the icon left-click
    (which the shell sends as quick-capture). No-op off the shell. */
export function onTrayAction(cb: (action: TrayAction) => void): void {
  const t = api()
  if (!t) return
  void t.event.listen<string>('mew://tray', (e) => cb(String(e.payload) as TrayAction))
}

/** Fires on the shell's 60s metronome. Webview timers can be throttled while
    the window is hidden/occluded (WebView2 especially), so anything that must
    keep a cadence through hide-to-tray — the 5-min-gated syncNow, block
    transitions — hangs off this, never off webview scheduler mercy. */
export function onShellTick(cb: () => void): void {
  const t = api()
  if (!t) return
  void t.event.listen('mew://tick', () => cb())
}

/** The shell's words for a release the OS refused (mew-agent
    release_refused): the key MEW holds stays bound. */
const RELEASE_REFUSED = 'release refused: '

/** Register the OS-global quick-capture hotkey, or release it (null) — #284.
    The shell validates by registering: true when the OS took it, else the
    step it refused (task 117 review, m2): 'held', a release the OS refused
    (alone, or a rebind's first step), so the key MEW holds stays bound and
    nothing new is; 'taken', a registration the OS refused (the binding is
    owned elsewhere, or the accelerator didn't parse), and the previous
    binding kept working. Off the shell this resolves true without doing
    anything — the in-app ⌘/Ctrl+Shift+C carries quick capture there. */
export async function setCaptureHotkey(accel: string | null): Promise<true | 'held' | 'taken'> {
  const t = api()
  if (!t) return true
  try {
    await t.core.invoke('set_capture_hotkey', { accel })
    return true
  } catch (err) {
    log.warn('hotkey/refused', { accel }, err)
    const words = err instanceof Error ? err.message : String(err)
    return words.startsWith(RELEASE_REFUSED) ? 'held' : 'taken'
  }
}

/** Push the tray's dot + tooltip. Callers diff before invoking — the tray
    repaints on change, not every tick. Best-effort past the seam too: tray
    chrome the platform refuses must never surface as an error. */
export async function updateTray(state: TrayDot, tooltip: string): Promise<void> {
  const t = api()
  if (!t) return
  try {
    await t.core.invoke('update_tray', { state, tooltip })
  } catch (err) {
    log.warn('tray/unavailable', {}, err)
  }
}

/* ── local MCP bridge: Rust guards HTTP; the webview owns the protocol ── */

export interface McpEndpoint {
  port: number
}

export function onMcpRequest(cb: (req: McpHttpRequest) => void): () => void {
  const t = api()
  if (!t) return () => {}
  let disposed = false
  let unlisten: (() => void) | undefined
  void t.event
    .listen<McpHttpRequest>('mew://mcp-request', (e) => cb(e.payload))
    .then((off) => {
      if (disposed) off()
      else unlisten = off
    })
  return () => {
    disposed = true
    unlisten?.()
  }
}

export async function setMcpServerEnabled(enabled: boolean): Promise<McpEndpoint | null> {
  const t = api()
  if (!t) return null
  try {
    return await t.core.invoke<McpEndpoint | null>('mcp_server_set_enabled', { enabled })
  } catch (err) {
    log.warn('mcp/toggle', { enabled }, err)
    return null
  }
}

export async function mcpRespond(id: string, reply: McpHttpResponse): Promise<void> {
  const t = api()
  if (!t) return
  await t.core.invoke('mcp_respond', { id, status: reply.status, body: reply.body })
}

export interface ChatGptAccount {
  email: string | null
  planUsage: boolean
  storage: string
}

export interface ChatGptAccessToken {
  token: string
  expiresAt: number
}

export interface ChatGptSignOutResult {
  remoteRevoked: boolean
}

export async function chatGptStatus(): Promise<ChatGptAccount | null> {
  const t = api()
  if (!t) return null
  return await t.core.invoke('chatgpt_status')
}

export async function chatGptBegin(input: {
  redirectUri: string
  stateValue: string
  nonce: string
  challenge: string
}): Promise<string> {
  const t = api()
  if (!t) throw new Error('ChatGPT sign-in needs the desktop app')
  return await t.core.invoke('chatgpt_begin', input)
}

export async function chatGptExchange(input: {
  code: string
  clientId: string | null
  redirectUri: string
  verifier: string
  nonce: string
}): Promise<ChatGptAccount> {
  const t = api()
  if (!t) throw new Error('ChatGPT sign-in needs the desktop app')
  return await t.core.invoke('chatgpt_exchange', input)
}

export async function chatGptAccessToken(): Promise<ChatGptAccessToken | null> {
  const t = api()
  if (!t) return null
  return await t.core.invoke('chatgpt_access_token')
}

export async function chatGptSignOut(): Promise<ChatGptSignOutResult | null> {
  const t = api()
  if (!t) return null
  return await t.core.invoke('chatgpt_sign_out')
}

export async function openChatGptUsage(): Promise<void> {
  const t = api()
  if (!t) return
  await t.opener.openUrl(CHATGPT_USAGE_URL)
}

export async function openClaudeSetup(): Promise<void> {
  const t = api()
  if (!t) return
  await t.opener.openUrl(CLAUDE_SETUP_URL)
}

/* Links clicked in chat (a reply's markdown links, its sources row) open in
   the system browser, and this hook alone decides which: the opener plugin's
   own click script is switched off in lib.rs. A link that asks for a new
   window (target=_blank, or Ctrl/Shift held) and leaves the app's origin is
   held back from the webview; an http or https one opens in the default
   browser, and every other scheme (file:, a custom scheme, javascript:,
   data:, mailto:, tel:) opens nothing. The capability matches it:
   opener:allow-open-url allows http://* and https://*, default browser only.

   The shell plugin (lib.rs keeps it for the brain sidecar) injects a click
   script of its own that cannot be switched off: on document.body, for any
   target=_blank http(s) link, it cancels the click and asks for shell.open.
   The capability grants no shell permission, so that ask is refused and
   opens nothing. While this hook listened in the bubble phase at the window,
   it came after that script, found the click already cancelled and let it
   be: on the built app no chat link opened and nothing said so (the
   maintainer's 'Leroy, 2009'). So a target=_blank link, the kind that script
   takes, goes to the hook in the capture phase at the window, before anything
   in the page reads the click. Any other link (a Ctrl, Shift or Cmd click)
   stays in the bubble phase, after the page's own handlers: a link that opens itself
   (the Claude Code setup link) answers first, and the hook finds the click
   handled and leaves it, so nothing opens twice. */
export { browserUrl }

/** The parts of a click the hook reads — a DOM MouseEvent fits as is. */
export interface LinkClick {
  defaultPrevented: boolean
  button: number
  metaKey: boolean
  altKey: boolean
  ctrlKey: boolean
  shiftKey: boolean
  composedPath(): unknown[]
  preventDefault(): void
}

type LinkLike = { nodeName: string; href?: unknown; target?: unknown }
const isLink = (node: unknown): node is LinkLike =>
  typeof node === 'object' &&
  node !== null &&
  String((node as { nodeName?: unknown }).nodeName ?? '').toUpperCase() === 'A'

/* scheme://host, which equals location.origin for the app's own pages on
   every platform (URL.origin reads "null" for tauri://, a custom scheme) */
const siteOf = (href: string): string | null => {
  try {
    const url = new URL(href)
    return `${url.protocol}//${url.host}`
  } catch {
    return null
  }
}

/** How a link the hook took came out: the opener took it (`opened`), or
    refused or failed (`false`), so the page can say so; `place` is the
    data-link-place around the link (the page's place for its note), when
    there is one. A failed open also passes `link`, the link clicked, so the
    note's "ok" can hand focus back to it. */
export type LinkReport = (url: string, opened: boolean, place?: string, link?: unknown) => void

/* the nearest data-link-place on the click's path, the link's own first */
const placeOf = (path: unknown[]): string | undefined => {
  for (const node of path) {
    const place = (node as { dataset?: { linkPlace?: unknown } } | null)?.dataset?.linkPlace
    if (typeof place === 'string') return place
  }
  return undefined
}

/** The click hook: a left click on a link that asks for a new window
    (target=_blank, whatever key is held, or Ctrl, Shift or Cmd on any link)
    opens it in the system browser when `browserUrl` accepts it, and otherwise
    stays put. A link to the app's own origin and a plain in-page click are
    left to the webview. Each open it asks for is reported once it settles,
    with the link's place. */
export function linkClickHook(
  open: (url: string) => unknown,
  appOrigin: string,
  report: LinkReport = () => {}
): (event: LinkClick) => void {
  return (event) => {
    if (event.defaultPrevented || event.button !== 0) return
    const path = event.composedPath()
    const link = path.find(isLink)
    if (!link || typeof link.href !== 'string' || !link.href) return
    if (link.target !== '_blank' && !event.ctrlKey && !event.shiftKey && !event.metaKey) return
    if (siteOf(link.href) === appOrigin) return
    event.preventDefault()
    const url = browserUrl(link.href)
    if (!url) return
    void Promise.resolve()
      .then(() => open(url))
      .then(
        () => report(url, true, placeOf(path)),
        (err: unknown) => {
          log.warn('link/open', {}, err)
          report(url, false, placeOf(path), link)
        }
      )
  }
}

/** Whether the click's link asks for a new window by its target: the links
    the shell plugin's script cancels, which the hook takes first. */
const newWindowLink = (event: LinkClick): boolean =>
  event.composedPath().find(isLink)?.target === '_blank'

/** Install the click hook in the desktop shell: target=_blank links in the
    capture phase at the window, any other in the bubble phase (see above); a
    no-op in a browser tab, where a link opens in a new tab as usual. `report`
    hears how each open came out. Returns its removal. */
export function installLinkHook(report?: LinkReport): () => void {
  const t = api()
  if (!t) return () => {}
  const hook = linkClickHook((url) => t.opener.openUrl(url), window.location.origin, report)
  const first = (event: MouseEvent) => {
    if (newWindowLink(event)) hook(event)
  }
  const after = (event: MouseEvent) => {
    if (!newWindowLink(event)) hook(event)
  }
  window.addEventListener('click', first, true)
  window.addEventListener('click', after)
  return () => {
    window.removeEventListener('click', first, true)
    window.removeEventListener('click', after)
  }
}

/** How MEW starts Claude Code for the plan route (mew-agent PlanRoute, task 195): with the
    owner's environment as it is, or, as the owner chose in Settings, with any
    ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN in it set aside. */
export type ClaudePlanRoute = 'asIs' | 'withoutKeys'

/** How Claude Code came onto the system (mew-agent InstallKind, task 314): it decides the
    command that updates it. */
export type ClaudeInstallKind =
  'native' | 'npm' | 'homebrew' | 'homebrewLatest' | 'winget' | 'apt' | 'dnf' | 'apk' | 'other'

/** The install MEW runs (task 314). `place` names the home as "~" (or a system folder as
    it is, or the file's name alone), so it carries no user name; `run` is the install as a
    command's first word, and `update` and `signIn` are the commands as the owner runs them:
    in PowerShell on Windows (`powershell`), in a terminal elsewhere. MEW shows them and
    never runs them. */
export interface ClaudeInstall {
  kind: ClaudeInstallKind
  place: string
  run: string
  update: string
  signIn: string
  powershell: boolean
}

/** A second install MEW found and does not run. */
export interface ClaudeOtherInstall {
  kind: ClaudeInstallKind
  place: string
}

export interface AgentProbe {
  installed: boolean
  version: string | null
  /** The version meets the floor; Rust owns it (mew-agent MIN_CLAUDE_VERSION). */
  supported: boolean
  loggedIn: boolean
  authMethod: string | null
  /** Sent by every desktop side since task 195. */
  route?: ClaudePlanRoute
  /** ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN is set in MEW's environment. */
  environmentKey?: boolean
  /** ANTHROPIC_BASE_URL is set in MEW's environment. */
  environmentGateway?: boolean
  /** The sign-in Claude Code reports with those two set aside, when it reports one. */
  asideMethod?: string | null
  /** Task 314: the install MEW runs, the others it found, the known folders it looked in
      after its PATH (as places), and the system. The file's full path stays in the shell. */
  install?: ClaudeInstall | null
  others?: ClaudeOtherInstall[]
  looked?: string[]
  system?: 'windows' | 'mac' | 'linux'
}

export interface ClaudeSession {
  caller: Caller
}

export interface ClaudeLine {
  id: string
  line: string
}

export interface ClaudeExit {
  id: string
  code: number | null
  reason: string
}

/** `keysAside` is the owner's choice in Settings to run on the plan here, the two
    credentials set aside (task 195): the probe answers for the environment the child gets. */
export async function claudeProbe(keysAside = false): Promise<AgentProbe> {
  const t = api()
  if (!t)
    return {
      installed: false,
      version: null,
      supported: false,
      loggedIn: false,
      authMethod: null,
    }
  return await t.core.invoke('claude_probe', { keysAside })
}

/** Start the installed Claude Code. `webSearch` is the Web research switch: on, the
    child's one built-in tool is WebSearch; off, it has MEW's tools only. `keysAside` is the
    owner's choice to run on the plan here, the two credentials set aside (task 195). */
export async function claudeStart(
  model: string,
  voice: string,
  webSearch: boolean,
  keysAside = false
): Promise<ClaudeSession> {
  const t = api()
  if (!t) throw new Error('Claude Code needs the desktop app')
  return await t.core.invoke('claude_start', { model, voice, webSearch, keysAside })
}

/** One owner turn for the running child: the text only. Rust builds the user
    line Claude Code reads (SEC 4), so nothing sent from here is written to the
    child as a line of its own. */
export async function claudeSend(id: string, text: string): Promise<void> {
  const t = api()
  if (!t) throw new Error('Claude Code needs the desktop app')
  await t.core.invoke('claude_send', { id, text })
}

export async function claudeStop(id: string): Promise<void> {
  const t = api()
  if (!t) return
  await t.core.invoke('claude_stop', { id })
}

export function onClaudeLine(cb: (event: ClaudeLine) => void): () => void {
  const t = api()
  if (!t) return () => {}
  let disposed = false
  let unlisten: (() => void) | undefined
  void t.event
    .listen<ClaudeLine>('mew://claude-line', (event) => cb(event.payload))
    .then((off) => {
      if (disposed) off()
      else unlisten = off
    })
  return () => {
    disposed = true
    unlisten?.()
  }
}

export function onClaudeExit(cb: (event: ClaudeExit) => void): () => void {
  const t = api()
  if (!t) return () => {}
  let disposed = false
  let unlisten: (() => void) | undefined
  void t.event
    .listen<ClaudeExit>('mew://claude-exit', (event) => cb(event.payload))
    .then((off) => {
      if (disposed) off()
      else unlisten = off
    })
  return () => {
    disposed = true
    unlisten?.()
  }
}
