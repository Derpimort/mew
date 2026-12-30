/* Task 194 (SEC, the keys law), through the real store: a line typed or
   pasted into the chat box that carries a key is held before any write. It
   reaches no saved chat row, no inbox capture, no memory record (what the
   brain outbox marks and sends) and no model request. MEW says one line with
   two chips: "use it as my key" opens Settings with the key filled in for the
   provider its shape names (the owner tests and saves it there), and "send it
   as typed" sends the same line as any line goes. The held value lives in
   memory only, so a reload lets it go. A line that only mentions a key's
   prefix goes through as typed.

   The chat's hold and the logger's redactor share one prefix list (the
   providers MEW takes a key for); the logger keeps its own floor (six
   characters), and the chat holds the tighter shape (twenty or more, with a
   digit), so prose that mentions a prefix goes through.

   Key-shaped strings here are built at run time from parts, so no literal key
   shape sits in the repo for a secret scanner to stop a push. The export's row,
   over the real Dexie, is keys-held-194-export.test.ts. Keyless, on Wednesday
   2026-12-30 at 09:40, unless a row turns the keyed path on. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ToolExecutor } from '../../adapters/model/types'
import { filterContext, KEY_PREFIXES } from '../../adapters/logger'
import { keyProvider } from '../../adapters/keyProvider'
import { dayKey } from '../../domain/time'
import {
  brainMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

/* the model: a local one (ollama) runs the keyed path and records each thread
   it is handed; any other provider is offline, so the keyless floor answers */
const model = vi.hoisted(() => ({ threads: [] as unknown[] }))
vi.mock('../../adapters/model/aiAdapter', () => ({
  createAiAdapter: (spec: { provider: string }) => ({
    id: spec.provider,
    async *converse(thread: unknown, _ctx: unknown, _exec: ToolExecutor) {
      if (spec.provider !== 'ollama') throw Object.assign(new Error('offline'), { statusCode: 503 })
      model.threads.push(thread)
      yield 'On it.'
    },
  }),
}))
vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())

/* built at run time from parts (see the header) */
const run = (seed: string, n: number) => seed.repeat(n)
const ANTHROPIC = ['sk', 'ant', 'api03', run('Q7xr2Lm9', 6)].join('-')
const OPENAI_PROJECT = ['sk', 'proj', run('a1B2c3D4', 5)].join('-')
const OPENAI = ['sk', run('Zp4q8Wn2', 6)].join('-')
const BRAIN = ['gbrain', run('9f3c1e7a', 4)].join('_')
/* a Claude sign-in token's shape (claude setup-token): sk-ant-oat01-, and
   since Claude Code 2.1.332 sk-ant-oat02- as well */
const SIGN_IN_TOKEN = (n: '01' | '02') => ['sk', 'ant', `oat${n}`, run('Q7xr2Lm9', 6)].join('-')

const HELD = 'That looks like a key, so I kept it out of chat and your backups.'
const GONE = 'That key left with the reload; paste it again whenever you like.'
const SIGN_IN =
  'That looks like a Claude sign-in token, which belongs to Claude Code, so I kept it out of chat and your backups.'
/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i
const AT = new Date(2026, 11, 30, 9, 40)

async function boot(settings: Record<string, unknown> = {}) {
  vi.resetModules()
  const { useMew } = await import('../store')
  vi.setSystemTime(AT)
  await freshStore(useMew, {
    at: AT,
    settings: { sustenance: 'off', ...settings },
    pristine: useMew.getState(),
  })
  return store(useMew)
}

/** the same store's database, opened again by a fresh page (a reload) */
async function reload() {
  vi.resetModules()
  const { useMew } = await import('../store')
  vi.setSystemTime(AT)
  useMew.setState({ lastTickDay: dayKey(AT), nowMs: AT.getTime(), lastActivityMs: AT.getTime() })
  await useMew.getState().hydrate()
  return store(useMew)
}

function store(useMew: Awaited<typeof import('../store')>['useMew']) {
  const st = () => useMew.getState()
  const flush = async () => {
    for (let i = 0; i < 10; i++) await settle((ms) => vi.advanceTimersByTime(ms))
  }
  return {
    st,
    flush,
    say: async (line: string) => {
      await st().speak(line)
      await flush()
    },
    /** every place a line could be kept: the chat, the inbox and memory, in
        the store and on disk */
    kept: () =>
      JSON.stringify([
        st().chat,
        st().captures,
        st().memory,
        [...fakeDb.chat.values()],
        [...fakeDb.captures.values()],
        [...fakeDb.memory.values()],
      ]),
    held: () => st().chat.findLast((m) => m.body === HELD),
    helds: () => st().chat.filter((m) => m.body === HELD).length,
    pick: async (label: string, msgId?: string) => {
      const msg = msgId
        ? st().chat.find((m) => m.id === msgId)!
        : st().chat.findLast((m) => m.body === HELD)!
      await st().pickChoice(msg.id, msg.choices!.find((c) => c.label === label)!.id)
      await flush()
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  model.threads.length = 0
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 194: a key typed into the chat box is held before any write', () => {
  it.each([
    ['an Anthropic key', ANTHROPIC],
    ['an OpenAI project key', OPENAI_PROJECT],
    ['an OpenAI key', OPENAI],
    ['a brain serve key', BRAIN],
  ])(
    '%s: MEW says one line with two chips, and the key reaches no saved row, no inbox and no memory',
    async (_what, key) => {
      const { st, flush, kept, held } = await boot()
      /* typed into the box and sent, as the composer does */
      st().setPromptDraft(key)
      st().send(key)
      await flush()
      expect(kept()).not.toContain(key)
      expect(held()).toBeDefined()
      expect(held()!.choices!.map((c) => c.label)).toEqual(['use it as my key', 'send it as typed'])
      expect(HELD).not.toMatch(NEGATION)
      /* the box is clear, and nothing else holds the line */
      expect(st().promptDraft).toBe('')
      expect(st().queuedSpeak).toBeNull()
    }
  )

  it('saved rows: no chat row holds it, in the store or on disk', async () => {
    const { st, say } = await boot()
    await say(`here is my key ${ANTHROPIC}`)
    expect(JSON.stringify(st().chat)).not.toContain(ANTHROPIC)
    expect(JSON.stringify([...fakeDb.chat.values()])).not.toContain(ANTHROPIC)
  })

  it('the inbox: the keyless floor captures none of it', async () => {
    const { st, say } = await boot()
    await say(`remember ${OPENAI}`)
    expect(JSON.stringify(st().captures)).not.toContain(OPENAI)
    expect(JSON.stringify([...fakeDb.captures.values()])).not.toContain(OPENAI)
  })

  it('the brain outbox: no memory record (what the outbox marks and sends) and no chat row (what the day digest reads) holds it', async () => {
    const { st, say } = await boot()
    await say(`my serve key is ${BRAIN}`)
    expect(JSON.stringify(st().memory)).not.toContain(BRAIN)
    expect(JSON.stringify([...fakeDb.memory.values()])).not.toContain(BRAIN)
    expect(JSON.stringify(st().chat)).not.toContain(BRAIN)
  })

  it('the model request: the keyed turn runs for the next line, and its thread holds none of the key', async () => {
    const { say } = await boot({ modelLocation: 'local' })
    await say(`use ${ANTHROPIC} for claude`)
    expect(model.threads).toEqual([])
    await say('what is on today?')
    expect(model.threads).toHaveLength(1)
    expect(JSON.stringify(model.threads[0])).not.toContain(ANTHROPIC)
  })

  it('a key inside a longer sentence is held whole: no part of the sentence is kept', async () => {
    const { say, kept, held } = await boot()
    await say(`ok so the key is ${OPENAI_PROJECT} and please plan my afternoon`)
    expect(held()).toBeDefined()
    expect(kept()).not.toContain(OPENAI_PROJECT)
    expect(kept()).not.toContain('please plan my afternoon')
  })

  it('a link goes as typed, and a link that carries a key is held whole', async () => {
    const { st, say, held, helds, kept } = await boot()
    const link = 'see https://x.test/docs/setup?step=2 for the steps'
    await say(link)
    expect(held()).toBeUndefined()
    expect(st().chat.some((m) => m.role === 'user' && m.body === link)).toBe(true)
    for (const [line, key] of [
      [`the callback is https://x.test/cb?key=${ANTHROPIC}`, ANTHROPIC],
      [`[the docs](https://x.test/start?token=${BRAIN})`, BRAIN],
    ]) {
      const before = helds()
      await say(line)
      expect(helds(), line).toBe(before + 1)
      expect(kept()).not.toContain(key)
    }
    expect(kept()).not.toContain('x.test/cb')
    expect(kept()).not.toContain('x.test/start')
  })

  it('a long hyphenated word after a prefix is held; "send it as typed" sends it once, byte for byte, and the next such line is held again', async () => {
    const { st, say, pick, helds } = await boot()
    const line = `turn ${['sk', '8', 'week', 'plan', '2026', 'summer'].join('-')} into blocks`
    await say(line)
    expect(helds()).toBe(1)
    await pick('send it as typed')
    expect(helds()).toBe(1)
    expect(st().chat.filter((m) => m.role === 'user' && m.body === line)).toHaveLength(1)
    const onDisk = [...fakeDb.chat.values()] as { role: string; body: string }[]
    expect(onDisk.filter((m) => m.role === 'user' && m.body === line)).toHaveLength(1)
    /* the way out is one tap, for that line: the hold stays for the next one */
    await say(line)
    expect(helds()).toBe(2)
  })

  it.each([
    'my key starts with sk- like the docs say',
    'the sk-ant- prefix is for anthropic keys',
    'I tried sk-learning yesterday',
    'gbrain_ tokens come from the serve command',
    /* twenty and more characters, and no digit: prose, not a key */
    `look up ${['sk', run('abcdefghij', 3)].join('-')} later`,
  ])('a line that only mentions a prefix goes through as typed: %s', async (line) => {
    const { st, say, held } = await boot()
    await say(line)
    expect(held()).toBeUndefined()
    expect(st().chat.some((m) => m.role === 'user' && m.body === line)).toBe(true)
  })
})

describe('task 194: the two chips', () => {
  it('"send it as typed": the same line goes as any line does, once', async () => {
    const { st, say, pick } = await boot()
    const line = `note ${OPENAI} for later`
    await say(line)
    expect(st().chat.some((m) => m.body === line)).toBe(false)
    await pick('send it as typed')
    expect(st().chat.filter((m) => m.role === 'user' && m.body === line)).toHaveLength(1)
    const onDisk = [...fakeDb.chat.values()] as { role: string; body: string }[]
    expect(onDisk.filter((m) => m.role === 'user' && m.body === line)).toHaveLength(1)
  })

  it.each([
    ['anthropic', ANTHROPIC],
    ['openai', OPENAI_PROJECT],
    ['openai', OPENAI],
    ['brain', BRAIN],
  ])(
    '"use it as my key" opens Settings with the key offered for %s; the tap alone saves nothing',
    async (provider, key) => {
      const { st, say, pick } = await boot()
      const keys = () => {
        const { anthropicKey, openaiKey, brainToken } = st().settings
        return { anthropicKey, openaiKey, brainToken }
      }
      const before = keys()
      await say(`here: ${key}`)
      await pick('use it as my key')
      expect(st().page).toBe('settings')
      expect(st().keyOffer).toBe(key)
      expect(keyProvider(st().keyOffer!)).toBe(provider)
      expect(keys()).toEqual(before)
      expect(JSON.stringify(fakeDb.settings)).not.toContain(key)
    }
  )

  it('a tap after a reload: the held value went with the reload, and MEW says so', async () => {
    const first = await boot()
    await first.say(ANTHROPIC)
    const msgId = first.held()!.id
    const again = await reload()
    expect(again.st().chat.some((m) => m.id === msgId)).toBe(true)
    await again.pick('use it as my key', msgId)
    expect(again.st().chat.at(-1)!.body).toBe(GONE)
    expect(GONE).not.toMatch(NEGATION)
    expect(again.st().keyOffer).toBeNull()
    expect(again.st().page).not.toBe('settings')
    expect(again.kept()).not.toContain(ANTHROPIC)
  })
})

describe('task 194: one prefix list for the logger and the chat', () => {
  it('names a prefix for every provider MEW takes a key for', () => {
    expect(Object.keys(KEY_PREFIXES).sort()).toEqual(['anthropic', 'brain', 'openai'])
    expect(KEY_PREFIXES.anthropic).toContain('sk-ant-')
    expect(KEY_PREFIXES.openai).toEqual(expect.arrayContaining(['sk-proj-', 'sk-']))
    expect(KEY_PREFIXES.brain).toContain('gbrain_')
  })

  it('a key reads as the provider whose prefix it carries, for every prefix in the list', () => {
    /* a prefix that extends another (sk-ant- extends sk-) has to come first */
    for (const [provider, prefixes] of Object.entries(KEY_PREFIXES))
      for (const prefix of prefixes)
        expect(keyProvider(prefix + run('k3Y9', 6)), prefix).toBe(provider)
  })

  it('every prefix the logger redacts is one the chat holds', async () => {
    const { say, helds } = await boot()
    const prefixes = Object.values(KEY_PREFIXES).flat()
    expect(prefixes.length).toBeGreaterThanOrEqual(4)
    for (const prefix of prefixes) {
      const key = prefix + run('k3Y9', 6)
      expect(filterContext({ msg: `using ${key} now` })).toEqual({
        msg: 'using [redacted:key] now',
      })
      const before = helds()
      await say(key)
      expect(helds(), prefix).toBe(before + 1)
    }
  })

  it('the logger keeps its own floor: a short key-like run is still redacted in a log line, and the chat lets it through', async () => {
    const short = ['sk', 'abcdef'].join('-')
    expect(filterContext({ msg: `using ${short} now` })).toEqual({
      msg: 'using [redacted:key] now',
    })
    const { st, say, held } = await boot()
    await say(`what is ${short}?`)
    expect(held()).toBeUndefined()
    expect(st().chat.some((m) => m.body === `what is ${short}?`)).toBe(true)
  })
})

describe('task 194: a Claude sign-in token is held, and stays Claude Code’s (the ruling on setup-token)', () => {
  it.each(['01', '02'] as const)(
    'sk-ant-oat%s: held before any write, with its own line and "send it as typed" alone',
    async (n) => {
      const { st, say, kept } = await boot()
      const token = SIGN_IN_TOKEN(n)
      await say(`my token is ${token}`)
      expect(kept()).not.toContain(token)
      const line = st().chat.findLast((m) => m.body === SIGN_IN)
      expect(line).toBeDefined()
      expect(line!.choices!.map((c) => c.label)).toEqual(['send it as typed'])
      expect(SIGN_IN).not.toMatch(NEGATION)
      expect(st().keyOffer).toBeNull()
      expect(st().page).not.toBe('settings')
    }
  )

  it('"send it as typed" on its line sends the same line once', async () => {
    const { st, say, pick } = await boot()
    const line = `note ${SIGN_IN_TOKEN('01')} for later`
    await say(line)
    const held = st().chat.findLast((m) => m.body === SIGN_IN)
    expect(held).toBeDefined()
    await pick('send it as typed', held!.id)
    expect(st().chat.filter((m) => m.role === 'user' && m.body === line)).toHaveLength(1)
  })

  it('an API key keeps its two chips', async () => {
    const { say, held } = await boot()
    await say(ANTHROPIC)
    expect(held()!.choices!.map((c) => c.label)).toEqual(['use it as my key', 'send it as typed'])
  })
})
