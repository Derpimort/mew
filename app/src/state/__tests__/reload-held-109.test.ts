/* Task 109: "reload MEW" while the write keeper holds rows this device
   refused. A reload takes what the keeper holds across in the close journal
   (task 139, written at pagehide into localStorage), and the next start lays
   it. When localStorage refuses the journal too, the tap waits: one line
   says where the changes are, with a copy first ("download a copy", or on
   the desktop the backup written first) and then the line's own "reload
   MEW". Every surface that offers the reload goes through it: a part that
   loads on first use, the brain's recall, and the "reload MEW" buttons
   (Settings, the week). A start is a fresh copy of the app's modules over
   the same storage and the same localStorage; a reload is pagehide, then a
   start. Neutral fixtures. Rows red first; the guards hold on the head. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Block, type ChatMessage } from '../../domain/types'
import { addDaysKey, dayKey } from '../../domain/time'
import { nudgesAskedAgain } from '../../domain/choices'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  notifyMock,
  scriptedModel,
  storageMock,
} from './storeHarness'
import { memStorage } from './memStorage'

/* storage: block and settings writes refuse while `io.refuse` is set, as a
   full disk does, and a restore's import while `io.refuseImport` is. A page
   gone (a later start made its own port) writes nothing more, so a closed
   page's retries never reach the next page's storage or the next test's.
   `landed` hears each block write that lands. While `io.gate` is set, a
   refused write waits on it first (a retry round on its way), and `asked`
   hears it start. The export holds every table, as a backup does (settings
   without the brain's token), and an import writes the backup's tables as
   they came, each cleared first, as storage.ts importJson does. */
const io = vi.hoisted(() => ({
  refuse: false,
  refuseImport: false,
  page: 0,
  landed: () => {},
  gate: null as Promise<void> | null,
  asked: () => {},
}))
vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  return {
    ...real,
    createDexieStorage: () => {
      const page = ++io.page
      const port = real.createDexieStorage() as unknown as Record<string, unknown>
      const TABLES = ['blocks', 'captures', 'chat', 'memory'] as const
      port.exportJson = async () => {
        const { brainToken: _token, ...settings } = fakeDb.settings ?? DEFAULT_SETTINGS
        const tables = Object.fromEntries(TABLES.map((t) => [t, [...fakeDb[t].values()]]))
        return JSON.stringify({ ...tables, settings })
      }
      port.importJson = async (json: string) => {
        const backup = JSON.parse(json) as Record<(typeof TABLES)[number], { id: string }[]>
        for (const t of TABLES) {
          fakeDb[t].clear()
          for (const row of backup[t] ?? []) fakeDb[t].set(row.id, row)
        }
      }
      for (const [k, v] of Object.entries(port))
        if (typeof v === 'function' && /^(put|delete|fold|importJson)/.test(k))
          port[k] = async (...a: unknown[]) => {
            if (page !== io.page) return new Promise(() => {})
            if (io.refuseImport && k === 'importJson')
              throw new DOMException('the disk is full', 'QuotaExceededError')
            if (io.refuse && /^(putBlocks|deleteBlocks|putSettings)$/.test(k)) {
              if (io.gate) {
                io.asked()
                await io.gate
              }
              throw new DOMException('the disk is full', 'QuotaExceededError')
            }
            const out: unknown = await (v as (...x: unknown[]) => unknown)(...a)
            if (/Blocks$/.test(k)) io.landed()
            return out
          }
      return port
    },
  }
})
/* the desktop shell: off unless `desk.tauri`. Documents/MEW is `desk.disk`
   (file name → its text): every backup writes mew-backup.json, and the day's
   first one the dated copy too; a held copy takes its own name, the next free
   one that day, and they list as the shell lists them, by day, then by
   number (review round 3: a freed name is taken again); its answer renames
   it to a kept name (refused while
   `refuseRename` is set, as a rename the disk refuses). `closes` are this
   start's close handlers, each as the shell holds it, and `flush` is the
   window's close: as the shell does, it runs every handler that has work. */
const desk = vi.hoisted(() => ({
  tauri: false,
  day: '',
  disk: new Map<string, string>(),
  latest: 0,
  refuseRename: false,
  closes: [] as [() => boolean, () => Promise<void>][],
  flush: async (): Promise<void> => {
    await Promise.allSettled(desk.closes.filter(([dirty]) => dirty()).map(([, run]) => run()))
  },
}))
vi.mock('../../adapters/desktop', () => {
  const free = (stem: string) => {
    let name = `${stem}.json`
    for (let n = 2; desk.disk.has(name); n++) name = `${stem}-${n}.json`
    return name
  }
  return {
    ...desktopMock(),
    isTauri: () => desk.tauri,
    backupPath: (file = 'mew-backup.json') => `Documents/MEW/${file}`,
    writeBackup: async (json: string, opts: { dated?: boolean } = {}) => {
      desk.disk.set('mew-backup.json', json)
      desk.latest++
      if (opts.dated !== false) desk.disk.set(`mew-backup-${desk.day}.json`, json)
      return true
    },
    readBackup: async (file = 'mew-backup.json') => desk.disk.get(file) ?? null,
    hasBackup: async (file = 'mew-backup.json') => desk.disk.has(file),
    keepHeldCopy: async (json: string, own?: string) => {
      const name = own ?? free(`mew-backup-held-${desk.day}`)
      desk.disk.set(name, json)
      return name
    },
    heldCopies: async () => {
      const order = (f: string) => {
        const [, day, n] = /^mew-backup-held-(\d{4}-\d{2}-\d{2})(?:-(\d+))?\.json$/.exec(f)!
        return `${day}/${String(Number(n ?? 1)).padStart(6, '0')}`
      }
      return [...desk.disk.keys()]
        .filter((f) => f.startsWith('mew-backup-held-'))
        .sort((a, b) => order(a).localeCompare(order(b)))
    },
    endHeldCopy: async (file: string) => {
      if (desk.refuseRename) return null
      const name = free(`mew-backup-kept-${desk.day}`)
      desk.disk.set(name, desk.disk.get(file)!)
      desk.disk.delete(file)
      return name
    },
    registerCloseFlush: (dirty: () => boolean, flush: () => Promise<void>) => {
      desk.closes.push([dirty, flush])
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

const AT = new Date(2026, 11, 30, 9, 0) // a Wednesday, 09:00
const TODAY = dayKey(AT)
const NEXT = addDaysKey(TODAY, 1)
const HELD = `mew-backup-held-${TODAY}.json`
const TOKEN = 'brain-token-109'
const JOURNAL = 'mew-close-journal'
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

/** the line the tap says while localStorage refuses the journal: where the
    changes are, and how the copy comes back after the reload (review m1) */
const LINE =
  'Your latest changes live in this window for now: a reload starts from this device\'s copy, which is from before them. Download a copy first, then reload MEW; once this device takes writes again, "restore…" under Backup & restore in Settings brings that copy back.'
/** ... on the desktop, once a copy of its own is written (review M1) */
const DESKTOP_LINE = `Your latest changes live in this window for now, and everything from this window is safe in Documents/MEW/${HELD}, written just now. A reload starts from this device's copy, which is from before them, and the next start offers that file back.`
/** the start's offer of a held copy, and its two answers */
/** ... each named by when it was written (review round 2, m1): "today 9:00"
    for a copy written today at 09:00; a copy that holds no time names the
    day in its name */
const OFFER = (file: string, when: string) =>
  `Your changes from ${when} are kept in Documents/MEW/${file}. Bringing them back restores that copy, with a way back to this one.`
const KEPT = (file: string) => `Kept in the folder as Documents/MEW/${file}.`
const STAYS = (file: string) =>
  `Documents/MEW/${file} stays in the folder as it is, and the next start offers it again.`

let ls: ReturnType<typeof memStorage>
let page: EventTarget
let reloads = 0
let onReload = () => {}

async function start() {
  vi.resetModules()
  desk.closes = [] // the page before it is gone, its handlers with it
  page = new EventTarget()
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page))
  vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page))
  const { useMew } = await import('../store')
  useMew.setState({ lastTickDay: TODAY, nowMs: AT.getTime(), lastActivityMs: AT.getTime() })
  await useMew.getState().hydrate()
  return useMew
}
type Store = Awaited<ReturnType<typeof start>>

/** writes refused: two blocks held, the walk moved twice (the later move is
    the one held), and a settings change held beside them */
async function held() {
  const a = await start()
  io.refuse = true
  a.getState().dragMove('deck', NEXT, 11 * 60)
  a.getState().dragMove('walk', NEXT, 13 * 60)
  a.getState().dragMove('walk', NEXT, 15 * 60)
  a.getState().updateSettings({ mewName: 'Pixie Two' })
  const { writesSettled } = await import('../pendingWrites')
  await writesSettled()
  expect(stored('deck')?.dayKey, 'SPEC: the moves are refused').toBe(TODAY)
  expect(stored('walk')?.startMin, 'SPEC: the moves are refused').toBe(12 * 60)
  return a
}
const stored = (id: string) => (fakeDb.blocks as Map<string, Block>).get(id)
const bothMoved = (rows: { id: string; dayKey: string; startMin: number }[]) => {
  expect(rows.find((b) => b.id === 'deck')).toMatchObject({ dayKey: NEXT, startMin: 11 * 60 })
  expect(rows.find((b) => b.id === 'walk')).toMatchObject({ dayKey: NEXT, startMin: 15 * 60 })
}
const idOf = (m: ChatMessage, label: string) => m.actions!.find((x) => x.label === label)!.id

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
/** a reload line's chip, as a part that loads on first use posts it */
const chipOn = (line: 'palette' | 'brain') => async (s: Store) => {
  const { NOT_LOADED } = await import('../firstUse')
  s.getState().noteNotLoaded(NOT_LOADED[line])
  const offer = s.getState().chat.at(-1)!
  return s.getState().nudgeAction(offer.id, idOf(offer, 'reload MEW'))
}
/** the "reload MEW" buttons (Settings, the week) */
const button = async () => {
  const { reloadMew } = await import('../reloadMew')
  const { writesSettled } = await import('../pendingWrites')
  return reloadMew(writesSettled)
}

/** the file a desktop line says the changes are safe in */
const named = (line: ChatMessage) =>
  /safe in Documents\/MEW\/(\S+?\.json),/.exec(line.body)?.[1] ?? ''
/** a turn's promises and the store's own short waits, run out */
const settle = async () => {
  await vi.dynamicImportSettled()
  await new Promise<void>((r) => setTimeout(r, 50))
}
/** the start's offers of a held copy: a line whose chips answer it, live
    (review round 3: a card an earlier start posted stays in the chat, and a
    later card that asks the same makes it inert, as the chat shows it) */
const offersIn = (s: Store) => {
  const chat = s.getState().chat
  const inert = nudgesAskedAgain(chat)
  return chat.filter(
    (m) =>
      m.actions?.some((x) => x.label === 'keep it in the folder') && !m.resolved && !inert.has(m.id)
  )
}
/** the line's own "reload MEW", then the next start */
async function reloadFrom(a: Store, line: ChatMessage): Promise<Store> {
  const reloaded = new Promise<void>((r) => (onReload = r))
  void a.getState().nudgeAction(line.id, idOf(line, 'reload MEW'))
  await reloaded
  return start()
}
/** rows held, the journal refused, the line's own reload: the next start */
async function reloadedAfterLeave(): Promise<Store> {
  const a = await held()
  ls.refuse = true
  const line = (await after(a, chipOn('palette'))) as ChatMessage
  expect(line, 'SPEC: the tap waits').not.toBe('reload')
  return reloadFrom(a, line)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AT)
  ls = memStorage()
  vi.stubGlobal('localStorage', ls)
  io.refuse = false
  io.refuseImport = false
  io.landed = () => {}
  io.gate = null
  io.asked = () => {}
  desk.tauri = false
  desk.day = TODAY
  desk.refuseRename = false
  desk.disk = new Map()
  desk.latest = 0
  desk.closes = []
  files.got = () => {}
  reloads = 0
  onReload = () => {}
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
  fakeDb.settings = {
    ...DEFAULT_SETTINGS,
    mewName: 'Pixie',
    brainToken: TOKEN,
    backupDatedDay: TODAY,
  }
  scriptedModel.reset()
})
afterEach(() => {
  io.refuse = false
  io.refuseImport = false
  io.gate = null
  io.page++ // the last page writes nothing more
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('task 109: "reload MEW" with rows the write keeper holds', () => {
  it('(guard) the reload carries them in the journal: the next start holds both, and they land once writes return, the later move winning', async () => {
    const a = await held()
    expect(await after(a, chipOn('palette'))).toBe('reload')
    const journal = ls.getItem(JOURNAL)
    expect(journal, 'SPEC: the reload wrote the journal').not.toBeNull()
    expect(JSON.parse(journal!).rows.settings?.settings?.mewName).toBe('Pixie Two')
    expect(journal).not.toContain(TOKEN)
    const b = await start()
    bothMoved(b.getState().blocks)
    expect(b.getState().settings.mewName).toBe('Pixie Two')
    expect(stored('walk')?.startMin, 'SPEC: still refused at the start').toBe(12 * 60)
    /* the keeper holds them again, and its next round lands them */
    const landed = new Promise<void>((r) => {
      io.landed = () => {
        if (stored('walk')?.startMin === 15 * 60) r()
      }
    })
    io.refuse = false
    await landed
    bothMoved([...(fakeDb.blocks as Map<string, Block>).values()])
  })

  it('(guard) with nothing held, a localStorage that refuses changes nothing: the reload goes', async () => {
    const a = await start()
    ls.refuse = true
    expect(await after(a, chipOn('palette'))).toBe('reload')
  })

  it.each([
    ['a part that loads on first use (the palette)', chipOn('palette')],
    ["the brain's recall", chipOn('brain')],
    ['a "reload MEW" button (Settings)', button],
  ])(
    'localStorage refuses the journal: the tap on %s waits, with one line and its two chips',
    async (surface, tap) => {
      const a = await held()
      ls.refuse = true
      if (surface.includes('button')) a.getState().setPage('settings')
      const said = await after(a, tap)
      expect(said, 'the tap waits').not.toBe('reload')
      const line = said as ChatMessage
      expect(line.body).toBe(LINE)
      expect(line.actions?.map((x) => x.label)).toEqual(['download a copy', 'reload MEW'])
      expect(reloads).toBe(0)
      bothMoved(a.getState().blocks)
      /* the line is in the chat, on the week */
      expect(a.getState().page).toBe('week')
    }
  )

  it('the line\'s "download a copy" holds both changes and no token, and leaves the line\'s "reload MEW" live', async () => {
    const a = await held()
    ls.refuse = true
    const line = (await after(a, chipOn('palette'))) as ChatMessage
    expect(line, 'SPEC: the tap waits').not.toBe('reload')
    const copy = new Promise<string>((r) => (files.got = r))
    await a.getState().nudgeAction(line.id, idOf(line, 'download a copy'))
    const json = await copy
    bothMoved((JSON.parse(json) as { blocks: Block[] }).blocks)
    expect(json).toContain('Pixie Two')
    expect(json).not.toContain(TOKEN)
    expect(a.getState().chat.find((m) => m.id === line.id)?.resolved).toBeFalsy()
    expect(reloads).toBe(0)
  })

  it('the line\'s "reload MEW" reloads', async () => {
    const a = await held()
    ls.refuse = true
    const line = (await after(a, chipOn('palette'))) as ChatMessage
    expect(line, 'SPEC: the tap waits').not.toBe('reload')
    const reloaded = new Promise<void>((r) => (onReload = r))
    void a.getState().nudgeAction(line.id, idOf(line, 'reload MEW'))
    await reloaded
    expect(reloads).toBe(1)
  })

  it('on the desktop a copy of its own is written first, holding both changes; the line names it', async () => {
    desk.tauri = true
    const a = await held()
    ls.refuse = true
    const said = await after(a, chipOn('palette'))
    expect(said, 'the tap waits').not.toBe('reload')
    const line = said as ChatMessage
    expect(line.body).toBe(DESKTOP_LINE)
    expect(line.actions?.map((x) => x.label)).toEqual(['open the folder', 'reload MEW'])
    bothMoved((JSON.parse(desk.disk.get(HELD) ?? '{"blocks":[]}') as { blocks: Block[] }).blocks)
    expect(reloads).toBe(0)
  })

  it('(guard) on the desktop the copy the line names holds the settings change and no key or token', async () => {
    desk.tauri = true
    const a = await held()
    ls.refuse = true
    const line = (await after(a, chipOn('palette'))) as ChatMessage
    expect(line, 'SPEC: the tap waits').not.toBe('reload')
    const copy = desk.disk.get(named(line))
    expect(copy, 'SPEC: the file the line names is there').toBeDefined()
    expect(copy).toContain('Pixie Two')
    expect(copy).not.toContain(TOKEN)
  })

  it("on the desktop the copy the line names outlives the next start's first backup, holding both changes", async () => {
    desk.tauri = true
    const a = await held()
    ls.refuse = true
    const line = (await after(a, chipOn('palette'))) as ChatMessage
    expect(line, 'SPEC: the tap waits').not.toBe('reload')
    const file = named(line)
    const b = await reloadFrom(a, line)
    /* the next start's first backup: a change, then the close's flush */
    const before = desk.latest
    b.getState().updateSettings({ mewName: 'Pixie Three' })
    await desk.flush()
    expect(desk.latest, "SPEC: the next start's backup is written").toBe(before + 1)
    bothMoved((JSON.parse(desk.disk.get(file) ?? '{"blocks":[]}') as { blocks: Block[] }).blocks)
  })

  it('on the desktop the next start offers that copy back in one line, with its two answers', async () => {
    desk.tauri = true
    const a = await held()
    ls.refuse = true
    const line = (await after(a, chipOn('palette'))) as ChatMessage
    expect(line, 'SPEC: the tap waits').not.toBe('reload')
    const b = await reloadFrom(a, line)
    const offers = offersIn(b)
    expect(offers.map((m) => m.body)).toEqual([OFFER(HELD, 'today 9:00')])
    expect(offers[0].actions?.map((x) => x.label)).toEqual([
      'bring them back',
      'keep it in the folder',
    ])
  })

  /* review round 2 (m1): every copy no answer has ended is offered, the
     newest first; a newer copy starts from the device's copy, so it holds
     none of an older one's changes */
  it('of two held copies, a start offers both, the newer first; a copy that holds no time names its day', async () => {
    desk.tauri = true
    desk.disk.set(HELD, '{"blocks":[]}')
    desk.disk.set(`mew-backup-held-${TODAY}-2.json`, '{"blocks":[]}')
    const a = await start()
    expect(offersIn(a).map((m) => m.body)).toEqual([
      OFFER(`mew-backup-held-${TODAY}-2.json`, 'today'),
      OFFER(HELD, 'today'),
    ])
  })

  it('a copy whose restore was refused is offered again beside a newer one: the next start offers both, each with its time', async () => {
    desk.tauri = true
    const b = await reloadedAfterLeave()
    const first = offersIn(b)[0]
    expect(first, 'SPEC: the start offers the copy').toBeDefined()
    io.refuseImport = true
    await b.getState().nudgeAction(first.id, idOf(first, 'bring them back'))
    await settle()
    expect(b.getState().chat.at(-1)?.body, 'SPEC: the copy stays').toBe(STAYS(HELD))
    io.refuseImport = false
    /* an hour on, the second start moves the deck again, still refused, and
       its own reload line keeps a second copy */
    vi.setSystemTime(new Date(AT.getTime() + 60 * 60_000))
    b.getState().dragMove('deck', NEXT, 13 * 60)
    const { writesSettled } = await import('../pendingWrites')
    await writesSettled()
    const line = (await after(b, chipOn('palette'))) as ChatMessage
    expect(line, 'SPEC: the tap waits').not.toBe('reload')
    const second = named(line)
    expect(second, 'SPEC: a second copy').toBe(`mew-backup-held-${TODAY}-2.json`)
    const c = await reloadFrom(b, line)
    expect(offersIn(c).map((m) => m.body)).toEqual([
      OFFER(second, 'today 10:00'),
      OFFER(HELD, 'today 9:00'),
    ])
  })

  /* review round 3 (n1): an answered copy frees its name, and the next copy
     takes it; the newest is still offered first, by when each was written */
  it('a copy that takes a name an answered one freed is offered first: the newest first, by when each was written', async () => {
    desk.tauri = true
    const { writesSettled } = await import('../pendingWrites')
    const b = await reloadedAfterLeave() // A, at 9:00
    vi.setSystemTime(new Date(AT.getTime() + 60 * 60_000))
    b.getState().dragMove('deck', NEXT, 13 * 60)
    await writesSettled()
    const lineB = (await after(b, chipOn('palette'))) as ChatMessage
    expect(lineB, 'SPEC: the tap waits').not.toBe('reload')
    const B = named(lineB)
    expect(B, 'SPEC: B, a second copy').toBe(`mew-backup-held-${TODAY}-2.json`)
    const c = await reloadFrom(b, lineB)
    const a = offersIn(c).find((m) => m.body === OFFER(HELD, 'today 9:00'))
    expect(a, 'SPEC: the start offers A').toBeDefined()
    await c.getState().nudgeAction(a!.id, idOf(a!, 'keep it in the folder'))
    await settle()
    expect(desk.disk.has(HELD), 'SPEC: A is answered, its name free').toBe(false)
    vi.setSystemTime(new Date(AT.getTime() + 2 * 60 * 60_000))
    c.getState().dragMove('deck', NEXT, 14 * 60)
    await writesSettled()
    const lineC = (await after(c, chipOn('palette'))) as ChatMessage
    expect(lineC, 'SPEC: the tap waits').not.toBe('reload')
    expect(named(lineC), 'SPEC: C takes the name A freed').toBe(HELD)
    const d = await reloadFrom(c, lineC)
    expect(offersIn(d).map((m) => m.body)).toEqual([
      OFFER(HELD, 'today 11:00'),
      OFFER(B, 'today 10:00'),
    ])
  })

  it('"bring them back" restores the copy, with both changes; the copy is kept under a kept name, and the next start offers none', async () => {
    desk.tauri = true
    const b = await reloadedAfterLeave()
    io.refuse = false // this device takes writes again
    const offer = offersIn(b)[0]
    expect(offer, 'SPEC: the start offers the copy').toBeDefined()
    await b.getState().nudgeAction(offer.id, idOf(offer, 'bring them back'))
    await settle()
    bothMoved(b.getState().blocks)
    bothMoved([...(fakeDb.blocks as Map<string, Block>).values()])
    expect(desk.disk.has(HELD)).toBe(false)
    bothMoved(
      (
        JSON.parse(desk.disk.get(`mew-backup-kept-${TODAY}.json`) ?? '{"blocks":[]}') as {
          blocks: Block[]
        }
      ).blocks
    )
    expect(offersIn(await start())).toEqual([])
  })

  it('"keep it in the folder" renames the copy to a kept name, says so, and the next start offers none', async () => {
    desk.tauri = true
    const b = await reloadedAfterLeave()
    const offer = offersIn(b)[0]
    expect(offer, 'SPEC: the start offers the copy').toBeDefined()
    await b.getState().nudgeAction(offer.id, idOf(offer, 'keep it in the folder'))
    await settle()
    const kept = `mew-backup-kept-${TODAY}.json`
    expect(b.getState().chat.at(-1)?.body).toBe(KEPT(kept))
    expect(desk.disk.has(HELD)).toBe(false)
    bothMoved((JSON.parse(desk.disk.get(kept) ?? '{"blocks":[]}') as { blocks: Block[] }).blocks)
    expect(offersIn(await start())).toEqual([])
  })

  it('a restore that cannot land leaves the copy as it is, says so, and the next start offers it again', async () => {
    desk.tauri = true
    const b = await reloadedAfterLeave()
    const offer = offersIn(b)[0]
    expect(offer, 'SPEC: the start offers the copy').toBeDefined()
    io.refuseImport = true
    await b.getState().nudgeAction(offer.id, idOf(offer, 'bring them back'))
    await settle()
    expect(b.getState().chat.at(-1)?.body).toBe(STAYS(HELD))
    expect(desk.disk.has(HELD)).toBe(true)
    expect(offersIn(await start()).map((m) => m.body)).toEqual([OFFER(HELD, 'today 9:00')])
  })

  /* review round 2 (n1): the restore landed, and the rename after it did
     not: the copy keeps its held name, so the next start offers it again,
     and the line says so */
  it('a restore that lands while the rename is refused says the copy stays, and the next start offers it again', async () => {
    desk.tauri = true
    const b = await reloadedAfterLeave()
    io.refuse = false // this device takes writes again
    const offer = offersIn(b)[0]
    expect(offer, 'SPEC: the start offers the copy').toBeDefined()
    desk.refuseRename = true
    await b.getState().nudgeAction(offer.id, idOf(offer, 'bring them back'))
    await settle()
    bothMoved(b.getState().blocks)
    expect(b.getState().chat.at(-1)?.body).toBe(STAYS(HELD))
    expect(desk.disk.has(HELD)).toBe(true)
    expect(offersIn(await start()).map((m) => m.body)).toEqual([OFFER(HELD, 'today 9:00')])
  })

  it('(guard) a start with no held copy offers none, on the desktop and on the web', async () => {
    desk.tauri = true
    expect(offersIn(await start())).toEqual([])
    desk.tauri = false
    desk.disk.set(HELD, '{"blocks":[]}')
    expect(offersIn(await start())).toEqual([])
  })

  it('(guard) a tap while a retry round is on its way waits for the round, then says the line', async () => {
    const a = await held()
    ls.refuse = true
    /* the keeper's next round sends what it holds: its writes on their way */
    let release = () => {}
    io.gate = new Promise<void>((r) => (release = r))
    await new Promise<void>((r) => (io.asked = r))
    const said = after(a, chipOn('palette'))
    await settle()
    expect(reloads, 'the tap waits for the round').toBe(0)
    release()
    const line = await said
    expect(line, 'the tap waits').not.toBe('reload')
    expect((line as ChatMessage).payload?.leave, 'the line').toBe(1)
  })

  it('the line is said once while it is open: two misses and two taps give one line', async () => {
    const a = await held()
    ls.refuse = true
    const first = await after(a, chipOn('palette'))
    expect(first, 'SPEC: the tap waits').not.toBe('reload')
    await chipOn('brain')(a)
    await settle()
    expect(reloads, 'SPEC: the second tap waits too').toBe(0)
    expect(a.getState().chat.filter((m) => m.payload?.leave)).toHaveLength(1)
  })
})
