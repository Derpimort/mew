/* The working line of a research turn, through the REAL store: a research line
   shows the thinking row again after a reply line already streamed (a preamble
   such as "Let me look that up." used to hide it for the whole search), keeps it
   up while the researched answer streams, and takes it down with the turn. The
   line is never a chat message, so nothing saved, and no backup, carries it. A
   plain turn keeps the row as it was. Keyed local model, scripted chunks;
   storeHarness fakes the adapters. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  scriptedModel,
  settle,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const AT = new Date(2026, 5, 9, 9, 40) // a Tuesday

const SEARCHING = { activity: 'searching: focus block length…', research: true }
const READING = { activity: 'reading what came back · 2 pages…', research: true }
const WRITING = { activity: 'writing the answer…', research: true }
const THINKING = { activity: 'thinking it through…' }

const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const st = () => useMew.getState()

/** one keyed turn of these chunks; the row as the turn's last chunk left it */
async function turn(chunks: unknown[]) {
  scriptedModel.chunks = chunks as string[]
  let mid = { thinking: false, workingStatus: null as string | null }
  scriptedModel.end = () => {
    mid = { thinking: st().thinking, workingStatus: st().workingStatus }
  }
  await st().speak('how long should a focus block be?')
  await flush()
  return mid
}

beforeEach(async () => {
  vi.useFakeTimers()
  scriptedModel.reset()
  vi.setSystemTime(AT)
  await freshStore(useMew, {
    at: AT,
    settings: { sustenance: 'off', modelLocation: 'local' },
    pristine,
  })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('a research line shows the thinking row, even after a reply line streamed', () => {
  it('a preamble, then a search: the row is back, with the search on it', async () => {
    const mid = await turn(['Let me look that up. ', SEARCHING])
    expect(mid).toEqual({ thinking: true, workingStatus: 'searching: focus block length…' })
  })

  it('the row stays up while the researched answer streams, then goes with the turn', async () => {
    const mid = await turn(['Let me look. ', SEARCHING, READING, WRITING, 'Ninety minutes.'])
    expect(mid).toEqual({ thinking: true, workingStatus: 'writing the answer…' })
    expect(st().chat.at(-1)?.body).toBe('Let me look. Ninety minutes.')
    expect(st().thinking).toBe(false)
    expect(st().workingStatus).toBeNull()
  })

  it('a search before any text: the row stays up under the first answer text', async () => {
    const mid = await turn([SEARCHING, READING, WRITING, 'Ninety minutes.'])
    expect(mid).toEqual({ thinking: true, workingStatus: 'writing the answer…' })
  })
})

describe('a plain turn keeps the row as it was (guards: green before the change too)', () => {
  it('the reply takes over from the row at its first text', async () => {
    const mid = await turn([THINKING, 'All set.'])
    expect(mid.thinking).toBe(false)
  })

  it('a plain thinking line after a reply line does not bring the row back', async () => {
    const mid = await turn(['On it. ', THINKING])
    expect(mid.thinking).toBe(false)
  })
})

describe('no line goes into the chat, what is saved, or a backup', () => {
  it('the turn keeps its reply and nothing of the line', async () => {
    await turn(['Let me look. ', SEARCHING, READING, WRITING, 'Ninety minutes.'])
    const lines = /searching|reading what came back|writing the answer|thinking it through/
    expect(st().chat.some((m) => lines.test(m.body))).toBe(false)
    /* the chat table is what a backup writes */
    expect(JSON.stringify(fakeDb.chatAsc())).not.toMatch(lines)
    expect(fakeDb.chatAsc().at(-1)?.body).toBe('Let me look. Ninety minutes.')
  })
})
