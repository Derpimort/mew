/* The writer seat (task 77) where Web Locks are missing: a BroadcastChannel
   says who is open and when to claim, and the seat row in storage decides
   (here an in-memory row the tabs share, with the same compare-and-swap).
   A tab never makes itself the writer because the writer went quiet. Real
   channels (two seats in one thread, as two tabs of one origin). */

import { afterEach, describe, expect, it } from 'vitest'
import type { SeatRow, SeatStore } from '../../adapters/storage'
import { claimSeat, type Seat, type WriterSeat } from '../writer'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const LISTEN = 30
let open: WriterSeat[] = []
let name = ''
let n = 0
/** the seat row the tabs of this test share */
let row: SeatRow | null = null

/** a tab's side of the shared seat row: a claim is a compare-and-swap, and
    `held` is what this tab's writes would be checked against */
const seats = (): SeatStore & { held: SeatRow | null | undefined } => ({
  held: undefined,
  read: async () => row,
  async claim(expected, tab) {
    await sleep(1)
    const same =
      expected === 'any' ||
      (expected === null
        ? row === null
        : row !== null && row.n === expected.n && row.tab === expected.tab)
    if (!same) return null
    row = { n: (row?.n ?? 0) + 1, tab }
    return (this.held = row)
  },
  drop() {
    this.held = null
  },
  async holds() {
    return this.held === undefined || (!!this.held && this.held === row)
  },
})

/** a tab's side of the seat row whose next `fails` reads storage does not
    answer (review n2r) */
function readsFailing(fails = 1) {
  const store = seats()
  const read = store.read
  store.read = async () => {
    if (fails-- > 0) throw new Error('the disk did not answer')
    return read()
  }
  return store
}

/** how long "use MEW here" waits for a writer's answer here */
const SETTLE = LISTEN * 8

/** a tab's seat on the channel, and what it was told; `settle` is what it
    has in flight when another tab asks for the seat */
async function tab(settle?: () => Promise<void>, store = seats()) {
  const heard: string[] = []
  const seat = await claimSeat(
    name,
    {
      writer: () => heard.push('writer'),
      follower: () => heard.push('follower'),
      stale: () => heard.push('stale'),
      settle,
    },
    { channel: (c) => new BroadcastChannel(c), store, listenMs: LISTEN, settleMs: SETTLE }
  )
  open.push(seat)
  return { seat, heard, store }
}
async function until(seat: WriterSeat, want: Seat) {
  for (let i = 0; i < 100 && seat.seat !== want; i++) await sleep(10)
  expect(seat.seat).toBe(want)
}

afterEach(() => {
  for (const s of open) s.release()
  open = []
  row = null
})

describe('the writer seat without Web Locks (BroadcastChannel and the seat row)', () => {
  it('the first tab writes, the second follows, and "use MEW here" swaps them', async () => {
    name = `seat-test-${n++}`
    const a = await tab()
    const b = await tab()
    expect(a.seat.seat).toBe('writer')
    expect(b.seat.seat).toBe('follower')
    await b.seat.takeOver()
    expect(b.seat.seat).toBe('writer')
    await until(a.seat, 'follower')
    expect(a.heard).toEqual(['follower'])
    expect(row?.n).toBe(2)
    /* A's writes are checked against no seat at all from here */
    expect(a.store.held).toBeNull()
    /* the new writer's change reaches the follower */
    b.seat.changed()
    await sleep(20)
    expect(a.heard).toContain('stale')
  })

  it('"use MEW here" waits for what the writer has in flight, then the seat moves', async () => {
    name = `seat-test-${n++}`
    let land = () => {}
    const a = await tab(() => new Promise<void>((r) => (land = r)))
    const b = await tab()
    const taking = b.seat.takeOver()
    await sleep(SETTLE / 2)
    expect([a.seat.seat, b.seat.seat], 'the seat waits').toEqual(['writer', 'follower'])
    expect(row?.n).toBe(1)
    land()
    await taking
    expect(b.seat.seat).toBe('writer')
    await until(a.seat, 'follower')
    expect(row?.n).toBe(2)
  })

  it('a writer that does not answer is not waited for past the hand-over time', async () => {
    name = `seat-test-${n++}`
    const a = await tab(() => new Promise<void>(() => {}))
    const b = await tab()
    const asked = Date.now()
    await b.seat.takeOver()
    expect(b.seat.seat).toBe('writer')
    expect(Date.now() - asked).toBeGreaterThanOrEqual(SETTLE - 5)
    expect(Date.now() - asked).toBeLessThan(SETTLE * 3)
    await until(a.seat, 'follower')
  })

  it('a claim storage does not answer leaves the tab following, and the tap takes the seat once it does (n2)', async () => {
    name = `seat-test-${n++}`
    const store = seats()
    let down = true
    const claim = store.claim.bind(store)
    store.claim = async (expected, tab) => {
      if (down) throw new Error('the disk did not answer')
      return claim(expected, tab)
    }
    const heard: string[] = []
    const seat = await claimSeat(
      name,
      { writer: () => heard.push('writer'), follower: () => {}, stale: () => {} },
      { channel: (c) => new BroadcastChannel(c), store, listenMs: LISTEN, settleMs: SETTLE }
    )
    open.push(seat)
    expect(seat.seat).toBe('follower')
    expect(store.held, 'its writes stay refused').toBeNull()
    down = false
    await seat.takeOver()
    expect(seat.seat).toBe('writer')
    expect(heard).toEqual(['writer'])
  })

  it('a writer that closes hands the profile to the follower', async () => {
    name = `seat-test-${n++}`
    const a = await tab()
    const b = await tab()
    a.seat.release()
    await until(b.seat, 'writer')
    expect(b.heard).toEqual(['writer'])
  })

  it('a writer that goes quiet keeps the seat: no follower takes it by itself', async () => {
    name = `seat-test-${n++}`
    const a = await tab()
    const b = await tab()
    /* the page freezes or dies: it says nothing more, not even goodbye */
    a.seat.seat = 'follower' // so its release sends none
    a.seat.release()
    await sleep(LISTEN * 10)
    expect(b.seat.seat).toBe('follower')
    expect(b.heard).toEqual([])
    /* the owner taps "use MEW here" */
    await b.seat.takeOver()
    expect(b.seat.seat).toBe('writer')
    expect(row?.n).toBe(2)
  })

  it("two followers hear one writer's goodbye: exactly one of them writes (F2)", async () => {
    name = `seat-test-${n++}`
    const a = await tab()
    const b = await tab()
    const c = await tab()
    expect([a.seat.seat, b.seat.seat, c.seat.seat]).toEqual(['writer', 'follower', 'follower'])
    /* a tab that follows from the start holds no seat either */
    expect([b.store.held, c.store.held]).toEqual([null, null])
    a.seat.release()
    await sleep(LISTEN * 3)
    expect([b.seat.seat, c.seat.seat].sort()).toEqual(['follower', 'writer'])
    /* and neither was ever a writer that then stepped down */
    expect([...b.heard, ...c.heard]).toEqual(['writer'])
    expect(row?.n).toBe(2)
  })

  it('two tabs that open at once with no writer: exactly one of them writes', async () => {
    name = `seat-test-${n++}`
    const [a, b] = await Promise.all([tab(), tab()])
    expect([a.seat.seat, b.seat.seat].sort()).toEqual(['follower', 'writer'])
    expect(row?.n).toBe(1)
  })

  it('a tab that opens after a writer died with its seat claims from that seat', async () => {
    name = `seat-test-${n++}`
    row = { n: 4, tab: 'gone' }
    const a = await tab()
    expect(a.seat.seat).toBe('writer')
    expect(row).toMatchObject({ n: 5 })
  })

  it('a seat read storage does not answer at launch takes no seat: the tab follows, and looks again (n2r)', async () => {
    name = `seat-test-${n++}`
    const a = await tab(undefined, readsFailing())
    expect(a.seat.seat).toBe('follower')
    expect(a.store.held, 'its writes stay refused').toBeNull()
    expect(row).toBeNull()
    await until(a.seat, 'writer')
    expect(a.heard).toEqual(['writer'])
    expect(row).toEqual(a.store.held)
  })

  it('a tab opened after one whose seat read failed is the one writer (n2r)', async () => {
    name = `seat-test-${n++}`
    const a = await tab(undefined, readsFailing())
    const b = await tab()
    expect(b.seat.seat).toBe('writer')
    await sleep(LISTEN * 4) // past A's look again
    expect([a.seat.seat, b.seat.seat]).toEqual(['follower', 'writer'])
    expect(a.heard, 'A never wrote').toEqual([])
    expect(a.store.held).toBeNull()
    expect(row?.n).toBe(1)
  })

  it('a tab that opens while another decides takes no seat from it', async () => {
    name = `seat-test-${n++}`
    const first = tab()
    await sleep(LISTEN / 2)
    const b = await tab()
    const a = await first
    expect([a.seat.seat, b.seat.seat]).toEqual(['writer', 'follower'])
    expect(row?.n).toBe(1)
    expect(b.store.held).toBeNull()
  })

  it('"use MEW here" whose seat read storage does not answer asks all the same, and takes the seat (n2r)', async () => {
    name = `seat-test-${n++}`
    const a = await tab()
    const b = await tab()
    const read = b.store.read
    let once = true
    b.store.read = async () => {
      if (!once) return read()
      once = false
      throw new Error('the disk did not answer')
    }
    await b.seat.takeOver()
    expect(b.seat.seat).toBe('writer')
    await until(a.seat, 'follower')
    expect(row?.n).toBe(2)
  })

  it('a writer told its write was refused follows, and says so', async () => {
    name = `seat-test-${n++}`
    const a = await tab()
    expect(a.store.held).toEqual(row)
    a.seat.moved()
    expect(a.seat.seat).toBe('follower')
    expect(a.heard).toEqual(['follower'])
    expect(a.store.held).toBeNull()
  })
})

describe('the writer seat with neither Web Locks nor a channel', () => {
  it('a claim storage does not answer takes no seat: the tab follows, and its tap claims (n2r)', async () => {
    const store = seats()
    let down = true
    const claim = store.claim.bind(store)
    store.claim = async (expected, tab) => {
      if (down) throw new Error('the disk did not answer')
      return claim(expected, tab)
    }
    const heard: string[] = []
    const seat = await claimSeat(
      'seat-test-neither',
      { writer: () => heard.push('writer'), follower: () => {}, stale: () => {} },
      { store }
    )
    open.push(seat)
    expect(seat.seat).toBe('follower')
    expect(store.held, 'its writes stay refused').toBeNull()
    down = false
    await seat.takeOver()
    expect(seat.seat).toBe('writer')
    expect(heard).toEqual(['writer'])
    expect(row).toEqual(store.held)
  })

  it('a tab with neither and no seat row writes, as before', async () => {
    const seat = await claimSeat(
      'seat-test-neither',
      {
        writer: () => {},
        follower: () => {},
        stale: () => {},
      },
      {}
    )
    expect(seat.seat).toBe('writer')
  })
})

describe('the writer seat on Web Locks', () => {
  it("taking over calls off this tab's own wait without demoting it", async () => {
    /* a lock manager whose aborted wait settles only after the steal grants:
       the order a real browser may use */
    let holder: { reject: (e: unknown) => void } | null = null
    const waits: { reject: (e: unknown) => void; signal?: AbortSignal }[] = []
    const locks = {
      request(_n: string, opts: LockOptions, cb: (l: Lock | null) => unknown) {
        return new Promise((resolve, reject) => {
          if (opts.steal) {
            holder?.reject(new DOMException('stolen', 'AbortError'))
            holder = { reject }
            void Promise.resolve(cb({} as Lock)).then(resolve)
          } else if (holder) {
            if (opts.ifAvailable) void Promise.resolve(cb(null)).then(resolve)
            else {
              waits.push({ reject, signal: opts.signal })
              opts.signal?.addEventListener('abort', () =>
                setTimeout(() => reject(new DOMException('aborted', 'AbortError')), 5)
              )
            }
          } else {
            holder = { reject }
            void Promise.resolve(cb({} as Lock)).then(resolve)
          }
        })
      },
      query: async () => ({}),
    } as unknown as LockManager
    const heard: string[] = []
    const on = (who: string) => ({
      writer: () => heard.push(`${who} writer`),
      follower: () => heard.push(`${who} follower`),
      stale: () => {},
    })
    const a = await claimSeat('lock-test', on('a'), { locks })
    const b = await claimSeat('lock-test', on('b'), { locks })
    expect([a.seat, b.seat]).toEqual(['writer', 'follower'])
    await b.takeOver()
    await sleep(20)
    expect(b.seat).toBe('writer')
    expect(a.seat).toBe('follower')
    expect(heard.sort()).toEqual(['a follower', 'b writer'])
  })

  it('a claim storage does not answer gives the lock back, and the tab writes once storage answers (n2)', async () => {
    /* a lock manager that queues waits and grants the next one when the
       holder lets go */
    let holder: object | null = null
    const queue: (() => void)[] = []
    const grant = (cb: (l: Lock | null) => unknown, resolve: (v: unknown) => void) => {
      const me = {}
      holder = me
      void Promise.resolve(cb({} as Lock)).then((v) => {
        if (holder === me) {
          holder = null
          queue.shift()?.()
        }
        resolve(v)
      })
    }
    let grants = 0
    const locks = {
      request(_n: string, opts: LockOptions, cb: (l: Lock | null) => unknown) {
        return new Promise((resolve, reject) => {
          if (!holder) return grant(cb, resolve)
          if (opts.ifAvailable) return void Promise.resolve(cb(null)).then(resolve)
          const next = () => {
            grants++
            grant(cb, resolve)
          }
          queue.push(next)
          opts.signal?.addEventListener('abort', () => {
            const i = queue.indexOf(next)
            if (i >= 0) queue.splice(i, 1)
            reject(new DOMException('aborted', 'AbortError'))
          })
        })
      },
      query: async () => ({}),
    } as unknown as LockManager
    const store = seats()
    let down = true
    const claim = store.claim.bind(store)
    store.claim = async (expected, tab) => {
      if (down) throw new Error('the disk did not answer')
      return claim(expected, tab)
    }
    const heard: string[] = []
    const seat = await claimSeat(
      'lock-test-n2',
      {
        writer: () => heard.push('writer'),
        follower: () => heard.push('follower'),
        stale: () => {},
      },
      { locks, store, listenMs: LISTEN }
    )
    open.push(seat)
    expect(seat.seat).toBe('follower')
    expect(store.held, 'its writes stay refused').toBeNull()
    await sleep(LISTEN * 3)
    expect(seat.seat).toBe('follower')
    expect(holder, 'the lock is not kept by a tab that follows').toBeNull()
    expect(grants, 'it queues again after a pause').toBeGreaterThan(0)
    down = false
    await until(seat, 'writer')
    expect(heard).toEqual(['writer'])
    expect(store.held).toEqual(row)
  })
})
