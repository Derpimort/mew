/* PERF 2, the brain port's one queue (state/lazyBrain.ts), with a chunk the
   test lands by hand: what waits while the brain stack loads, in what order it
   runs, what the port answers with the brain off, and with a chunk that did not
   arrive. The store-level cold path is lazy-brain-cold.test.ts. Neutral
   fixtures; nothing touches the network. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BrainPage, BrainPort } from '../../adapters/brain/types'
import type { FirstUse } from '../firstUse'
import { lazyBrain, RETRY_PAUSE_MS, type BrainStack } from '../lazyBrain'

const T0 = new Date(2026, 5, 9, 9, 40).getTime()
afterEach(() => {
  vi.useRealTimers()
})

/** A chunk landed by hand, the way firstUse lands one: the module is set
    before the load's promise resolves, and a failed load is forgotten. */
function handChunk() {
  let mod: BrainStack | null = null
  let pending: Promise<BrainStack | null> | null = null
  let settle: ((m: BrainStack | null) => void) | null = null
  const state = { loads: 0 }
  const chunk: FirstUse<BrainStack> = {
    ready: () => mod,
    load: () =>
      (pending ??= new Promise<BrainStack | null>((resolve) => {
        state.loads++
        settle = resolve
      })),
  }
  return {
    chunk,
    state,
    land(stack: BrainStack) {
      mod = stack
      settle!(stack)
    },
    fail() {
      pending = null
      settle!(null)
    },
  }
}

/** The brain stack with a spy port: every call, in the order it reached the
    port, and pages built by the stack's own builder. */
function spyStack() {
  const sent: string[] = []
  const port: BrainPort = {
    ingest: async (page) => {
      sent.push(`ingest ${page.slug}`)
    },
    putRecord: async (page) => {
      sent.push(`putRecord ${page.slug}`)
    },
    listChanged: async () => ({ pages: [], cursor: null }),
    getPage: async () => null,
    restorePage: async () => {},
    recall: async (q) => {
      sent.push(`recall ${q}`)
      return [`· ${q}, recalled`]
    },
    health: async () => true,
    listPrefs: async () => [],
    links: async () => [],
  }
  let built = 0
  const stack = {
    createGbrainHttp: () => {
      built++
      return port
    },
    debriefPage: (body: string, day: string): BrainPage => ({ slug: `week/${day}`, body }),
  } as unknown as BrainStack
  return { stack, sent, ports: () => built }
}

const cfg = (on: { value: boolean }) => ({
  url: () => 'http://127.0.0.1:4242',
  token: () => '',
  enabled: () => on.value,
})

describe('PERF 2 — the brain port waits for its chunk in one queue', () => {
  it('brain writes issued before the chunk loads arrive in the order they were made', async () => {
    const hand = handChunk()
    const spy = spyStack()
    const brain = lazyBrain(cfg({ value: true }), hand.chunk)

    const writes = [
      brain.port.ingest({ slug: 'task/one' }),
      brain.ingestPage((k) => k.debriefPage('two', '2026-06-09')),
      brain.port.ingest({ slug: 'task/three' }),
    ]
    expect(spy.sent).toEqual([]) // all three wait for the chunk
    expect(hand.state.loads).toBe(1) // one load for the three

    hand.land(spy.stack)
    /* the chunk is in, and the queue still holds the three: a call made now
       runs after them */
    writes.push(brain.port.ingest({ slug: 'task/four' }))
    await Promise.all(writes)

    expect(spy.sent).toEqual([
      'ingest task/one',
      'ingest week/2026-06-09',
      'ingest task/three',
      'ingest task/four',
    ])
    expect(spy.ports()).toBe(1)
  })

  it('once the chunk is in, a call goes straight to the port in the same turn', async () => {
    const hand = handChunk()
    const spy = spyStack()
    const brain = lazyBrain(cfg({ value: true }), hand.chunk)
    const first = brain.port.ingest({ slug: 'task/one' })
    hand.land(spy.stack)
    await first

    void brain.port.ingest({ slug: 'task/two' })
    expect(spy.sent).toEqual(['ingest task/one', 'ingest task/two'])
    expect(brain.loaded()).not.toBeNull()
    expect(hand.state.loads).toBe(1)
  })

  it('with the brain off and the chunk out, each call answers as a disabled port and nothing loads', async () => {
    const hand = handChunk()
    const brain = lazyBrain(cfg({ value: false }), hand.chunk)

    await expect(brain.port.ingest({ slug: 'task/one' })).resolves.toBeUndefined()
    await expect(brain.ingestPage((k) => k.debriefPage('x', '2026-06-09'))).resolves.toBeUndefined()
    await expect(brain.port.recall('the deck')).resolves.toEqual([])
    await expect(brain.port.health()).resolves.toBe(false)
    await expect(brain.port.listPrefs()).resolves.toEqual([])
    await expect(brain.port.links('task/one')).resolves.toEqual([])
    await expect(
      brain.port.putRecord({ slug: 'p', type: 't', title: 't', tags: [], body: '' })
    ).rejects.toThrow('brain is not enabled')
    await expect(brain.port.listChanged()).rejects.toThrow('brain is not enabled')
    await expect(brain.port.getPage('p')).rejects.toThrow('brain is not enabled')
    await expect(brain.port.restorePage('p')).rejects.toThrow('brain is not enabled')
    await expect(brain.load()).resolves.toBeNull()
    expect(hand.state.loads).toBe(0)
    expect(brain.loaded()).toBeNull()
  })

  it('a chunk that did not arrive answers as a brain that stayed quiet, and a call after the pause loads again', async () => {
    vi.setSystemTime(T0)
    const hand = handChunk()
    const spy = spyStack()
    const brain = lazyBrain(cfg({ value: true }), hand.chunk)

    const ingest = brain.port.ingest({ slug: 'task/one' })
    const recall = brain.port.recall('the deck')
    const health = brain.port.health()
    const put = brain.port.putRecord({ slug: 'p', type: 't', title: 't', tags: [], body: '' })
    const load = brain.load()
    hand.fail()

    await expect(ingest).resolves.toBeUndefined()
    await expect(recall).resolves.toBeNull() // the brain didn't answer, not an empty history
    await expect(health).resolves.toBe(false)
    await expect(put).rejects.toThrow('one reload away')
    await expect(load).resolves.toBeNull()
    expect(brain.missed()).toBe(true)
    expect(spy.sent).toEqual([])

    /* a call after the pause asks for the chunk again, and this time it lands */
    vi.setSystemTime(T0 + RETRY_PAUSE_MS)
    const again = brain.port.recall('the deck')
    expect(hand.state.loads).toBe(2)
    hand.land(spy.stack)
    await expect(again).resolves.toEqual(['· the deck, recalled'])
    expect(brain.missed()).toBe(false)
    expect(spy.sent).toEqual(['recall the deck'])
  })
  it('after a miss, a loop of 30 brain calls makes one request, and each answers as a brain that stayed quiet', async () => {
    vi.setSystemTime(T0)
    /* a chunk that never arrives (offline, or an engine that keeps the failed
       import for the life of the page), counted */
    const state = { loads: 0 }
    const gone: FirstUse<BrainStack> = {
      ready: () => null,
      load: async () => {
        state.loads++
        return null
      },
    }
    const brain = lazyBrain(cfg({ value: true }), gone)

    /* the way a backfill loops: each call awaited before the next */
    const answers: unknown[] = []
    for (let i = 0; i < 30; i++) {
      if (i % 3 === 0) answers.push(await brain.port.recall(`question ${i}`))
      else if (i % 3 === 1) answers.push(await brain.port.health())
      else answers.push(await brain.ingestPage((k) => k.debriefPage(`${i}`, '2026-06-09')))
      vi.setSystemTime(T0 + i * 100) // the loop runs for a few seconds
    }
    expect(state.loads).toBe(1)
    expect(brain.missed()).toBe(true)
    expect(answers.filter((_, i) => i % 3 === 0)).toEqual(Array(10).fill(null))
    expect(answers.filter((_, i) => i % 3 === 1)).toEqual(Array(10).fill(false))
    expect(answers.filter((_, i) => i % 3 === 2)).toEqual(Array(10).fill(undefined))
    await expect(brain.load()).resolves.toBeNull()
    await expect(
      brain.port.putRecord({ slug: 'p', type: 't', title: 't', tags: [], body: '' })
    ).rejects.toThrow('one reload away')
    expect(state.loads).toBe(1)

    /* a new first use after the pause asks once more */
    vi.setSystemTime(T0 + RETRY_PAUSE_MS)
    await Promise.all([brain.port.recall('the deck'), brain.port.health(), brain.load()])
    expect(state.loads).toBe(2)
  })

  it('a chunk that lands after a miss tells the store once, after the calls that waited for it', async () => {
    vi.setSystemTime(T0)
    const hand = handChunk()
    const spy = spyStack()
    const told: string[] = []
    const brain = lazyBrain(cfg({ value: true }), hand.chunk, {
      landed: () => told.push(`landed after ${spy.sent.length} call(s)`),
    })

    const first = brain.port.ingest({ slug: 'task/one' })
    hand.fail()
    await first
    expect(told).toEqual([])

    vi.setSystemTime(T0 + RETRY_PAUSE_MS)
    const again = brain.port.ingest({ slug: 'task/two' })
    hand.land(spy.stack)
    await again
    expect(told).toEqual(['landed after 1 call(s)'])

    /* once in, the chunk stays in: later calls tell nothing more */
    await brain.port.ingest({ slug: 'task/three' })
    await brain.load()
    expect(told).toEqual(['landed after 1 call(s)'])
  })

  it('a chunk that lands on its first load tells nothing: there was no miss to answer', async () => {
    const hand = handChunk()
    const spy = spyStack()
    const told: string[] = []
    const brain = lazyBrain(cfg({ value: true }), hand.chunk, { landed: () => told.push('landed') })
    const first = brain.port.ingest({ slug: 'task/one' })
    hand.land(spy.stack)
    await first
    expect(told).toEqual([])
  })
  it('a stand-in port with no page read reads no page', async () => {
    const hand = handChunk()
    const spy = spyStack()
    const brain = lazyBrain(cfg({ value: true }), hand.chunk)
    const read = brain.port.getPage('mew/meta')
    const { getPage: _, ...withoutRead } = spy.stack.createGbrainHttp(cfg({ value: true }))
    hand.land({ ...spy.stack, createGbrainHttp: () => withoutRead as BrainPort })
    await expect(read).resolves.toBeNull()
  })
})
