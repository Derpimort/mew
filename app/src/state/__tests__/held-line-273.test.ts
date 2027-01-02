/* Task 273: the copy a window keeps on the desktop while this device refuses
   its writes (task 109's held copy). Every writer of that copy takes one
   line, each exporting the window at its turn, so two reload taps in either
   order end with the newest window in the file, and the line's reload goes
   once that line has landed. A held write that fails keeps the page, with a
   line that says so and offers the download. The window's close and the
   shell's exit ask keep the copy too, and the next start offers it. The
   trouble line names that copy, which each backup rewrites while rows are
   held, so what it says holds at the next start; once everything lands, the
   copy is ended and its lines are settled.

   The real shell (desktopShell.ts) runs over a Documents folder in memory at
   its window.__TAURI__ seam (as lazy-desktop.test.ts fakes it); one path's
   next write can be held, or every write to a path refused. A start is a
   fresh copy of the app's modules over the same storage, localStorage and
   folder; a reload is pagehide, then a start. Neutral fixtures. Rows red
   first; the guards hold on the tip. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Block, type ChatMessage } from '../../domain/types'
import { addDaysKey, dayKey } from '../../domain/time'
import { nudgesAskedAgain } from '../../domain/choices'
import { aiAdapterMock, brainMock, fakeDb, notifyMock, storageMock } from './storeHarness'
import { memStorage } from './memStorage'

/* storage: block and settings writes refuse while `io.refuse` is set, as a
   full disk does. A page gone (a later start made its own port) writes
   nothing more. The export holds every table, as a backup does (settings
   without the brain's token). Task 276: while `io.gate` is set, those writes
   wait at the port, ahead of their transaction (`io.waiting` counts them).
   Task 281: `io.gated` names the writes the gate holds (all three unless
   set), and a held write meets `io.refuse` again once the gate opens
   (`io.refused` counts the writes refused).
   Task 282: while `io.noExport` is set, the export reads nothing. Task 307:
   the export keeps keys out as the real one does (stripSecrets), and
   `io.exports` is every json it handed out (the backups export too). */
const io = vi.hoisted(() => ({
  refuse: false,
  page: 0,
  gate: null as Promise<void> | null,
  waiting: 0,
  gated: null as RegExp | null,
  refused: 0,
  noExport: false,
  exports: [] as string[],
}))
vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  const WRITES = /^(putBlocks|deleteBlocks|putSettings)$/
  return {
    ...real,
    createDexieStorage: () => {
      const page = ++io.page
      const port = real.createDexieStorage() as unknown as Record<string, unknown>
      const TABLES = ['blocks', 'captures', 'chat', 'memory'] as const
      port.exportJson = async () => {
        if (io.noExport) throw new DOMException('the copy reads nothing', 'UnknownError')
        const { stripSecrets } = await import('../../adapters/storage-port')
        const settings = stripSecrets(fakeDb.settings ?? DEFAULT_SETTINGS)
        const tables = Object.fromEntries(TABLES.map((t) => [t, [...fakeDb[t].values()]]))
        const json = JSON.stringify({ ...tables, settings })
        io.exports.push(json)
        return json
      }
      for (const [k, v] of Object.entries(port))
        if (typeof v === 'function' && /^(put|delete|fold)/.test(k))
          port[k] = async (...a: unknown[]) => {
            if (page !== io.page) return new Promise(() => {})
            const refuse = () => {
              io.refused++
              throw new DOMException('the disk is full', 'QuotaExceededError')
            }
            if (io.refuse && WRITES.test(k)) refuse()
            if (io.gate && (io.gated ?? WRITES).test(k)) {
              io.waiting++
              await io.gate
              if (io.refuse && WRITES.test(k)) refuse()
            }
            return (v as (...x: unknown[]) => unknown)(...a)
          }
      return port
    },
  }
})
/* the files "download a copy" handed the browser */
const files = vi.hoisted(() => ({ got: (_json: string) => {} }))
vi.mock('../../adapters/download', () => ({
  downloadJson: (json: string) => files.got(json),
}))
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

type CloseHandler = (e: { preventDefault(): void }) => void
type Listener = (e: { payload: unknown }) => void

/* the shell at its window.__TAURI__ seam: Documents in memory, by path
   ('MEW/<file>'). `hold(path)` holds the next write to that path until it is
   released; a path in `refuse` fails every write, as a disk that refuses it.
   The close handlers and the exit ask's listener are the current start's. */
function fakeShell() {
  const disk = new Map<string, string>()
  const refuse = new Set<string>()
  const holds = new Map<string, { heard: () => void; until: Promise<void> }>()
  const closes: CloseHandler[] = []
  const listeners = new Map<string, Listener>()
  let answered = () => {}
  /* task 278: each update the shell was asked to apply, with the held
     copies in the folder at that moment */
  const applies: { held: string[]; text: string | undefined }[] = []
  /* task 307: each copy the shell was asked to save ({ name, json }), each
     file "show in folder" asked for, and the shell's reason while it
     refuses copies (its Err string, as invoke rejects with it) */
  const copies: { name: string; json: string }[] = []
  const reveals: string[] = []
  const copy = { refusal: null as string | null }
  const t = {
    fs: {
      mkdir: async () => {},
      writeTextFile: async (path: string, text: string) => {
        if (refuse.has(path)) throw new Error(`EACCES: ${path}`)
        const hold = holds.get(path)
        if (hold) {
          holds.delete(path)
          hold.heard()
          await hold.until
        }
        disk.set(path, text)
      },
      readTextFile: async (path: string) => {
        const text = disk.get(path)
        if (text == null) throw new Error(`ENOENT: ${path}`)
        return text
      },
      readDir: async (dir: string) =>
        [...disk.keys()]
          .filter((p) => p.startsWith(`${dir}/`))
          .map((p) => ({ name: p.slice(dir.length + 1) })),
      remove: async (path: string) => {
        disk.delete(path)
      },
      rename: async (from: string, to: string) => {
        const text = disk.get(from)
        if (text == null) throw new Error(`ENOENT: ${from}`)
        disk.delete(from)
        disk.set(to, text)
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
        onCloseRequested: async (cb: CloseHandler) => {
          closes.push(cb)
        },
      }),
    },
    core: {
      invoke: async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === 'save_backup_copy') {
          if (copy.refusal) throw copy.refusal
          const { name, json } = args as { name: string; json: string }
          copies.push({ name, json })
          const n = copies.filter((c) => c.name === name).length
          const file = n === 1 ? name : name.replace(/\.json$/, ` (${n}).json`)
          return { file, folder: 'Downloads', path: `${HOME}/Downloads/${file}` }
        }
        if (cmd === 'reveal_saved_copy') {
          reveals.push(String(args?.file))
          return null
        }
        if (cmd === 'backup_flushed') answered()
        if (cmd === 'apply_update') {
          const held = [...disk.keys()].filter((p) => /^MEW\/mew-backup-held-.*\.json$/.test(p))
          applies.push({ held: held.map((p) => p.slice(4)), text: disk.get(held[0] ?? '') })
          onApply()
        }
        return null
      },
    },
    event: {
      listen: async (name: string, cb: Listener) => {
        listeners.set(name, cb)
        return () => listeners.delete(name)
      },
    },
  }
  return {
    disk,
    refuse,
    closes,
    applies,
    copies,
    reveals,
    copy,
    win: {
      __TAURI_INTERNALS__: {},
      __TAURI__: t,
      addEventListener: () => {},
      removeEventListener: () => {},
    },
    /** holds the next write to `path`: `asked` once it starts */
    hold(path: string) {
      let heard = () => {}
      let release = () => {}
      const asked = new Promise<void>((r) => (heard = r))
      holds.set(path, { heard, until: new Promise<void>((r) => (release = r)) })
      return { asked, release }
    },
    /** the window's close (hidden to the tray): each handler, as the shell calls it */
    close() {
      for (const cb of closes) cb({ preventDefault() {} })
    },
    /** the shell's word that an update is downloaded and staged */
    update(version: string) {
      listeners.get('mew://update-ready')!({ payload: version })
    },
    /** the shell's exit ask (the tray's quit): resolves at its answer */
    exit() {
      return new Promise<void>((done) => {
        answered = done
        listeners.get('mew://flush-backup')!({ payload: null })
      })
    },
  }
}

const AT = new Date(2026, 11, 30, 9, 0) // a Wednesday, 09:00
/* task 307: the system user's name, made at run time, in the home the
   shell's whole paths carry */
const USER = ['owner', Math.random().toString(36).slice(2, 8)].join('-')
const HOME = `/home/${USER}`
const TODAY = dayKey(AT)
const NEXT = addDaysKey(TODAY, 1)
const HELD = `mew-backup-held-${TODAY}.json`
const HELD_PATH = `MEW/${HELD}`
const HELD_TEMP = `${HELD_PATH}.tmp`
const LATEST = 'MEW/mew-backup.json'
const block = (id: string, title: string, startMin: number): Block => ({
  id,
  title,
  tag: 'work',
  dayKey: TODAY,
  startMin,
  endMin: startMin + 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
const WEEK = [block('walk', 'Walk', 12 * 60), block('deck', 'Q3 deck', 10 * 60)]

/** task 109's line on the web: where the changes are, and how a downloaded
    copy comes back */
const WEB_LINE =
  'Your latest changes live in this window for now: a reload starts from this device\'s copy, which is from before them. Download a copy first, then reload MEW; once this device takes writes again, "restore…" under Backup & restore in Settings brings that copy back.'
/** the line's reload, with this window's copy refused: the page stays */
const REFUSED_LINE = `This device refused this window's copy just now, so this page stays open. ${WEB_LINE}`
/** the start's offer of a held copy (task 109) */
const OFFER = (file: string, when: string) =>
  `Your changes from ${when} are kept in Documents/MEW/${file}. Bringing them back restores that copy, with a way back to this one.`
const SAVED = 'Saved: everything from this window is on this device now.'
/** task 278: the line after "download a copy" (the browser names the file) */
const DOWNLOADED =
  'The copy you just downloaded holds this window as it is now, your latest changes included.'
/** task 307: the desktop window's line after "download a copy": the file
    the shell saved, its folder in words, and what it holds */
const SAVED_IN = (file: string, holds: string) => `Saved ${file} in Downloads, holding ${holds}.`
/* task 307 review m1: the copy the webview's download took, the desktop side out */
const HANDED = (file: string, holds: string) =>
  `I handed the system a copy to save as ${file}, holding ${holds}. Look for it in Downloads before you reload MEW.`
/** task 307: a copy the shell refused, with its reason */
const REFUSED_COPY = (reason: string) =>
  `This device refused that copy just now (${reason}). "download a copy" tries again whenever you like.`
const COPY = `mew-backup-${TODAY}.json`
const WINDOW_HOLDS = 'this window as it is now, your latest changes included'
const SCREEN_HOLDS =
  'what this window shows: the week, captures, the chat on screen, memory and settings'
/** a plain browser's window: no shell */
const web = () => {
  const { __TAURI__: _t, __TAURI_INTERNALS__: _i, ...win } = sh.win
  vi.stubGlobal('window', win)
}

let sh: ReturnType<typeof fakeShell>
let ls: ReturnType<typeof memStorage>
let page: EventTarget
let reloads = 0
let onReload = () => {}
let onApply = () => {}

async function start() {
  vi.resetModules()
  sh.closes.length = 0 // the page before it is gone, its handlers with it
  page = new EventTarget()
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page))
  vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page))
  const { useMew } = await import('../store')
  useMew.setState({ lastTickDay: TODAY, nowMs: Date.now(), lastActivityMs: Date.now() })
  await useMew.getState().hydrate()
  return useMew
}
type Store = Awaited<ReturnType<typeof start>>

/** writes refused from here: two blocks moved and a settings change, held */
function moveRefused(a: Store) {
  io.refuse = true
  a.getState().dragMove('deck', NEXT, 11 * 60)
  a.getState().dragMove('walk', NEXT, 15 * 60)
  a.getState().updateSettings({ mewName: 'Pixie Two' })
}
/** a start, then writes refused, on the clock as it runs */
async function held() {
  const a = await start()
  moveRefused(a)
  const { writesSettled } = await import('../pendingWrites')
  await writesSettled()
  expect(stored('deck')?.dayKey, 'SPEC: the moves are refused').toBe(TODAY)
  return a
}
const stored = (id: string) => (fakeDb.blocks as Map<string, Block>).get(id)
/** a copy (its text) holds both moves */
const bothMoved = (json: string | undefined) => {
  const rows = (JSON.parse(json ?? '{"blocks":[]}') as { blocks: Block[] }).blocks
  expect(rows.find((b) => b.id === 'deck')).toMatchObject({ dayKey: NEXT, startMin: 11 * 60 })
  expect(rows.find((b) => b.id === 'walk')).toMatchObject({ dayKey: NEXT, startMin: 15 * 60 })
}
/** the name a copy (its text) holds */
const nameIn = (json: string | undefined) =>
  (JSON.parse(json ?? '{}') as { settings?: { mewName?: string } }).settings?.mewName
const idOf = (m: ChatMessage, label: string) => m.actions!.find((x) => x.label === label)!.id
/** the held copies in the folder, by name */
const heldFiles = () =>
  [...sh.disk.keys()].map((p) => p.slice(4)).filter((f) => /^mew-backup-held-.*\.json$/.test(f))

/** The tap's outcome: the page reloads, or MEW says a line first, with a chip
    besides "reload MEW" (the reload offer a tap starts from has that one only). */
function after(s: Store, tap: (s: Store) => unknown): Promise<'reload' | ChatMessage> {
  const before = s.getState().chat.length
  return new Promise((done) => {
    onReload = () => done('reload')
    const off = s.subscribe((st) => {
      const line = st.chat
        .slice(before)
        .find((m) => m.actions?.some((x) => x.label !== 'reload MEW'))
      if (line) {
        off()
        done(line)
      }
    })
    void tap(s)
  })
}
/** Task 278: "restart now" on the update's offer: the update goes (the
    shell's apply_update), or MEW says a line first */
function restartFor(s: Store): Promise<'restart' | ChatMessage> {
  sh.update('2027.1.0')
  const offer = s.getState().chat.at(-1)!
  expect(offer.nudgeType, 'SPEC: the update is offered').toBe('update')
  const before = s.getState().chat.length
  return new Promise((done) => {
    onApply = () => done('restart')
    const off = s.subscribe((st) => {
      const line = st.chat
        .slice(before)
        .find((m) => m.actions?.some((x) => x.label !== 'reload MEW'))
      if (line) {
        off()
        done(line)
      }
    })
    void s.getState().nudgeAction(offer.id, idOf(offer, 'restart now'))
  })
}
/** Task 278: on the moved clock, the keeper's next round sends the held
    rows again and they wait there (nothing held, the rows on their way) */
async function roundGoesOut(): Promise<void> {
  io.refuse = false
  io.gate = new Promise<void>(() => {})
  for (let i = 0; !io.waiting && i < 40; i++) await vi.advanceTimersByTimeAsync(1_000)
  expect(io.waiting, "SPEC: the keeper's round has the rows on their way").toBeGreaterThan(0)
  expect(stored('deck')?.dayKey, 'SPEC: still on their way').toBe(TODAY)
}
/** Task 278: "restart now" with rows held, on the moved clock; the held
    copy's first write waits until the round is on its way (`meanwhile`
    runs first), then lands. The tap's outcome. */
async function restartAsRoundGoes(a: Store, meanwhile = () => {}) {
  const write = sh.hold(HELD_TEMP)
  let asked = false
  void write.asked.then(() => (asked = true))
  let got: 'restart' | ChatMessage | undefined
  void restartFor(a).then((x) => (got = x))
  await vi.waitFor(() => expect(asked, "SPEC: the held copy's write is on its way").toBe(true))
  meanwhile()
  await vi.advanceTimersByTimeAsync(0)
  await roundGoesOut()
  write.release()
  return vi.waitFor(() => {
    expect(got, 'SPEC: the tap ends, one way or the other').toBeDefined()
    return got!
  })
}
/** a reload line's chip, as a part that loads on first use posts it */
const chipOn = (line: 'palette' | 'brain') => async (s: Store) => {
  const { NOT_LOADED } = await import('../firstUse')
  s.getState().noteNotLoaded(NOT_LOADED[line])
  const offer = s.getState().chat.at(-1)!
  return s.getState().nudgeAction(offer.id, idOf(offer, 'reload MEW'))
}
/** the leave line (task 109): rows held, the journal refused, a reload tapped */
async function leaveLine(a: Store): Promise<ChatMessage> {
  ls.refuse = true
  const line = await after(a, chipOn('palette'))
  expect(line, 'SPEC: the tap waits').not.toBe('reload')
  expect(named(line as ChatMessage), 'SPEC: the line names its copy').toBe(HELD)
  return line as ChatMessage
}
/** the file a desktop line says the changes are safe in */
const named = (line: ChatMessage) =>
  /safe in Documents\/MEW\/(\S+?\.json),/.exec(line.body)?.[1] ?? ''
/** a turn's promises and the store's own short waits, run out */
const settle = async () => {
  await vi.dynamicImportSettled()
  await new Promise<void>((r) => setTimeout(r, 50))
}
/** the start's offers of a held copy: a line whose chips answer it, live */
const offersIn = (s: Store) => {
  const chat = s.getState().chat
  const inert = nudgesAskedAgain(chat)
  return chat.filter(
    (m) =>
      m.actions?.some((x) => x.label === 'keep it in the folder') && !m.resolved && !inert.has(m.id)
  )
}
/** the store's timers on a clock the test moves, from now */
function clockMoves() {
  const now = Date.now()
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(now)
}
/** back to the clock as it runs, at the time it reads (the page's timers left
    on the moved clock go with the page) */
function clockRuns() {
  const now = Date.now()
  vi.useRealTimers()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
}
/** the keeper's three rounds fail (1 s, 5 s, 15 s): its trouble line */
async function troubleLine(a: Store): Promise<ChatMessage> {
  await vi.advanceTimersByTimeAsync(1_000 + 5_000 + 15_000)
  return vi.waitFor(() => {
    const line = a.getState().chat.find((m) => m.nudgeType === 'storage')
    expect(line, 'SPEC: the trouble line').toBeDefined()
    return line!
  })
}

/** a tap's line on the moved clock: the store's short waits run while it is
    looked for */
async function lineOn(a: Store, tap: (s: Store) => unknown): Promise<ChatMessage> {
  let got: 'reload' | ChatMessage | undefined
  void after(a, tap).then((x) => (got = x))
  return vi.waitFor(() => {
    expect(got, 'SPEC: the tap waits, with a line').toBeTypeOf('object')
    return got as ChatMessage
  })
}
/** the rows on screen have landed: both moves and the name */
const landed = () =>
  vi.waitFor(
    () => {
      expect(stored('walk'), 'SPEC: the moves land').toMatchObject({ startMin: 15 * 60 })
      expect(fakeDb.settings?.mewName, 'SPEC: the name lands').toBe('Pixie Two')
    },
    { timeout: 3_000 }
  )

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AT)
  sh = fakeShell()
  vi.stubGlobal('window', sh.win)
  ls = memStorage()
  vi.stubGlobal('localStorage', ls)
  io.refuse = false
  io.gate = null
  io.waiting = 0
  io.gated = null
  io.refused = 0
  io.noExport = false
  io.exports = []
  files.got = () => {}
  reloads = 0
  onReload = () => {}
  onApply = () => {}
  /* a reload: the page goes (pagehide), then the test starts the next one */
  vi.stubGlobal('location', {
    reload: () => {
      reloads++
      page.dispatchEvent(new Event('pagehide'))
      onReload()
    },
  })
  fakeDb.reset()
  for (const b of WEEK) fakeDb.blocks.set(b.id, b)
  fakeDb.settings = { ...DEFAULT_SETTINGS, mewName: 'Pixie', backupDatedDay: TODAY }
})
afterEach(() => {
  io.refuse = false
  io.gate = null
  io.page++ // the last page writes nothing more
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('task 273: one line for the held copy, and a reload that waits for it', () => {
  it("(1) the line's reload, then another reload chip while its copy is on its way: one reload, after both, with the newest window in the file", async () => {
    const a = await held()
    const line = await leaveLine(a)
    const hold = sh.hold(HELD_TEMP)
    let atReload: string | undefined
    onReload = () => (atReload = sh.disk.get(HELD_PATH))
    void a.getState().nudgeAction(line.id, idOf(line, 'reload MEW'))
    await hold.asked
    a.getState().updateSettings({ mewName: 'Pixie Three' })
    void chipOn('brain')(a)
    await settle()
    expect(reloads, 'the reload waits for its copy').toBe(0)
    hold.release()
    await vi.waitFor(() => expect(reloads).toBe(1))
    expect(nameIn(atReload), 'the newest window is in the file as the page goes').toBe(
      'Pixie Three'
    )
    bothMoved(atReload)
    await settle()
    expect(nameIn(sh.disk.get(HELD_PATH)), 'the file ends with the newest window').toBe(
      'Pixie Three'
    )
    expect(reloads).toBe(1)
  })

  it("(1) another reload chip while the open line's copy is on its way, then the line's reload: it waits for that copy, and the file ends with the newest window", async () => {
    const a = await held()
    const line = await leaveLine(a)
    const hold = sh.hold(HELD_TEMP)
    let atReload: string | undefined
    onReload = () => (atReload = sh.disk.get(HELD_PATH))
    void chipOn('brain')(a)
    await hold.asked
    a.getState().updateSettings({ mewName: 'Pixie Three' })
    void a.getState().nudgeAction(line.id, idOf(line, 'reload MEW'))
    await settle()
    expect(reloads, 'the reload waits for the copy on its way').toBe(0)
    hold.release()
    await vi.waitFor(() => expect(reloads).toBe(1))
    expect(nameIn(atReload), 'the newest window is in the file as the page goes').toBe(
      'Pixie Three'
    )
    await settle()
    expect(nameIn(sh.disk.get(HELD_PATH)), 'the file ends with the newest window').toBe(
      'Pixie Three'
    )
  })

  it("(2) the line's reload with its copy refused: the page stays, a line says so with \"download a copy\", which holds the window; that line's reload is the owner's call", async () => {
    const a = await held()
    const line = await leaveLine(a)
    sh.refuse.add(HELD_TEMP)
    const said = await after(a, (s) => s.getState().nudgeAction(line.id, idOf(line, 'reload MEW')))
    expect(said, 'the page stays').not.toBe('reload')
    const refused = said as ChatMessage
    expect(refused.body).toBe(REFUSED_LINE)
    expect(refused.actions?.map((x) => x.label)).toEqual(['download a copy', 'reload MEW'])
    await settle()
    expect(reloads).toBe(0)
    /* task 307: on the desktop the shell saves the copy */
    await a.getState().nudgeAction(refused.id, idOf(refused, 'download a copy'))
    await vi.waitFor(() => expect(sh.copies).toHaveLength(1))
    bothMoved(sh.copies[0].json)
    expect(reloads).toBe(0)
    const reloaded = new Promise<void>((r) => (onReload = r))
    void a.getState().nudgeAction(refused.id, idOf(refused, 'reload MEW'))
    await reloaded
    expect(reloads).toBe(1)
  })

  it("(1, review M2) the line's reload, then another reload chip, with the line's copy landing at once: the newest window is in the file as the page goes", async () => {
    const a = await held()
    const line = await leaveLine(a)
    const hold = sh.hold(HELD_TEMP)
    let atReload: string | undefined
    onReload = () => (atReload = sh.disk.get(HELD_PATH))
    void a.getState().nudgeAction(line.id, idOf(line, 'reload MEW'))
    await hold.asked
    a.getState().updateSettings({ mewName: 'Pixie Three' })
    void chipOn('brain')(a)
    hold.release() // before the chip's own wait lets its copy join the line
    await vi.waitFor(() => expect(reloads).toBe(1))
    expect(nameIn(atReload), 'the newest window is in the file as the page goes').toBe(
      'Pixie Three'
    )
    bothMoved(atReload)
  })

  it("(1, review M2) a change while the line's copy is on its way, and no other tap: the newest window is in the file as the page goes", async () => {
    const a = await held()
    const line = await leaveLine(a)
    const hold = sh.hold(HELD_TEMP)
    let atReload: string | undefined
    onReload = () => (atReload = sh.disk.get(HELD_PATH))
    void a.getState().nudgeAction(line.id, idOf(line, 'reload MEW'))
    await hold.asked
    a.getState().updateSettings({ mewName: 'Pixie Three' })
    hold.release()
    await vi.waitFor(() => expect(reloads).toBe(1))
    expect(nameIn(atReload), 'the newest window is in the file as the page goes').toBe(
      'Pixie Three'
    )
    bothMoved(atReload)
  })

  it('(2, review M1) the line\'s reload while the keeper\'s round lands everything: "Saved", then the page goes, with no refused line', async () => {
    const a = await start()
    clockMoves()
    moveRefused(a)
    await troubleLine(a)
    ls.refuse = true
    const line = await lineOn(a, chipOn('palette'))
    expect(named(line), 'SPEC: the line names its copy').toBe(HELD)
    const hold = sh.hold(HELD_TEMP)
    let asked = false
    void hold.asked.then(() => (asked = true))
    void a.getState().nudgeAction(line.id, idOf(line, 'reload MEW'))
    await vi.waitFor(() => expect(asked, 'SPEC: the copy is on its way').toBe(true))
    io.refuse = false // the keeper's next round lands everything
    await vi.advanceTimersByTimeAsync(30_000)
    await vi.waitFor(() =>
      expect(
        a.getState().chat.some((m) => m.body === SAVED),
        'SPEC: "Saved"'
      ).toBe(true)
    )
    hold.release()
    await vi.waitFor(() => expect(reloads, 'the page goes').toBe(1))
    expect(
      a.getState().chat.some((m) => m.body === REFUSED_LINE),
      'no refused line'
    ).toBe(false)
  })

  it("(2, review M1) a reload chip while its leave check's copy is on its way, and the rows land meanwhile: the page goes, with no line, and the copy ends", async () => {
    const a = await held()
    ls.refuse = true
    const hold = sh.hold(HELD_TEMP)
    const tap = after(a, chipOn('palette'))
    await hold.asked
    io.refuse = false // the keeper's next round lands everything
    await landed()
    hold.release()
    expect(await tap, 'the page goes').toBe('reload')
    await settle()
    expect(heldFiles(), 'the copy ends').toEqual([])
    bothMoved(sh.disk.get(`MEW/mew-backup-kept-${TODAY}.json`))
  })

  it("(2, review m3) a named line that a later leave line replaces is settled: only the newest line's reload is live", async () => {
    const a = await held()
    const first = await leaveLine(a)
    sh.refuse.add(HELD_TEMP)
    const second = await after(a, chipOn('brain'))
    expect(second, 'SPEC: the tap waits').not.toBe('reload')
    expect(named(second as ChatMessage), 'SPEC: the new line names no file').toBe('')
    expect(
      a.getState().chat.find((m) => m.id === first.id)?.resolved,
      'the named line is settled'
    ).toBe('see the line below')
  })
})

describe('task 273: a quit while this device refuses writes keeps the held copy', () => {
  it("(3) the window's close while writes and the journal are refused keeps a held copy of the window, and the next start offers it", async () => {
    await held()
    ls.refuse = true
    expect(heldFiles(), 'SPEC: no copy yet').toEqual([])
    sh.close()
    await settle()
    expect(heldFiles()).toEqual([HELD])
    bothMoved(sh.disk.get(HELD_PATH))
    expect(nameIn(sh.disk.get(HELD_PATH))).toBe('Pixie Two')
    const b = await start()
    expect(offersIn(b).map((m) => m.body)).toEqual([OFFER(HELD, 'today 9:00')])
  })

  it("(3) the shell's exit ask while writes and the journal are refused: a held copy of the window before its answer, and the next start offers it", async () => {
    await held()
    ls.refuse = true
    await sh.exit()
    expect(heldFiles()).toEqual([HELD])
    bothMoved(sh.disk.get(HELD_PATH))
    expect(nameIn(sh.disk.get(HELD_PATH))).toBe('Pixie Two')
    const b = await start()
    expect(offersIn(b).map((m) => m.body)).toEqual([OFFER(HELD, 'today 9:00')])
  })

  it('(3) an exit the 3 s cut before its copy landed: the next start offers the copy written before it, whole, named with when it was written', async () => {
    const a = await start()
    clockMoves()
    moveRefused(a)
    await troubleLine(a)
    /* a change after the trouble line's copy, before the next backup (a
       clock moved past 9:00:30 would run the backup, which writes the copy
       over with the change) */
    a.getState().updateSettings({ mewName: 'Pixie Three' })
    await vi.advanceTimersByTimeAsync(0)
    ls.refuse = true
    sh.hold(HELD_TEMP) // never released: the shell's 3 s run out
    void sh.exit()
    await vi.advanceTimersByTimeAsync(0)
    clockRuns()
    const b = await start()
    expect(offersIn(b).map((m) => m.body)).toEqual([OFFER(HELD, 'today 9:00')])
    bothMoved(sh.disk.get(HELD_PATH))
    expect(
      nameIn(sh.disk.get(HELD_PATH)),
      "the copy as it was written at 9:00: the change after it was the window's alone"
    ).toBe('Pixie Two')
  })
})

describe("task 273: the trouble line's file holds through the next start", () => {
  it("(4) the trouble line names a file that holds the window, a later change included, through the next start's first backup; that start offers it", async () => {
    const a = await start()
    clockMoves()
    moveRefused(a)
    const file = named(await troubleLine(a))
    expect(file, 'SPEC: the line names a file').not.toBe('')
    a.getState().updateSettings({ mewName: 'Pixie Three' })
    await vi.advanceTimersByTimeAsync(30_000) // the backup's window
    expect(nameIn(sh.disk.get(LATEST)), 'SPEC: the backup took the change').toBe('Pixie Three')
    clockRuns()
    io.refuse = false
    const b = await start()
    b.getState().updateSettings({ mewName: 'Pixie Four' })
    await sh.exit()
    expect(nameIn(sh.disk.get(LATEST)), "SPEC: the next start's backup is written").toBe(
      'Pixie Four'
    )
    const copy = sh.disk.get(`MEW/${file}`)
    bothMoved(copy)
    expect(nameIn(copy)).toBe('Pixie Three')
    expect(offersIn(b).map((m) => m.body)).toEqual([OFFER(file, 'today 9:00')])
  })
})

describe('task 273: writes that work keep no held copy', () => {
  it('(5, guard) a reload with writes working keeps no held copy, the journal refused or not', async () => {
    const a = await start()
    a.getState().dragMove('deck', NEXT, 11 * 60)
    const { writesSettled } = await import('../pendingWrites')
    await writesSettled()
    expect(stored('deck')?.dayKey, 'SPEC: the move landed').toBe(NEXT)
    ls.refuse = true
    expect(await after(a, chipOn('palette'))).toBe('reload')
    expect(heldFiles()).toEqual([])
  })

  /* the keeper says "Saved" only after its trouble line (writeKeeper.ts):
     rows that land within the first rounds end the copy at the next backup
     or, as here, at the window's close */
  it('(5) writes come back after the leave line, then the window closes: its copy is ended under a kept name, the line is settled, a reload keeps no copy, and the next start offers none', async () => {
    const a = await held()
    const line = await leaveLine(a)
    io.refuse = false // the keeper's next round lands everything
    await vi.waitFor(
      () => {
        expect(stored('walk'), 'SPEC: the moves land').toMatchObject({ startMin: 15 * 60 })
        expect(fakeDb.settings?.mewName, 'SPEC: the name lands').toBe('Pixie Two')
      },
      { timeout: 3_000 }
    )
    await settle()
    sh.close()
    await settle()
    bothMoved(sh.disk.get(`MEW/mew-backup-kept-${TODAY}.json`))
    expect(heldFiles()).toEqual([])
    expect(a.getState().chat.find((m) => m.id === line.id)?.resolved, 'the line is settled').toBe(
      'saved on this device'
    )
    expect(await after(a, chipOn('palette'))).toBe('reload')
    expect(heldFiles()).toEqual([])
    expect(offersIn(await start())).toEqual([])
  })

  it('(5) writes come back after the trouble line: "Saved", its copy is ended under a kept name, the line is settled, and the next start offers none', async () => {
    const a = await start()
    clockMoves()
    moveRefused(a)
    const line = await troubleLine(a)
    io.refuse = false
    await vi.advanceTimersByTimeAsync(30_000) // the keeper's next round
    await vi.waitFor(() => expect(a.getState().chat.some((m) => m.body === SAVED)).toBe(true))
    await vi.waitFor(() =>
      expect(sh.disk.has(`MEW/mew-backup-kept-${TODAY}.json`), 'the copy is kept').toBe(true)
    )
    bothMoved(sh.disk.get(`MEW/mew-backup-kept-${TODAY}.json`))
    expect(heldFiles()).toEqual([])
    expect(a.getState().chat.find((m) => m.id === line.id)?.resolved, 'the line is settled').toBe(
      'saved on this device'
    )
    clockRuns()
    expect(offersIn(await start())).toEqual([])
  })

  it("(5, review m2) writes come back after the leave line, then the line's reload: the copy ends on the way out, and the next start offers none", async () => {
    const a = await held()
    const line = await leaveLine(a)
    io.refuse = false // the keeper's next round lands everything
    await landed()
    await settle()
    const reloaded = new Promise<void>((r) => (onReload = r))
    void a.getState().nudgeAction(line.id, idOf(line, 'reload MEW'))
    await reloaded
    expect(heldFiles(), 'the copy ends on the way out').toEqual([])
    bothMoved(sh.disk.get(`MEW/mew-backup-kept-${TODAY}.json`))
    expect(offersIn(await start())).toEqual([])
  })

  it('(5, review m1) a read-back drops what the keeper held: the copy stays under its held name through the close, and the next start offers it', async () => {
    const a = await held()
    await leaveLine(a)
    io.refuse = false
    /* the read-back a restore's landing makes: the screen reads this
       device's copy, and the keeper lets go of what it held for the screen
       before it */
    await a.getState().hydrate()
    expect(stored('deck')?.dayKey, 'SPEC: the moves never landed').toBe(TODAY)
    expect(
      a.getState().blocks.find((b) => b.id === 'deck')?.dayKey,
      'SPEC: the screen reads the device copy'
    ).toBe(TODAY)
    sh.close()
    await settle()
    expect(heldFiles(), 'the copy stays offered').toEqual([HELD])
    bothMoved(sh.disk.get(HELD_PATH))
    expect(offersIn(await start()).map((m) => m.body)).toEqual([OFFER(HELD, 'today 9:00')])
  })

  it("(5, review m2, round 2) the rows land while the way out writes its backup, after the leave line: the line's reload goes once, and the copy ends", async () => {
    const a = await held()
    const line = await leaveLine(a)
    a.getState().dragMove('deck', NEXT, 13 * 60) // the way out has a backup to write
    const hold = sh.hold(`${LATEST}.tmp`)
    const reloaded = new Promise<void>((r) => (onReload = r))
    void a.getState().nudgeAction(line.id, idOf(line, 'reload MEW'))
    await hold.asked
    io.refuse = false // the keeper's next round lands everything meanwhile
    await landed()
    hold.release()
    await reloaded
    expect(reloads, 'one reload').toBe(1)
    expect(heldFiles(), 'the copy ends on the way out').toEqual([])
    expect(offersIn(await start())).toEqual([])
  })

  it('(5, review m2, round 2) the same with a reload chip: the page goes, and the copy ends', async () => {
    const a = await held()
    await leaveLine(a)
    a.getState().dragMove('deck', NEXT, 13 * 60)
    const hold = sh.hold(`${LATEST}.tmp`)
    const out = after(a, chipOn('palette'))
    await hold.asked
    io.refuse = false
    await landed()
    hold.release()
    expect(await out, 'the page goes').toBe('reload')
    expect(heldFiles(), 'the copy ends on the way out').toEqual([])
  })

  it("(5, review m2, round 2) the rows land while the window's close writes its backup: the copy ends, and the next start offers none", async () => {
    const a = await held()
    await leaveLine(a)
    a.getState().dragMove('deck', NEXT, 13 * 60)
    const hold = sh.hold(`${LATEST}.tmp`)
    sh.close()
    await hold.asked
    io.refuse = false
    await landed()
    hold.release()
    await settle()
    expect(heldFiles(), 'the copy ends on the way out').toEqual([])
    expect(offersIn(await start())).toEqual([])
  })

  it('(5, review m4) after a read-back lets go of the held rows, a new trouble line lands to "Saved": the first line keeps words that hold, and the next start offers its copy', async () => {
    const a = await held()
    const first = await leaveLine(a)
    io.refuse = false
    await a.getState().hydrate() // the read-back: the keeper lets go
    expect(stored('deck')?.dayKey, 'SPEC: the moves never landed').toBe(TODAY)
    clockMoves()
    io.refuse = true
    a.getState().dragMove('walk', NEXT, 16 * 60) // refused: a new trouble line, a new copy
    await troubleLine(a)
    io.refuse = false
    await vi.advanceTimersByTimeAsync(30_000) // the keeper's next round
    await vi.waitFor(() => expect(a.getState().chat.some((m) => m.body === SAVED)).toBe(true))
    expect(stored('walk'), 'SPEC: the new change lands').toMatchObject({ startMin: 16 * 60 })
    expect(
      a.getState().chat.find((m) => m.id === first.id)?.resolved,
      'the first line, whose rows never landed'
    ).not.toBe('saved on this device')
    clockRuns()
    expect(offersIn(await start()).map((m) => m.body)).toEqual([OFFER(HELD, 'today 9:00')])
  })
})

describe("task 278: an update's restart keeps the held copy first", () => {
  it('(1, 2) with rows held, "restart now" keeps a held copy of the window before the update goes, and the next start offers it', async () => {
    const a = await held()
    expect(await restartFor(a), 'the update goes').toBe('restart')
    expect(sh.applies.length, 'once').toBe(1)
    expect(sh.applies[0].held, 'a held copy of the window, before the restart').toEqual([HELD])
    bothMoved(sh.applies[0].text)
    expect(nameIn(sh.applies[0].text)).toBe('Pixie Two')
    expect(
      offersIn(await start()).map((m) => m.body),
      'the next start offers it'
    ).toEqual([OFFER(HELD, 'today 9:00')])
  })

  it("(1) the held copy refused: the page stays, with a refused reload's line and chips, and the update waits", async () => {
    const a = await held()
    sh.refuse.add(HELD_TEMP)
    const line = await restartFor(a)
    expect(line, 'the page stays, with a line').toBeTypeOf('object')
    expect((line as ChatMessage).body).toBe(REFUSED_LINE)
    expect((line as ChatMessage).actions?.map((x) => x.label)).toEqual([
      'download a copy',
      'reload MEW',
    ])
    expect(sh.applies, 'no update').toEqual([])
  })

  it('(4, guard) with writes working, "restart now" keeps no held copy, and the update goes at once', async () => {
    const a = await start()
    expect(await restartFor(a)).toBe('restart')
    expect(sh.applies).toEqual([{ held: [], text: undefined }])
  })

  it("(1) the keeper's round goes out while the held copy is written (nothing held, the rows on their way): the copy stays in the folder as the update goes", async () => {
    const a = await start()
    clockMoves()
    moveRefused(a)
    await vi.advanceTimersByTimeAsync(0)
    expect(await restartAsRoundGoes(a), 'the update goes').toBe('restart')
    expect(sh.applies[0].held, 'the copy, in the folder as the update goes').toEqual([HELD])
    clockRuns()
  })

  it("(1) a change made while the held copy is written, then the keeper's round takes it out: the copy holds that change as the update goes", async () => {
    const a = await start()
    clockMoves()
    moveRefused(a)
    await vi.advanceTimersByTimeAsync(0)
    await restartAsRoundGoes(a, () => a.getState().updateSettings({ mewName: 'Pixie Three' }))
    expect(nameIn(sh.applies[0]?.text ?? sh.disk.get(HELD_PATH))).toBe('Pixie Three')
    clockRuns()
  })
})

describe('task 278: a download while a save round is on its way carries the window', () => {
  it('(3) the line\'s "download a copy" while the keeper\'s round has the rows on their way: the copy holds the window as the tap lands, those rows included', async () => {
    web()
    const a = await start()
    clockMoves()
    moveRefused(a)
    const line = await lineOn(a, (s) => {
      ls.refuse = true
      return chipOn('palette')(s)
    })
    expect(
      line.actions?.map((x) => x.label),
      'SPEC: the web line'
    ).toEqual(['download a copy', 'reload MEW'])
    io.refuse = false
    let release = () => {}
    io.gate = new Promise<void>((r) => (release = r))
    for (let i = 0; !io.waiting && i < 30; i++) await vi.advanceTimersByTimeAsync(1_000)
    expect(io.waiting, "SPEC: the keeper's round has the rows on their way").toBeGreaterThan(0)
    expect(stored('deck')?.dayKey, 'SPEC: still on their way').toBe(TODAY)
    const copy = new Promise<string>((r) => (files.got = r))
    void a.getState().nudgeAction(line.id, idOf(line, 'download a copy'))
    const json = await copy
    bothMoved(json)
    expect(nameIn(json)).toBe('Pixie Two')
    release()
    clockRuns()
  })

  it('(3) after "download a copy", one line says what the copy holds, and names no file: the browser names it', async () => {
    web()
    const a = await held()
    ls.refuse = true
    const line = (await after(a, chipOn('palette'))) as ChatMessage
    expect(line, 'SPEC: the tap waits').not.toBe('reload')
    const before = a.getState().chat.length
    const copy = new Promise<string>((r) => (files.got = r))
    await a.getState().nudgeAction(line.id, idOf(line, 'download a copy'))
    await copy
    await settle()
    expect(
      a
        .getState()
        .chat.slice(before)
        .map((m) => m.body)
    ).toEqual([DOWNLOADED])
    expect(
      a.getState().chat.find((m) => m.id === line.id)?.resolved,
      'its reload stays live'
    ).toBeFalsy()
  })
})

describe("task 276: rows still on their way keep the held copy, past the exit's share too", () => {
  /** the trouble line's copy, then the keeper's next round, sent: its writes
      wait at the port, so its rows are on their way and none is held */
  async function roundOnItsWay() {
    const a = await start()
    clockMoves()
    moveRefused(a)
    const line = await troubleLine(a)
    expect(heldFiles(), 'SPEC: the trouble line kept a copy').toEqual([HELD])
    io.refuse = false
    io.gate = new Promise<void>(() => {}) // the round never reaches the copy
    await vi.advanceTimersByTimeAsync(30_000) // the keeper's next round
    expect(io.waiting, 'SPEC: the round is on its way').toBeGreaterThan(0)
    return { a, line }
  }
  /** when the held copy (its text) was written */
  const heldAtOf = () =>
    (JSON.parse(sh.disk.get(HELD_PATH) ?? '{}') as { heldAt?: number }).heldAt ?? 0
  /** how many writes the shell is asked for at `path` from here */
  function writesTo(path: string): () => number {
    const fs = sh.win.__TAURI__.fs
    const write = fs.writeTextFile
    let n = 0
    fs.writeTextFile = (...a: Parameters<typeof write>) => {
      if (a[0] === path) n++
      return write(...a)
    }
    return () => n
  }

  it('(review M1) the shell\'s exit with the round still on its way when the share runs out: the copy keeps its held name, no line says "saved on this device", and the next start offers the copy', async () => {
    const { a, line } = await roundOnItsWay()
    let answered = false
    void sh.exit().then(() => (answered = true))
    await vi.advanceTimersByTimeAsync(1_500) // the exit's share for writes on their way
    await vi.waitFor(() => expect(answered, 'SPEC: the exit answers').toBe(true))
    expect(heldFiles(), 'the copy keeps its held name').toEqual([HELD])
    expect(
      a.getState().chat.find((m) => m.id === line.id)?.resolved,
      'the trouble line, whose rows are on their way'
    ).not.toBe('saved on this device')
    bothMoved(sh.disk.get(HELD_PATH))
    io.gate = null
    clockRuns()
    const b = await start()
    expect(offersIn(b).map((m) => m.body)).toEqual([OFFER(HELD, 'today 9:00')])
  })

  it('(review M1) the backup the round asked for, 30 s on, with that round still on its way: the copy is written again under its held name, and no line says "saved on this device"', async () => {
    const { a, line } = await roundOnItsWay()
    const at = heldAtOf()
    const backups = writesTo(`${LATEST}.tmp`)
    await vi.advanceTimersByTimeAsync(30_000) // the backup the round's send queued
    await vi.waitFor(() => expect(backups(), 'SPEC: that backup is written').toBeGreaterThan(0))
    await vi.waitFor(() =>
      expect(heldAtOf(), 'the copy, written again under its held name').toBeGreaterThan(at)
    )
    expect(heldFiles()).toEqual([HELD])
    expect(
      a.getState().chat.find((m) => m.id === line.id)?.resolved,
      'the trouble line, whose rows are on their way'
    ).not.toBe('saved on this device')
  })
})

describe('task 281: "Saved" waits for a write still on its way', () => {
  /** the block (its row) in a copy's text */
  const deckIn = (json: string | undefined) =>
    (JSON.parse(json ?? '{"blocks":[]}') as { blocks: Block[] }).blocks.find((b) => b.id === 'deck')
  /** a held block and held settings through the trouble line and its copy;
      then the owner's edit of that block, sent and held at the port, and
      the keeper's next round, which lands the settings: nothing is held,
      and the edit is on its way. `saidWith`: the block's row on this device
      each time "Saved" is said */
  async function editOnItsWay() {
    const a = await start()
    const saidWith: (Block | undefined)[] = []
    a.subscribe((st, before) => {
      const saved = (c: ChatMessage[]) => c.filter((m) => m.body === SAVED).length
      if (saved(st.chat) > saved(before.chat)) saidWith.push(stored('deck'))
    })
    clockMoves()
    io.refuse = true
    a.getState().dragMove('deck', NEXT, 11 * 60)
    a.getState().updateSettings({ mewName: 'Pixie Two' })
    const line = await troubleLine(a)
    expect(heldFiles(), 'SPEC: the trouble line kept a copy').toEqual([HELD])
    io.refuse = false
    let release = () => {}
    io.gated = /^putBlocks$/
    io.gate = new Promise<void>((open) => (release = open))
    a.getState().dragMove('deck', NEXT, 13 * 60) // the owner's edit of the held block
    await vi.advanceTimersByTimeAsync(30_000) // the keeper's next round
    expect(fakeDb.settings?.mewName, 'SPEC: the round landed the settings').toBe('Pixie Two')
    expect(io.waiting, 'SPEC: the edit is on its way').toBeGreaterThan(0)
    expect(stored('deck')?.dayKey, 'SPEC: the edit has not landed').toBe(TODAY)
    return { a, line, release, saidWith }
  }

  it('(1) the edit sent and nothing held: no "Saved", the copy keeps its held name with the edit in it, and the trouble line stays open', async () => {
    const { a, line, saidWith } = await editOnItsWay()
    expect(saidWith, 'no "Saved" while the edit is on its way').toEqual([])
    expect(heldFiles(), 'the copy keeps its held name').toEqual([HELD])
    expect(a.getState().chat.find((m) => m.id === line.id)?.resolved).not.toBe(
      'saved on this device'
    )
    expect(deckIn(sh.disk.get(HELD_PATH)), 'the copy holds the edit').toMatchObject({
      dayKey: NEXT,
      startMin: 13 * 60,
    })
  })

  it('(2) the edit lands: "Saved" is said once, with the edit on this device, and the copy ends', async () => {
    const { a, line, release, saidWith } = await editOnItsWay()
    release()
    await vi.waitFor(() =>
      expect(stored('deck'), 'SPEC: the edit lands').toMatchObject({ startMin: 13 * 60 })
    )
    await vi.waitFor(() => expect(saidWith.length, 'SPEC: "Saved" is said').toBeGreaterThan(0))
    expect(saidWith, '"Saved" once, said with the edit on this device').toEqual([
      expect.objectContaining({ dayKey: NEXT, startMin: 13 * 60 }),
    ])
    await vi.waitFor(() =>
      expect(sh.disk.has(`MEW/mew-backup-kept-${TODAY}.json`), 'the copy is kept').toBe(true)
    )
    expect(heldFiles()).toEqual([])
    expect(a.getState().chat.find((m) => m.id === line.id)?.resolved).toBe('saved on this device')
  })

  it('(3) the edit is refused and goes back to held: nothing says "Saved", the copy keeps its held name with the edit, and the next start offers it', async () => {
    const { a, line, release, saidWith } = await editOnItsWay()
    const before = io.refused
    io.refuse = true
    release()
    await vi.waitFor(() => expect(io.refused, 'SPEC: the edit is refused').toBeGreaterThan(before))
    await vi.advanceTimersByTimeAsync(0)
    expect(saidWith, 'nothing says "Saved"').toEqual([])
    expect(heldFiles(), 'the copy keeps its held name').toEqual([HELD])
    expect(a.getState().chat.find((m) => m.id === line.id)?.resolved).not.toBe(
      'saved on this device'
    )
    expect(deckIn(sh.disk.get(HELD_PATH)), 'the copy holds the edit').toMatchObject({
      dayKey: NEXT,
      startMin: 13 * 60,
    })
    io.gate = null
    clockRuns()
    const b = await start()
    expect(offersIn(b).map((m) => m.body)).toEqual([OFFER(HELD, 'today 9:00')])
  })
})

describe('task 307: in the desktop window, "download a copy" is saved by the shell, and its line says where', () => {
  /** the refused line on the desktop: the named line's reload, its copy refused */
  async function refusedLine(a: Store): Promise<ChatMessage> {
    const line = await leaveLine(a)
    sh.refuse.add(HELD_TEMP)
    const said = await after(a, (s) => s.getState().nudgeAction(line.id, idOf(line, 'reload MEW')))
    expect(said, 'SPEC: the page stays').not.toBe('reload')
    expect((said as ChatMessage).body, 'SPEC: the refused line').toBe(REFUSED_LINE)
    return said as ChatMessage
  }
  /** the held line's own "download a copy" (no reload with it), as the
      keeper posts it when the backup is refused too */
  function downloadLine(a: Store): ChatMessage {
    const line: ChatMessage = {
      id: `copy-line-${a.getState().chat.length}`,
      role: 'nudge',
      body: 'Your latest changes are held in this window. Keep MEW open, or download a copy now.',
      ts: Date.now(),
      nudgeType: 'storage',
      nudgeLabel: 'saving',
      actions: [{ id: 'download', label: 'download a copy', kind: 'primary' }],
    }
    a.setState({ chat: [...a.getState().chat, line] })
    return line
  }
  /** that line's "download a copy": the lines after it, once the shell has answered */
  async function downloadOn(a: Store, line: ChatMessage, asks = 1): Promise<ChatMessage[]> {
    const before = a.getState().chat.length
    await a.getState().nudgeAction(line.id, idOf(line, 'download a copy'))
    await vi.waitFor(() => expect(a.getState().chat.length).toBeGreaterThanOrEqual(before + asks))
    await settle()
    return a.getState().chat.slice(before)
  }
  const live = (a: Store, line: ChatMessage) =>
    !a.getState().chat.find((m) => m.id === line.id)?.resolved

  it("the window's copy: the shell is asked to save the day's file with the export's own json; one line names the file and Downloads, with \"show in folder\"; the refused line's reload still goes", async () => {
    const a = await held()
    const refused = await refusedLine(a)
    const webGot: string[] = []
    files.got = (json) => void webGot.push(json)
    const said = await downloadOn(a, refused)
    expect(sh.copies.map((c) => c.name)).toEqual([COPY])
    /* the store's export, the one the download always used: the same, but
       for the lines posted since the tap */
    type Export = { chat: ChatMessage[] } & Record<string, unknown>
    const got = JSON.parse(sh.copies[0].json) as Export
    const now = JSON.parse(await a.getState().exportData()) as Export
    const had = new Set(got.chat.map((m) => m.id))
    expect(got).toEqual({ ...now, chat: now.chat.filter((m) => had.has(m.id)) })
    bothMoved(sh.copies[0].json)
    expect(said.map((m) => m.body)).toEqual([SAVED_IN(COPY, WINDOW_HOLDS)])
    expect(said[0].actions?.map((x) => x.label)).toEqual(['show in folder'])
    expect(webGot, 'no webview download on the desktop').toEqual([])
    const reloaded = new Promise<void>((r) => (onReload = r))
    void a.getState().nudgeAction(refused.id, idOf(refused, 'reload MEW'))
    await reloaded
    expect(reloads).toBe(1)
  })

  it("the screen's copy, when this device reads nothing: the same, saying it holds what the window shows", async () => {
    const a = await held()
    const refused = await refusedLine(a)
    io.noExport = true
    const said = await downloadOn(a, refused)
    expect(sh.copies.map((c) => c.name)).toEqual([COPY])
    bothMoved(sh.copies[0].json)
    expect(said.map((m) => m.body)).toEqual([SAVED_IN(COPY, SCREEN_HOLDS)])
  })

  it('a second copy the same day is named by the shell, and the line says that name', async () => {
    const a = await held()
    const refused = await refusedLine(a)
    await downloadOn(a, refused)
    const said = await downloadOn(a, refused)
    const second = `mew-backup-${TODAY} (2).json`
    expect(said.map((m) => m.body)).toEqual([SAVED_IN(second, WINDOW_HOLDS)])
  })

  it('"show in folder" asks the shell to show that exact file, and stays live for another look', async () => {
    const a = await held()
    const said = await downloadOn(a, downloadLine(a))
    const saved = said.find((m) => m.actions?.some((x) => x.label === 'show in folder'))!
    expect(saved, 'SPEC: the saved line offers "show in folder"').toBeDefined()
    await a.getState().nudgeAction(saved.id, idOf(saved, 'show in folder'))
    await a.getState().nudgeAction(saved.id, idOf(saved, 'show in folder'))
    expect(sh.reveals).toEqual([COPY, COPY])
    expect(live(a, saved)).toBe(true)
  })

  it('a copy the shell shows no more (saved before MEW started) gets its place in words', async () => {
    const a = await held()
    const said = await downloadOn(a, downloadLine(a))
    const saved = said.find((m) => m.actions?.some((x) => x.label === 'show in folder'))!
    expect(saved, 'SPEC: the saved line offers "show in folder"').toBeDefined()
    const core = sh.win.__TAURI__.core
    const real = core.invoke
    core.invoke = async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'reveal_saved_copy') throw 'saved before MEW started'
      return real(cmd, args)
    }
    const before = a.getState().chat.length
    await a.getState().nudgeAction(saved.id, idOf(saved, 'show in folder'))
    await settle()
    expect(
      a
        .getState()
        .chat.slice(before)
        .map((m) => m.body)
    ).toEqual([`${COPY} was saved in Downloads.`])
  })

  it('with MEW\'s desktop side out, "download a copy" is the webview\'s download, as before the shell wrote copies: the line says what was handed over, and the tap settles (review m1)', async () => {
    vi.doMock('../../adapters/desktopShell', () => {
      throw new TypeError('Failed to fetch dynamically imported module')
    })
    try {
      const a = await held()
      const webGot: string[] = []
      files.got = (json) => void webGot.push(json)
      const line = downloadLine(a)
      const said = await downloadOn(a, line)
      expect(webGot, 'the webview download ran, once').toHaveLength(1)
      bothMoved(webGot[0])
      expect(sh.copies, 'the shell is out of reach').toEqual([])
      expect(said.map((m) => m.body)).toEqual([HANDED(COPY, WINDOW_HOLDS)])
      expect(said[0].actions ?? []).toEqual([])
      expect(live(a, line), 'the tap settles, as a download did').toBe(false)
    } finally {
      vi.doUnmock('../../adapters/desktopShell')
    }
  })

  it('the tapped line settles once the copy is saved, and not before', async () => {
    const a = await held()
    const line = downloadLine(a)
    void a.getState().nudgeAction(line.id, idOf(line, 'download a copy'))
    expect(live(a, line), 'while the shell writes').toBe(true)
    await vi.waitFor(() => expect(sh.copies.length).toBe(1))
    await settle()
    expect(a.getState().chat.find((m) => m.id === line.id)?.resolved).toBe('download a copy')
  })

  it('a refused copy says why where it was tapped, with no "Saved" and no folder, and the tap stays live; the next tap saves', async () => {
    const a = await held()
    const line = downloadLine(a)
    sh.copy.refusal = 'Access is denied. (os error 5)'
    const said = await downloadOn(a, line)
    expect(said.map((m) => m.body)).toEqual([REFUSED_COPY('Access is denied. (os error 5)')])
    expect(said.some((m) => m.actions?.some((x) => x.label === 'show in folder'))).toBe(false)
    expect(live(a, line)).toBe(true)
    sh.copy.refusal = null
    const again = await downloadOn(a, line)
    expect(again.map((m) => m.body)).toEqual([SAVED_IN(COPY, WINDOW_HOLDS)])
    expect(sh.copies.map((c) => c.name)).toEqual([COPY])
  })

  it('a second tap while the shell writes asks for one copy', async () => {
    const a = await held()
    const line = downloadLine(a)
    void a.getState().nudgeAction(line.id, idOf(line, 'download a copy'))
    void a.getState().nudgeAction(line.id, idOf(line, 'download a copy'))
    await vi.waitFor(() => expect(sh.copies.length).toBe(1))
    await settle()
    expect(sh.copies.length).toBe(1)
  })

  it('keys stay out: a key-shaped value made at run time is in no copy the shell gets, from the export or from the screen', async () => {
    const key = ['sk', 'ant', Math.random().toString(36).slice(2, 12)].join('-')
    const token = ['brain', Math.random().toString(36).slice(2, 12)].join('-')
    fakeDb.settings = { ...fakeDb.settings!, anthropicKey: key, brainToken: token }
    const a = await held()
    a.getState().updateSettings({ openaiKey: `${key}-openai` })
    const line = downloadLine(a)
    await downloadOn(a, line)
    io.noExport = true
    await downloadOn(a, downloadLine(a))
    expect(sh.copies).toHaveLength(2)
    for (const c of sh.copies) {
      expect(c.json).not.toContain(key)
      expect(c.json).not.toContain(token)
    }
  })

  it("the whole path, which carries the system user's name, is in no stored text: the chat, the files the shell keeps, the journal, the log", async () => {
    const logged: string[] = []
    const spies = (['error', 'warn', 'info', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map((x) => (x instanceof Error ? x.message : JSON.stringify(x))).join(' '))
      })
    )
    try {
      const a = await held()
      const refused = await refusedLine(a)
      await downloadOn(a, refused)
      const saved = a
        .getState()
        .chat.find((m) => m.actions?.some((x) => x.label === 'show in folder'))!
      expect(saved, 'SPEC: the saved line offers "show in folder"').toBeDefined()
      await a.getState().nudgeAction(saved.id, idOf(saved, 'show in folder'))
      sh.copy.refusal = 'Access is denied. (os error 5)'
      await downloadOn(a, refused)
      /* the window's close keeps a held copy of everything, the chat too */
      sh.refuse.clear()
      sh.close()
      await settle()
      const kept = [...sh.disk.values()].join('\n')
      expect(kept, 'SPEC: the kept files hold the line').toContain(`Saved ${COPY} in Downloads`)
      const stored = [JSON.stringify(a.getState().chat), kept, ls.dump(), ...logged]
      for (const text of stored) expect(text).not.toContain(USER)
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
  })

  it("in a plain browser the download is the browser's, as before: no shell is asked", async () => {
    web()
    const a = await start()
    const line = downloadLine(a)
    const copy = new Promise<string>((r) => (files.got = r))
    await a.getState().nudgeAction(line.id, idOf(line, 'download a copy'))
    await copy
    await settle()
    expect(sh.copies).toEqual([])
    expect(a.getState().chat.at(-1)?.body).toBe(DOWNLOADED)
  })
})
