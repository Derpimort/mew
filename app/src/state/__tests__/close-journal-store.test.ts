/* Task 139: the last edit before a close is kept. The c9 browser run
   (640 closes): an edit whose IndexedDB transaction was still open at
   pagehide was lost 91 of 129 times, silently. Here a close is pagehide
   with the store's writes still open (they never land: the page is gone),
   and a start is a fresh copy of the app's modules over the same storage
   and the same localStorage. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Block, type Settings } from '../../domain/types'
import { addDaysKey, dayKey } from '../../domain/time'
import { SCHEMA_VERSION } from '../../adapters/storage-port'
import { leavesWeekAsIs, type OptionPreview } from '../../domain/preview'
import { previewItems } from '../../ui/focus/ghostModel'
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
import type { ToolExecutor } from '../../adapters/model/types'

/* storage's writes, held open while `io.hold` is set: a close cuts them off */
const io = vi.hoisted(() => ({ hold: false }))
vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  return {
    ...real,
    createDexieStorage: () => {
      const port = real.createDexieStorage() as unknown as Record<string, unknown>
      for (const [k, v] of Object.entries(port))
        if (typeof v === 'function' && /^(put|delete|import|wipe)/.test(k))
          port[k] = async (...a: unknown[]) => {
            if (io.hold) await new Promise(() => {})
            return (v as (...x: unknown[]) => unknown)(...a)
          }
      return port
    },
  }
})
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

const AT = new Date(2026, 11, 30, 9, 0) // a Wednesday, 09:00
const TODAY = dayKey(AT)
const block = (id: string, title: string, startMin: number, day = TODAY): Block => ({
  id,
  title,
  tag: 'work',
  dayKey: day,
  startMin,
  endMin: startMin + 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
const WEEK = [
  block('walk', 'Walk', 12 * 60),
  block('deck', 'Q3 deck', 10 * 60),
  block('sam', 'Reply to Sam', 16 * 60),
]
const JOURNAL = 'mew-close-journal'

let ls: ReturnType<typeof memStorage>
/** the page's window events, one target per start: a closed page's
    listeners go with it */
let page: EventTarget

async function start(settings: Partial<Settings> = {}) {
  vi.resetModules()
  page = new EventTarget()
  vi.stubGlobal('addEventListener', page.addEventListener.bind(page))
  vi.stubGlobal('removeEventListener', page.removeEventListener.bind(page))
  if (Object.keys(settings).length) fakeDb.settings = { ...fakeDb.settings!, ...settings }
  const { useMew } = await import('../store')
  useMew.setState({ lastTickDay: TODAY, nowMs: AT.getTime(), lastActivityMs: AT.getTime() })
  await useMew.getState().hydrate()
  return useMew
}
/** the page goes: pagehide, with whatever is still open left open */
function close() {
  page.dispatchEvent(new Event('pagehide'))
}
/** another tab of the profile wrote the journal (a storage event) */
function journalFromAnotherTab(rows: object) {
  const value = JSON.stringify({ v: SCHEMA_VERSION, rows })
  ls.setItem(JOURNAL, value)
  page.dispatchEvent(Object.assign(new Event('storage'), { key: JOURNAL, newValue: value }))
}
const said = (useMew: Awaited<ReturnType<typeof start>>) =>
  useMew.getState().chat.map((m) => m.body)
/** a chip that changes nothing shows the week as it is on hover: its own
    no-change picture (no ghost, no touch, nothing worked out at the pick),
    so the option's line says nothing, as a stay reply's does (review m1) */
function showsWeekAsIs(useMew: Awaited<ReturnType<typeof start>>, preview?: OptionPreview) {
  expect(preview, 'the chip carries a picture').toBeDefined()
  expect(preview).toMatchObject({ ghosts: [], notes: [] })
  expect(preview!.unresolved, 'nothing is worked out at the pick').toBeUndefined()
  expect(leavesWeekAsIs(preview!)).toBe(true)
  const { blocks } = useMew.getState()
  expect(previewItems(blocks, preview!, TODAY, TODAY), 'the hover line').toEqual([])
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AT)
  ls = memStorage()
  vi.stubGlobal('localStorage', ls)
  io.hold = false
  fakeDb.reset()
  for (const b of WEEK) fakeDb.blocks.set(b.id, b)
  fakeDb.settings = { ...DEFAULT_SETTINGS, mewName: 'Pixie' }
  scriptedModel.reset()
})
afterEach(() => {
  io.hold = false
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('an edit whose write is still open at the close is there at the next start', () => {
  it.each([
    [
      'a done',
      (s: Awaited<ReturnType<typeof start>>) => s.getState().toggleComplete('deck'),
      (b: Map<string, Block>) => expect(b.get('deck')?.status).toBe('done'),
    ],
    [
      'a drag',
      (s: Awaited<ReturnType<typeof start>>) =>
        void s.getState().dragMove('walk', addDaysKey(TODAY, 1), 12 * 60),
      (b: Map<string, Block>) => expect(b.get('walk')?.dayKey).toBe(addDaysKey(TODAY, 1)),
    ],
    [
      'a delete',
      (s: Awaited<ReturnType<typeof start>>) => s.getState().removeBlock('sam'),
      (b: Map<string, Block>) => expect(b.has('sam')).toBe(false),
    ],
  ])('%s', async (_what, edit, kept) => {
    const a = await start()
    io.hold = true
    edit(a)
    close()
    io.hold = false
    const b = await start()
    kept(new Map(b.getState().blocks.map((x) => [x.id, x])))
    kept(fakeDb.blocks as Map<string, Block>)
  })

  it('a typed command (keyless): its block and both chat lines', async () => {
    const a = await start()
    io.hold = true
    await a.getState().speak('block paperwork at 15:00 today') // a turn waits on no write
    const before = said(a)
    close()
    io.hold = false
    const b = await start()
    expect(b.getState().blocks.some((x) => x.title.toLowerCase() === 'paperwork')).toBe(true)
    expect(said(b).slice(-2)).toEqual(before.slice(-2))
  })

  it('says nothing of it: the week is simply as it was left', async () => {
    const a = await start()
    io.hold = true
    a.getState().toggleComplete('deck')
    const chat = said(a)
    close()
    io.hold = false
    const b = await start()
    /* the same lines and none more: no line of the journal (two lines of
       one instant come back in the order storage keeps them, by time) */
    expect([...said(b)].sort()).toEqual([...chat].sort())
  })

  it('the journal goes once its rows are in storage', async () => {
    const a = await start()
    io.hold = true
    a.getState().toggleComplete('deck')
    close()
    expect(ls.getItem(JOURNAL)).not.toBeNull()
    io.hold = false
    await start()
    expect(ls.getItem(JOURNAL)).toBeNull()
  })

  it('a journal whose rows had landed after all is let go, and nothing is said', async () => {
    const a = await start()
    io.hold = true
    a.getState().toggleComplete('deck')
    close()
    /* the transaction committed during the unload after all */
    fakeDb.blocks.set('deck', { ...WEEK[1], status: 'done', completedAt: AT.getTime() })
    io.hold = false
    const b = await start()
    expect(ls.getItem(JOURNAL)).toBeNull()
    expect(b.getState().blocks.find((x) => x.id === 'deck')?.status).toBe('done')
  })
})

describe('a later write to the same row wins', () => {
  it('a journal another tab left is outdated row by row by what this tab writes after it', async () => {
    const a = await start()
    journalFromAnotherTab({
      blocks: {
        deck: { ...WEEK[1], title: 'Q3 deck (old)' },
        walk: { ...WEEK[0], startMin: 13 * 60 },
      },
    })
    a.getState().toggleComplete('deck')
    const { writesSettled } = await import('../pendingWrites')
    await writesSettled()
    expect(fakeDb.blocks.get('deck')).toMatchObject({ status: 'done' })
    const b = await start()
    const deck = b.getState().blocks.find((x) => x.id === 'deck')
    expect(deck, 'this tab wrote the deck later: its version stays').toMatchObject({
      title: 'Q3 deck',
      status: 'done',
    })
    expect(
      b.getState().blocks.find((x) => x.id === 'walk')?.startMin,
      'the other row is laid'
    ).toBe(13 * 60)
  })
})

describe('a journal is never applied blind', () => {
  it('one written under another version is kept aside, with one line, and the week stays as stored', async () => {
    const other = JSON.stringify({
      v: SCHEMA_VERSION - 1,
      rows: { blocks: { deck: { ...WEEK[1], status: 'done' } } },
    })
    ls.setItem(JOURNAL, other)
    const b = await start()
    expect(b.getState().blocks.find((x) => x.id === 'deck')?.status).toBe('open')
    expect(ls.getItem(JOURNAL)).toBeNull()
    expect(JSON.parse(ls.getItem('mew-close-journal-aside')!)).toMatchObject([{ text: other }])
    const lines = said(b).filter((x) => /another version of MEW/.test(x))
    expect(lines).toHaveLength(1)
  })

  it('one that does not parse is kept aside the same way', async () => {
    ls.setItem(JOURNAL, '{"v":')
    const b = await start()
    expect(ls.getItem(JOURNAL)).toBeNull()
    expect(JSON.parse(ls.getItem('mew-close-journal-aside')!)).toMatchObject([{ text: '{"v":' }])
    expect(b.getState().hydrated).toBe(true)
  })
})

describe('a journal kept aside: two chips, and 7 days at most (review m1)', () => {
  const DAY = 24 * 60 * 60 * 1000
  const ASIDE = 'mew-close-journal-aside'
  /* another version's close: the deck done, and a new row */
  const other = JSON.stringify({
    v: SCHEMA_VERSION + 1,
    rows: {
      blocks: {
        deck: { ...WEEK[1], status: 'done' },
        late: block('late', 'Call the dentist', 15 * 60),
      },
    },
  })
  let reloads = 0
  beforeEach(() => {
    reloads = 0
    vi.stubGlobal('location', { reload: () => reloads++ })
  })
  const asideLine = (s: Awaited<ReturnType<typeof start>>) =>
    s.getState().chat.find((m) => /another version of MEW/.test(m.body))!
  const tap = async (s: Awaited<ReturnType<typeof start>>, label: string) => {
    const line = asideLine(s)
    await s.getState().pickChoice(line.id, line.choices!.find((c) => c.label === label)!.id)
  }
  const deckOf = (s: Awaited<ReturnType<typeof start>>) =>
    s.getState().blocks.find((b) => b.id === 'deck')

  it("the line says 'for 7 days' and carries [bring them in] and [let them go], which a later message leaves live", async () => {
    ls.setItem(JOURNAL, other)
    const b = await start()
    const line = asideLine(b)
    expect(line.body).toMatch(/kept them aside for 7 days/)
    expect(line.choices?.map((c) => c.label)).toEqual(['bring them in', 'let them go'])
    await b.getState().speak('what is on today')
    const { choicesActive } = await import('../../domain/choices')
    expect(choicesActive(b.getState().chat, asideLine(b))).toBe(true)
  })

  it('[let them go] shows the week as it is on hover, as its tap leaves it (task 228)', async () => {
    ls.setItem(JOURNAL, other)
    const b = await start()
    const chip = asideLine(b).choices!.find((c) => c.label === 'let them go')
    showsWeekAsIs(b, chip?.preview)
  })

  it('[let them go]: the copy goes, the week stays as stored, and nothing more is said', async () => {
    ls.setItem(JOURNAL, other)
    const b = await start()
    const before = said(b).length
    await tap(b, 'let them go')
    expect(ls.getItem(ASIDE)).toBeNull()
    expect(said(b)).toHaveLength(before)
    expect(reloads).toBe(0)
    const c = await start()
    expect(deckOf(c)?.status).toBe('open')
    expect(said(c).filter((x) => /another version of MEW/.test(x))).toHaveLength(1)
  })

  it('[bring them in]: one line, MEW reloads, and the next start has them; the copy goes', async () => {
    ls.setItem(JOURNAL, other)
    const b = await start()
    await tap(b, 'bring them in')
    expect(said(b).at(-1)).toBe('Bringing them in: MEW reloads, and your week has them.')
    expect(reloads).toBe(1)
    expect(ls.getItem(ASIDE)).toBeNull()
    const c = await start()
    expect(deckOf(c)?.status).toBe('done')
    expect(c.getState().blocks.find((x) => x.id === 'late')?.title).toBe('Call the dentist')
    expect((fakeDb.blocks.get('deck') as Block | undefined)?.status).toBe('done')
    expect(ls.getItem(JOURNAL)).toBeNull()
  })

  it('[bring them in] leaves a row changed since the line as it was changed, and says so', async () => {
    ls.setItem(JOURNAL, other)
    const b = await start()
    b.getState().toggleProtected('deck')
    await tap(b, 'bring them in')
    /* review m3: the line names no one; MEW writes rows of its own too */
    expect(said(b).at(-1)).toBe(
      'Bringing them in: MEW reloads, and your week has them. The ones changed since stay as they are now.'
    )
    const c = await start()
    expect(deckOf(c)).toMatchObject({ protected: true, status: 'open' })
    expect(c.getState().blocks.find((x) => x.id === 'late')?.title).toBe('Call the dentist')
  })

  /* review m3: when every row of the copy changed since, nothing comes in,
     and the line says so on its own */
  it('[bring them in] when every row changed since: nothing comes in, the line says so, and the copy goes', async () => {
    ls.setItem(
      JOURNAL,
      JSON.stringify({
        v: SCHEMA_VERSION + 1,
        rows: { blocks: { deck: { ...WEEK[1], status: 'done' } } },
      })
    )
    const b = await start()
    b.getState().toggleProtected('deck')
    await tap(b, 'bring them in')
    expect(said(b).at(-1)).toBe(
      'Each of those edits has changed since, so your week stays as it is now and the copy is let go.'
    )
    expect(reloads).toBe(0)
    expect(ls.getItem(ASIDE)).toBeNull()
    expect(deckOf(b)).toMatchObject({ protected: true, status: 'open' })
  })

  /* review m3: a copy's settings are one row, and MEW writes settings of its
     own (a default filled in, a heal, a nudge's mark). The copy's settings
     come in by key: a key it changed comes in while this device still holds
     it as it was at the line, and stays as it is now otherwise */
  const settingsAside = (rows: object = {}) =>
    JSON.stringify({
      v: SCHEMA_VERSION + 1,
      rows: {
        ...rows,
        settings: {
          settings: { ...DEFAULT_SETTINGS, mewName: 'Pixie', briefMin: 7 * 60 + 30 },
        },
      },
    })

  it('[bring them in] brings a settings edit in by its key; a settings write MEW made since, on another key, stays, and the words hold', async () => {
    ls.setItem(JOURNAL, settingsAside())
    const b = await start()
    b.getState().updateSettings({ brainRecordsAsked: true })
    await tap(b, 'bring them in')
    expect(said(b).at(-1)).toBe('Bringing them in: MEW reloads, and your week has them.')
    expect(reloads).toBe(1)
    const c = await start()
    expect(c.getState().settings.briefMin).toBe(7 * 60 + 30)
    expect(c.getState().settings.brainRecordsAsked).toBe(true)
    expect(c.getState().settings.mewName).toBe('Pixie')
  })

  it('[bring them in] leaves a settings key changed since as it is now, and says so', async () => {
    ls.setItem(JOURNAL, settingsAside({ blocks: { deck: { ...WEEK[1], status: 'done' } } }))
    const b = await start()
    b.getState().updateSettings({ briefMin: 9 * 60 })
    await tap(b, 'bring them in')
    expect(said(b).at(-1)).toBe(
      'Bringing them in: MEW reloads, and your week has them. The ones changed since stay as they are now.'
    )
    const c = await start()
    expect(deckOf(c)?.status).toBe('done')
    expect(c.getState().settings.briefMin).toBe(9 * 60)
  })

  it('[bring them in] on a copy that does not read says so, and the week stays', async () => {
    ls.setItem(JOURNAL, '{"v":')
    const b = await start()
    await tap(b, 'bring them in')
    expect(said(b).at(-1)).toBe(
      'Those edits are in a shape only another version of MEW reads, so your week stays as it is.'
    )
    expect(reloads).toBe(0)
    expect(ls.getItem(ASIDE)).toBeNull()
  })

  it('unanswered, the copy stays 7 days and goes at the first start after; its line is said once', async () => {
    ls.setItem(JOURNAL, other)
    await start()
    vi.setSystemTime(AT.getTime() + 6 * DAY)
    const six = await start()
    expect(JSON.parse(ls.getItem(ASIDE)!)).toHaveLength(1)
    expect(said(six).filter((x) => /another version of MEW/.test(x))).toHaveLength(1)
    vi.setSystemTime(AT.getTime() + 7 * DAY)
    const seven = await start()
    expect(ls.getItem(ASIDE)).toBeNull()
    await tap(seven, 'bring them in')
    expect(said(seven).at(-1)).toBe('Those edits are let go already, so your week stays as it is.')
    expect(reloads).toBe(0)
    expect(deckOf(seven)?.status).toBe('open')
  })

  it("a close over another version's journal sets it aside; the next start lays its own and says the aside's line", async () => {
    const a = await start()
    ls.setItem(JOURNAL, other) // another version's tab closed meanwhile
    io.hold = true
    a.getState().toggleComplete('sam')
    close()
    io.hold = false
    const b = await start()
    expect(b.getState().blocks.find((x) => x.id === 'sam')?.status).toBe('done')
    expect(deckOf(b)?.status).toBe('open')
    expect(asideLine(b).choices?.map((c) => c.label)).toEqual(['bring them in', 'let them go'])
    await tap(b, 'bring them in')
    const c = await start()
    expect(deckOf(c)?.status).toBe('done')
    expect(c.getState().blocks.find((x) => x.id === 'sam')?.status).toBe('done')
  })
})

describe('keys and tokens never go into the journal', () => {
  it('a settings change open at the close is kept; the keys stay this device’s', async () => {
    fakeDb.settings = {
      ...fakeDb.settings!,
      anthropicKey: 'sk-test-anthropic-0000',
      brainToken: 'brain-test-token-0000',
    }
    const a = await start()
    io.hold = true
    a.getState().updateSettings({ mewName: 'Juniper' })
    close()
    expect(ls.dump()).not.toMatch(/sk-test|brain-test-token/)
    io.hold = false
    const b = await start()
    expect(b.getState().settings.mewName).toBe('Juniper')
    expect(b.getState().settings.anthropicKey).toBe('sk-test-anthropic-0000')
    expect(b.getState().settings.brainToken).toBe('brain-test-token-0000')
  })
})

/* Task 195 x task 139: the journal is this device's own storage, laid back over
   this device, so it keeps what this device alone decides (DEVICE_ONLY_KEYS):
   the owner's tap that runs Claude Code here on the plan, with the key or
   token in MEW's environment set aside. Only a chip takes that back. The keys
   and tokens still stay out. The probe in Settings and each turn's start read
   the choice from these settings (ClaudePlanAccess, adapters/model/index.ts) */
describe("the journal keeps this device's choice to run on the plan here", () => {
  const ASIDE = 'mew-close-journal-aside'
  let reloads = 0
  beforeEach(() => {
    reloads = 0
    vi.stubGlobal('location', { reload: () => reloads++ })
  })
  const onHere = (s: Awaited<ReturnType<typeof start>>) => {
    expect(s.getState().settings.claudeKeysAside, 'the start has it on').toBe(true)
    expect(fakeDb.settings?.claudeKeysAside, 'the copy has it on').toBe(true)
  }

  it('a settings write still open at the close, with the choice on: the next start still has it on, and the journal holds no key or token', async () => {
    fakeDb.settings = {
      ...fakeDb.settings!,
      claudeKeysAside: true,
      anthropicKey: 'sk-test-anthropic-0000',
      brainToken: 'brain-test-token-0000',
    }
    const a = await start()
    io.hold = true
    a.getState().updateSettings({ mewName: 'Juniper' })
    close()
    expect(ls.dump()).not.toMatch(/sk-test|brain-test-token/)
    io.hold = false
    const b = await start()
    expect(b.getState().settings.mewName).toBe('Juniper')
    onHere(b)
    expect(b.getState().settings.anthropicKey).toBe('sk-test-anthropic-0000')
  })

  it('"run on your plan here" tapped just before the close, its write still open: the next start has it on', async () => {
    const a = await start()
    io.hold = true
    a.getState().updateSettings({ claudeKeysAside: true }) // the tap's own write
    close()
    io.hold = false
    onHere(await start())
  })

  it('a journal kept aside and brought in: the choice stays on', async () => {
    fakeDb.settings = { ...fakeDb.settings!, claudeKeysAside: true }
    ls.setItem(
      JOURNAL,
      JSON.stringify({
        v: SCHEMA_VERSION + 1,
        rows: {
          settings: {
            settings: { ...DEFAULT_SETTINGS, mewName: 'Pixie', briefMin: 7 * 60 + 30 },
          },
        },
      })
    )
    const b = await start()
    const line = b.getState().chat.find((m) => /another version of MEW/.test(m.body))!
    await b
      .getState()
      .pickChoice(line.id, line.choices!.find((c) => c.label === 'bring them in')!.id)
    expect(reloads).toBe(1)
    expect(ls.getItem(ASIDE)).toBeNull()
    const c = await start()
    expect(c.getState().settings.briefMin).toBe(7 * 60 + 30)
    onHere(c)
  })
})

describe('a localStorage that refuses', () => {
  it('the close goes on, and the next start starts', async () => {
    const a = await start()
    ls.refuse = true
    io.hold = true
    a.getState().toggleComplete('deck')
    expect(() => close()).not.toThrow()
    io.hold = false
    const b = await start()
    expect(b.getState().hydrated).toBe(true)
  })
})

describe('a command asked of a model that had no reply when the page went', () => {
  const model = { modelLocation: 'local' as const }
  const ASKED = 'plan my afternoon around the deck'
  const line = `You asked "${ASKED}" just before MEW closed.`

  async function askedThenClosed() {
    const a = await start(model)
    let reached = () => {}
    const atTheModel = new Promise<void>((r) => (reached = r))
    scriptedModel.midTurn = () => {
      reached()
      return new Promise(() => {}) // the reply never comes
    }
    void a.getState().speak(ASKED)
    await atTheModel
    expect(said(a)).toContain(ASKED)
    io.hold = true
    close()
    io.hold = false
    scriptedModel.reset()
  }

  it('the next start says so in one line, with one chip that asks it again and one that lets it go', async () => {
    await askedThenClosed()
    const b = await start(model)
    const offer = b.getState().chat.find((m) => m.body === line)
    expect(offer?.choices?.map((c) => c.label)).toEqual(['ask it again', 'let it go'])
  })

  it('"ask it again" draws nothing: the model works it out at the pick, so the floor never acts on it', async () => {
    await askedThenClosed()
    const b = await start(model)
    const offer = b.getState().chat.find((m) => m.body === line)!
    /* VIEW 5: a chip whose picture draws ghosts or touches is spoken on the
       rules floor, and this ask reads to the floor as a plan for the afternoon */
    expect(offer.choices![0].preview).toMatchObject({ ghosts: [], unresolved: true })
    expect(offer.choices![0].preview?.touches).toBeUndefined()
  })

  it('[let it go] shows the week as it is on hover, as its tap leaves it (task 228)', async () => {
    await askedThenClosed()
    const b = await start(model)
    const offer = b.getState().chat.find((m) => m.body === line)!
    showsWeekAsIs(b, offer.choices!.find((c) => c.label === 'let it go')?.preview)
  })

  it('"ask it again" runs it once; a second tap does nothing', async () => {
    await askedThenClosed()
    const b = await start(model)
    const offer = b.getState().chat.find((m) => m.body === line)!
    scriptedModel.chunks = ['Here is your afternoon.']
    await b.getState().pickChoice(offer.id, offer.choices![0].id)
    expect(said(b).filter((x) => x === ASKED)).toHaveLength(2)
    expect(said(b)).toContain('Here is your afternoon.')
    await b.getState().pickChoice(offer.id, offer.choices![0].id)
    expect(said(b).filter((x) => x === ASKED)).toHaveLength(2)
  })

  it('"let it go" asks nothing', async () => {
    await askedThenClosed()
    const b = await start(model)
    const offer = b.getState().chat.find((m) => m.body === line)!
    const before = said(b).length
    await b.getState().pickChoice(offer.id, offer.choices![1].id)
    expect(said(b)).toHaveLength(before)
    expect(b.getState().chat.find((m) => m.id === offer.id)?.choices?.[1].picked).toBe(true)
  })

  it('a reply that had landed offers nothing', async () => {
    const a = await start(model)
    scriptedModel.chunks = ['Done: the afternoon is planned.']
    await a.getState().speak(ASKED)
    close()
    const b = await start(model)
    expect(said(b)).not.toContain(line)
  })

  /* review m2: the ask-again mark clears at the first tool run or the first
     text, whichever comes first */
  async function toolsRanThenClosed(first: string[]) {
    const a = await start(model)
    let reached = () => {}
    const atTheModel = new Promise<void>((r) => (reached = r))
    scriptedModel.chunks = first
    scriptedModel.midTurn = (exec) => {
      exec.capture('Call the dentist')
      exec.complete({ query: 'Q3 deck' } as never)
      reached()
      return new Promise(() => {}) // the page goes before the reply
    }
    void a.getState().speak(ASKED)
    await atTheModel
    io.hold = true
    close()
    io.hold = false
    scriptedModel.reset()
    return start(model)
  }

  it('a turn whose tools ran is never offered again: the line says what ran, and what went through is there', async () => {
    const b = await toolsRanThenClosed([])
    const told = b.getState().chat.find((m) => m.body.startsWith(`You asked "${ASKED}"`))
    expect(told?.body).toBe(
      `You asked "${ASKED}" just before MEW closed, while I was jotting it down, then marking it done. What went through stays as it is.`
    )
    expect(told?.choices ?? []).toEqual([])
    expect(b.getState().blocks.find((x) => x.id === 'deck')?.status).toBe('done')
    expect(b.getState().captures.map((c) => c.title)).toContain('Call the dentist')
    expect(said(b).filter((x) => x === ASKED)).toHaveLength(1)
  })

  it('a turn whose text came first offers nothing, whatever ran after', async () => {
    const b = await toolsRanThenClosed(['On it: '])
    expect(said(b).some((x) => /just before MEW closed/.test(x))).toBe(false)
  })

  /* review M2: a turn is one whose tools ran once a tool changed something
     (the executor's onAct, the mark that stops a fallback's replay too).
     Thinking and reading change nothing, so the ask is offered again */
  async function cutAfter(first: unknown[], mid: (exec: ToolExecutor) => void) {
    const a = await start(model)
    let reached = () => {}
    const atTheModel = new Promise<void>((r) => (reached = r))
    scriptedModel.chunks = first as string[]
    scriptedModel.midTurn = (exec) => {
      mid(exec)
      reached()
      return new Promise(() => {}) // the page goes before the reply
    }
    void a.getState().speak(ASKED)
    await atTheModel
    io.hold = true
    close()
    io.hold = false
    scriptedModel.reset()
    return start(model)
  }
  const THINKING = { activity: 'thinking it through…' }

  it('a close while the model thinks, before any tool, offers [ask it again]', async () => {
    const b = await cutAfter([THINKING], () => {})
    const offer = b.getState().chat.find((m) => m.body === line)
    expect(offer?.choices?.map((c) => c.label)).toEqual(['ask it again', 'let it go'])
  })

  it('a close after a read alone (analyze) offers [ask it again]', async () => {
    const b = await cutAfter([], (exec) => void exec.analyze(0))
    const offer = b.getState().chat.find((m) => m.body === line)
    expect(offer?.choices?.map((c) => c.label)).toEqual(['ask it again', 'let it go'])
  })

  /* review F1 (#302's offers): a turn that read the web holds each change it
     would make as an offer, posted once the turn ends. An offer changes
     nothing, and a close before the turn ends takes it with the page, so the
     ask is one to ask again, and the week is as it was */
  it('a close with an offer held offers [ask it again], and the week is as it was', async () => {
    const b = await cutAfter([], (exec) =>
      exec.offer?.({
        name: 'capture',
        input: { title: 'Call the dentist' },
        line: 'jot down "Call the dentist"',
        body: 'This turn read the web, so this change waits for your tap: jot down "Call the dentist".',
      })
    )
    const offer = b.getState().chat.find((m) => m.body === line)
    expect(offer?.choices?.map((c) => c.label)).toEqual(['ask it again', 'let it go'])
    expect(b.getState().chat.some((m) => /^You asked .* What went through/.test(m.body))).toBe(
      false
    )
    expect(b.getState().captures.map((c) => c.title)).not.toContain('Call the dentist')
  })

  it('thinking, then a tool that changed the week: the line names the tool alone', async () => {
    const b = await cutAfter([THINKING], (exec) => void exec.capture('Call the dentist'))
    const told = b.getState().chat.find((m) => m.body.startsWith(`You asked "${ASKED}"`))
    expect(told?.body).toBe(
      `You asked "${ASKED}" just before MEW closed, while I was jotting it down. What went through stays as it is.`
    )
    expect(told?.choices ?? []).toEqual([])
  })

  /* the working line of a research turn is what the model is doing, never a
     tool that ran: a search line right after a change (one that shows no
     label of its own, as reopening a block does) stays off the journal, so
     a search's words never reach the disk or the next start's line */
  it('a search line after a change is never journaled, nor said at the next start', async () => {
    const a = await start(model)
    let reached = () => {}
    const atTheModel = new Promise<void>((r) => (reached = r))
    scriptedModel.chunks = [
      THINKING,
      { activity: 'searching: focus block length studies…', research: true },
    ] as unknown as string[]
    scriptedModel.midTurn = (exec) => void exec.uncomplete({ query: 'Q3 deck' })
    scriptedModel.end = () => {
      reached()
      return new Promise(() => {}) // the page goes before the reply
    }
    void a.getState().speak(ASKED)
    await atTheModel
    io.hold = true
    close()
    expect(ls.getItem(JOURNAL)).toContain(ASKED)
    expect(ls.dump()).not.toMatch(/focus block length|searching/)
    io.hold = false
    scriptedModel.reset()
    const b = await start(model)
    expect(said(b).some((x) => /focus block length|searching/.test(x))).toBe(false)
  })

  /* browser row 3 (6318): a reload or a navigation away cuts the call
     before pagehide (Chromium fails the fetch first). Each fires
     beforeunload, then the cut, then pagehide */
  it.each(['a navigation away', 'a reload'])(
    'a call cut by %s says nothing, and the next start offers [ask it again]',
    async () => {
      const a = await start(model)
      let reached = () => {}
      const atTheModel = new Promise<void>((r) => (reached = r))
      let cut = () => {}
      const cutOff = new Promise<void>((r) => (cut = r))
      scriptedModel.midTurn = async () => {
        reached()
        await cutOff
        throw new TypeError('Failed to fetch')
      }
      const turn = a.getState().speak(ASKED)
      await atTheModel
      page.dispatchEvent(new Event('beforeunload'))
      cut()
      await turn
      expect(said(a).at(-1), 'nothing said of the cut').toBe(ASKED)
      io.hold = true
      close()
      io.hold = false
      scriptedModel.reset()
      const b = await start(model)
      expect(said(b).some((x) => /busy|handled (this|it)|hiccuped/.test(x))).toBe(false)
      const offer = b.getState().chat.find((m) => m.body === line)
      expect(offer?.choices?.map((c) => c.label)).toEqual(['ask it again', 'let it go'])
    }
  )

  it('a keyless command is not offered again: the floor answers at once', async () => {
    const a = await start()
    io.hold = true
    void a.getState().speak('block paperwork at 15:00 today')
    close()
    io.hold = false
    const b = await start()
    expect(said(b).some((x) => /just before MEW closed/.test(x))).toBe(false)
  })
})
