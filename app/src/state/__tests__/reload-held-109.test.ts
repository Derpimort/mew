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
   full disk does. A page gone (a later start made its own port) writes
   nothing more, so a closed page's retries never reach the next page's
   storage or the next test's. `landed` hears each block write that lands. */
const io = vi.hoisted(() => ({ refuse: false, page: 0, landed: () => {} }))
vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  return {
    ...real,
    createDexieStorage: () => {
      const page = ++io.page
      const port = real.createDexieStorage() as unknown as Record<string, unknown>
      for (const [k, v] of Object.entries(port))
        if (typeof v === 'function' && /^(put|delete|fold)/.test(k))
          port[k] = async (...a: unknown[]) => {
            if (page !== io.page) return new Promise(() => {})
            if (io.refuse && /^(putBlocks|deleteBlocks|putSettings)$/.test(k))
              throw new DOMException('the disk is full', 'QuotaExceededError')
            const out: unknown = await (v as (...x: unknown[]) => unknown)(...a)
            if (/Blocks$/.test(k)) io.landed()
            return out
          }
      return port
    },
  }
})
/* the desktop shell: off unless `desk.tauri`; its backups are kept here */
const desk = vi.hoisted(() => ({
  tauri: false,
  backups: [] as string[],
  path: 'Documents/MEW/mew-backup.json',
}))
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  isTauri: () => desk.tauri,
  writeBackup: async (json: string) => {
    desk.backups.push(json)
    return true
  },
  backupPath: () => desk.path,
}))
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
const BACKUP = desk.path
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

/** the line the tap says while localStorage refuses the journal */
const LINE =
  "Your latest changes live in this window for now: a reload starts from this device's copy, which is from before them. Download a copy first, then reload MEW."
/** ... on the desktop, once the backup is written */
const DESKTOP_LINE = `Your latest changes live in this window for now, and everything from this window is safe in ${BACKUP}, written just now. A reload starts from this device's copy, which is from before them.`

let ls: ReturnType<typeof memStorage>
let page: EventTarget
let reloads = 0
let onReload = () => {}

async function start() {
  vi.resetModules()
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

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AT)
  ls = memStorage()
  vi.stubGlobal('localStorage', ls)
  io.refuse = false
  io.landed = () => {}
  desk.tauri = false
  desk.backups = []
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

  it('the line\'s "reload MEW" reloads, the copy taken', async () => {
    const a = await held()
    ls.refuse = true
    const line = (await after(a, chipOn('palette'))) as ChatMessage
    expect(line, 'SPEC: the tap waits').not.toBe('reload')
    const reloaded = new Promise<void>((r) => (onReload = r))
    void a.getState().nudgeAction(line.id, idOf(line, 'reload MEW'))
    await reloaded
    expect(reloads).toBe(1)
  })

  it('on the desktop the backup is written first, holding both changes; the line names it', async () => {
    desk.tauri = true
    const a = await held()
    ls.refuse = true
    const said = await after(a, chipOn('palette'))
    expect(said, 'the tap waits').not.toBe('reload')
    const line = said as ChatMessage
    expect(line.body).toBe(DESKTOP_LINE)
    expect(line.actions?.map((x) => x.label)).toEqual(['open the folder', 'reload MEW'])
    const backup = desk.backups.at(-1)!
    bothMoved((JSON.parse(backup) as { blocks: Block[] }).blocks)
    expect(backup).not.toContain(TOKEN)
    expect(reloads).toBe(0)
  })
})
