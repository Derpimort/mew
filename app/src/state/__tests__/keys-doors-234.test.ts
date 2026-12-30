/* Task 234 (SEC, the keys law at the other doors), through the real store:
   a line that carries a key is held at every door that stores typed text
   outside chat, as the chat's send holds it (task 194). The three doors are
   the command palette's quick capture (an inbox item, or a block placed
   today), the inbox's capture box (an inbox item) and a rule's text saved in
   the memory console (a memory record, which the brain outbox marks and a
   backup holds).

   At each door nothing is stored: no inbox item, no block, no memory record.
   The owner is told in the chat's own words, naming the door's place, on the
   door's own line (each door answers with a line in place, and none of them
   is a chat message that could carry chips). The same text entered again
   goes in as typed, as the chat's "send it as typed" sends it. A line that
   only names a key's prefix goes through at once.

   Key-shaped strings are built at run time from parts, so no literal key
   shape sits in the repo. Keyless, on Wednesday 2026-12-30 at 09:40. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PrefPayload } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

/* built at run time from parts (see the header) */
const run = (seed: string, n: number) => seed.repeat(n)
const ANTHROPIC = ['sk', 'ant', 'api03', run('Q7xr2Lm9', 6)].join('-')
const SIGN_IN_TOKEN = ['sk', 'ant', 'oat01', run('Q7xr2Lm9', 6)].join('-')

const AGAIN = ' Enter it again to save it as typed.'
const held = (what: 'key' | 'token', place: string) =>
  `That looks like ${what === 'key' ? 'a key' : 'a Claude sign-in token, which belongs to Claude Code'}, so I kept it out of ${place} and your backups.${AGAIN}`
/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i
const AT = new Date(2026, 11, 30, 9, 40)

type Store = Awaited<typeof import('../store')>['useMew']
let useMew: Store
const st = () => useMew.getState()
const flush = async () => {
  for (let i = 0; i < 10; i++) await settle((ms) => vi.advanceTimersByTime(ms))
}

async function boot() {
  vi.resetModules()
  ;({ useMew } = await import('../store'))
  vi.setSystemTime(AT)
  await freshStore(useMew, {
    at: AT,
    settings: { sustenance: 'off' },
    pristine: useMew.getState(),
  })
}

/** every place a line could be kept: the week, the inbox and memory (what
    the brain outbox marks and sends), in the store and on disk */
const kept = () =>
  JSON.stringify([
    st().blocks,
    st().captures,
    st().memory,
    [...fakeDb.blocks.values()],
    [...fakeDb.captures.values()],
    [...fakeDb.memory.values()],
  ])

/** how many blocks, inbox items and rules there are */
const counts = () => [
  st().blocks.length,
  st().captures.length,
  st().memory.filter((m) => m.kind === 'preference').length,
]

const rule = (text: string): PrefPayload => ({
  kind: 'time-default',
  match: 'standup',
  value: `starts 9:00 ${text}`,
  stated: `standup starts 9:00 ${text}`,
  source: 'stated',
})

/* each door, as its screen calls it, with the place its line names */
const DOORS: [string, string, (text: string) => unknown][] = [
  ['the palette’s quick capture', 'your inbox', (t) => st().quickCapture(t, false)],
  ['the palette’s quick capture, placing today', 'your inbox', (t) => st().quickCapture(t, true)],
  ['the inbox’s capture box', 'your inbox', (t) => st().capture(t)],
  ['a rule’s text in the memory console', 'your rules', (t) => st().saveStandingPref(rule(t))],
]
/* what each door answers: a capture its result's message, a rule save its line */
const said = (out: unknown) =>
  typeof out === 'string' ? out : (out as { message?: string } | undefined)?.message

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 234: a key is held at every door that stores typed text', () => {
  describe.each(DOORS)('%s', (_door, place, enter) => {
    it.each([
      ['a key', ANTHROPIC, 'key' as const],
      ['a Claude sign-in token', SIGN_IN_TOKEN, 'token' as const],
    ])(
      '%s: nothing is stored, and the line says so in the chat’s words',
      async (_what, key, what) => {
        await boot()
        const before = counts()
        const out = enter(`call about ${key}`)
        await flush()
        expect(said(out)).toBe(held(what, place))
        expect(kept()).not.toContain(key)
        expect(counts()).toEqual(before)
        expect(held(what, place)).not.toMatch(NEGATION)
      }
    )

    it('the same text entered again goes in as typed', async () => {
      await boot()
      enter(`call about ${ANTHROPIC}`)
      await flush()
      expect(kept()).not.toContain(ANTHROPIC)
      enter(`call about ${ANTHROPIC}`)
      await flush()
      expect(kept()).toContain(ANTHROPIC)
    })

    it('a line that only names a key’s prefix goes through at once', async () => {
      await boot()
      enter('ask about the sk-ant- prefix')
      await flush()
      expect(kept()).toContain('sk-ant- prefix')
    })
  })
})

/* the inbox doors cut a line to a title's 120 characters; the door reads
   the line as typed, so a key that starts late in a long one is held whole,
   and none of it is kept. 97 characters of words, a space, then the key:
   the cut keeps the key's first 22, "sk-" and 19 more, one short of the 20
   after a prefix that keyIn needs, so a check of the cut lets them in */
describe('task 234: a key late in a long line is held at the inbox doors', () => {
  const WORDS = 'word '.repeat(20).slice(0, 97)
  describe.each(DOORS.filter(([, place]) => place === 'your inbox'))(
    '%s',
    (_door, place, enter) => {
      it.each([
        ['a key', ANTHROPIC, 'key' as const],
        ['a Claude sign-in token', SIGN_IN_TOKEN, 'token' as const],
      ])('%s after 97 characters: held, and none of it is kept', async (_what, key, what) => {
        await boot()
        const before = counts()
        const out = enter(`${WORDS} ${key}`)
        await flush()
        expect(said(out)).toBe(held(what, place))
        /* the prefix and its kind (sk-ant-api03, sk-ant-oat01): a fragment
           left by the cut still carries them */
        expect(kept()).not.toContain(key.slice(0, 12))
        expect(counts()).toEqual(before)
      })
    }
  )
})

/* the rule door while the executors' chunk is on its way (PERF 25): the save
   waits for that one load and comes back past the door, which has read the
   line once already */
describe('task 234: a rule’s text entered again while the executors load', () => {
  afterEach(() => {
    vi.doUnmock('../executors')
  })

  it('is kept as typed once they are in', async () => {
    let asks = 0
    let open: () => void = () => {}
    const gate = new Promise<void>((done) => (open = done))
    /* the start's ask fails; the next one waits for open() */
    vi.doMock('../executors', async (importOriginal) => {
      if (++asks === 1) throw new Error('chunk load failed')
      await gate
      return importOriginal()
    })
    await boot()
    const save = () => st().saveStandingPref(rule(`call about ${ANTHROPIC}`))
    expect(said(save())).toBe(held('key', 'your rules'))
    const again = save()
    await vi.waitFor(() => expect(asks).toBe(2))
    open()
    await flush()
    await again
    expect(kept()).toContain(ANTHROPIC)
    expect(st().consoleReload).toBeNull()
  })
})
