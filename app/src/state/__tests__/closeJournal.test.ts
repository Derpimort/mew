/* Task 139: the journal a close writes. What the keeper still has on its way
   at pagehide goes to localStorage synchronously (61 of the tester's 91
   losses were tab closes, which sessionStorage does not survive); keys and
   tokens never go in; a journal of another version is kept aside, never laid
   over; a write sent later outdates its row; and a storage that refuses never
   stops the close. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SCHEMA_VERSION } from '../../adapters/storage-port'
import { DEFAULT_SETTINGS, type Settings } from '../../domain/types'
import { memStorage } from './memStorage'

let ls: ReturnType<typeof memStorage>
beforeEach(() => {
  vi.resetModules()
  ls = memStorage()
  vi.stubGlobal('localStorage', ls)
})
afterEach(() => vi.unstubAllGlobals())

const mod = () => import('../closeJournal')
const stored = () => JSON.parse(ls.getItem('mew-close-journal') ?? 'null')

describe('the journal a close writes', () => {
  it('holds every row on its way, a delete as gone, and the version it was written under', async () => {
    const { writeJournal } = await mod()
    writeJournal({ blocks: { b1: { id: 'b1', status: 'done' } as never, b2: null } }, null)
    expect(stored()).toEqual({
      v: SCHEMA_VERSION,
      rows: { blocks: { b1: { id: 'b1', status: 'done' }, b2: null } },
    })
  })

  it('with nothing on its way and nothing asked, nothing is written', async () => {
    const { writeJournal } = await mod()
    writeJournal({}, null)
    expect(ls.map.size).toBe(0)
  })

  it('never holds a key or a token: settings go without them', async () => {
    const { writeJournal } = await mod()
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      mewName: 'Pixie',
      anthropicKey: 'sk-test-anthropic-0000',
      openaiKey: 'sk-test-openai-0000',
      brainToken: 'brain-test-token-0000',
    }
    writeJournal({ settings: { settings } }, null)
    expect(ls.dump()).not.toMatch(/sk-test|brain-test-token/)
    expect(stored().rows.settings.settings.mewName).toBe('Pixie')
  })

  it('a close lays its rows over a journal still waiting: the later version of a row wins', async () => {
    const { writeJournal } = await mod()
    writeJournal({ blocks: { b1: { id: 'b1', v: 1 } as never, b2: { id: 'b2' } as never } }, null)
    writeJournal({ blocks: { b1: { id: 'b1', v: 2 } as never } }, null)
    expect(stored().rows.blocks).toEqual({ b1: { id: 'b1', v: 2 }, b2: { id: 'b2' } })
  })

  it('a journal of another version waiting there is kept aside first, never mixed in', async () => {
    const other = JSON.stringify({
      v: SCHEMA_VERSION - 1,
      rows: { blocks: { old: { id: 'old' } } },
    })
    ls.setItem('mew-close-journal', other)
    const { writeJournal } = await mod()
    writeJournal({ blocks: { b1: { id: 'b1' } as never } }, null)
    expect(JSON.parse(ls.getItem('mew-close-journal-aside')!)).toEqual([
      { at: expect.any(Number), text: other },
    ])
    expect(stored()).toEqual({ v: SCHEMA_VERSION, rows: { blocks: { b1: { id: 'b1' } } } })
  })

  it("a close from a tab of an older seat leaves a newer seat's journal as it is (review r3-m1)", async () => {
    const { writeJournal } = await mod()
    writeJournal({ blocks: { b1: { id: 'b1', status: 'done' } as never } }, null, 3)
    writeJournal(
      { blocks: { b2: { id: 'b2' } as never } },
      { id: 'q1', text: 'plan my afternoon', ts: 1 },
      2
    )
    expect(stored()).toEqual({
      v: SCHEMA_VERSION,
      rows: { blocks: { b1: { id: 'b1', status: 'done' } } },
      seat: 3,
    })
  })

  it('a command asked of a model with no reply yet goes in as text', async () => {
    const { writeJournal } = await mod()
    const ask = { id: 'm-ask', text: 'plan my afternoon', ts: 1000 }
    writeJournal({}, ask)
    expect(stored()).toEqual({ v: SCHEMA_VERSION, rows: {}, ask })
  })

  it('a storage that refuses throws nothing, and the close goes on', async () => {
    const { writeJournal, readJournal } = await mod()
    ls.refuse = true
    expect(() => writeJournal({ blocks: { b1: { id: 'b1' } as never } }, null)).not.toThrow()
    expect(readJournal()[1]).toBeNull()
  })

  it('with no localStorage at all (a locked-down page), nothing throws', async () => {
    vi.stubGlobal('localStorage', undefined)
    const { writeJournal, readJournal, journalSent } = await mod()
    expect(() => writeJournal({ blocks: { b1: { id: 'b1' } as never } }, null)).not.toThrow()
    expect(readJournal()[1]).toBeNull()
    expect(() => journalSent('blocks', ['b1'])).not.toThrow()
  })
})

describe('a later write to the same row wins', () => {
  it('while a journal waits, a row this page writes again leaves it; the rest stay', async () => {
    const { writeJournal, journalSent } = await mod()
    writeJournal({ blocks: { b1: { id: 'b1' } as never, b2: { id: 'b2' } as never } }, null)
    journalSent('blocks', ['b1'])
    expect(stored().rows.blocks).toEqual({ b2: { id: 'b2' } })
  })

  it('the last row leaving takes the journal with it, unless a command waits in it', async () => {
    const { writeJournal, journalSent } = await mod()
    writeJournal({ chat: { m1: { id: 'm1' } as never } }, null)
    journalSent('chat', ['m1'])
    expect(ls.map.size).toBe(0)
    writeJournal({ chat: { m1: { id: 'm1' } as never } }, { id: 'm1', text: 'plan my day', ts: 1 })
    journalSent('chat', ['m1'])
    expect(stored()).toEqual({
      v: SCHEMA_VERSION,
      rows: {},
      ask: { id: 'm1', text: 'plan my day', ts: 1 },
    })
  })

  it('a journal another tab wrote is outdated the same way once this page hears of it', async () => {
    const { journalSent, journalWaits } = await mod()
    ls.setItem(
      'mew-close-journal',
      JSON.stringify({
        v: SCHEMA_VERSION,
        rows: { blocks: { b1: { id: 'b1' }, b2: { id: 'b2' } } },
      })
    )
    journalSent('blocks', ['b1']) // not heard of yet: nothing read
    expect(stored().rows.blocks.b1).toEqual({ id: 'b1' })
    journalWaits()
    journalSent('blocks', ['b1'])
    expect(stored().rows.blocks).toEqual({ b2: { id: 'b2' } })
  })
})

describe('a journal kept aside has an end (review m1)', () => {
  const DAY = 24 * 60 * 60 * 1000
  const AT = new Date(2026, 11, 30, 9, 0).getTime()
  const other = JSON.stringify({ v: SCHEMA_VERSION + 1, rows: { blocks: { b1: { id: 'b1' } } } })
  const copy = { blocks: [], captures: [], chat: [], memory: [], settings: null }
  afterEach(() => vi.useRealTimers())

  it('an open MEW lets it go at its 7 days, with no start between', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(AT)
    ls.setItem('mew-close-journal', other)
    const { lay } = await import('../closeReplay')
    const line = (body: string) => ({ id: 'l', role: 'mew' as const, body, ts: 0 })
    const { lines } = await lay({} as never, copy, line, line)
    expect(lines.map((l) => l.body)).toEqual([expect.stringMatching(/for 7 days/)])
    vi.advanceTimersByTime(7 * DAY - 60_000)
    expect(JSON.parse(ls.getItem('mew-close-journal-aside')!)).toMatchObject([
      { at: AT, text: other },
    ])
    vi.advanceTimersByTime(60_000)
    expect(ls.getItem('mew-close-journal-aside')).toBeNull()
  })
})
