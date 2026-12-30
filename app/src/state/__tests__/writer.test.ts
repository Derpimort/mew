/* The writer seat (task 77) where Web Locks are missing: a BroadcastChannel
   heartbeat keeps one writer per profile with the same behaviour as the
   lock. Real channels (two seats in one thread, as two tabs of one origin),
   short timings. */

import { afterEach, describe, expect, it } from 'vitest'
import { claimSeat, type Seat, type WriterSeat } from '../writer'

const timing = { beatMs: 40, silentMs: 140 }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
let open: WriterSeat[] = []
let name = ''
let n = 0

/** a tab's seat on the heartbeat, and what it was told */
async function tab() {
  const heard: string[] = []
  const seat = await claimSeat(
    name,
    {
      writer: () => heard.push('writer'),
      follower: () => heard.push('follower'),
      stale: () => heard.push('stale'),
    },
    { channel: (c) => new BroadcastChannel(c), ...timing }
  )
  open.push(seat)
  return { seat, heard }
}
async function until(seat: WriterSeat, want: Seat) {
  for (let i = 0; i < 100 && seat.seat !== want; i++) await sleep(10)
  expect(seat.seat).toBe(want)
}

afterEach(() => {
  for (const s of open) s.release()
  open = []
})

describe('the writer seat without Web Locks (BroadcastChannel heartbeat)', () => {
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
    /* the new writer's change reaches the follower */
    b.seat.changed()
    await sleep(20)
    expect(a.heard).toContain('stale')
  })

  it('a writer that closes hands the profile to the follower', async () => {
    name = `seat-test-${n++}`
    const a = await tab()
    const b = await tab()
    a.seat.release()
    await until(b.seat, 'writer')
    expect(b.heard).toEqual(['writer'])
  })

  it('a writer that goes silent (a crash) hands the profile on after the silence', async () => {
    name = `seat-test-${n++}`
    const a = await tab()
    const b = await tab()
    expect(b.seat.seat).toBe('follower')
    /* the page dies: its heartbeat stops with no goodbye */
    a.seat.seat = 'follower' // so its release sends none
    a.seat.release()
    await sleep(timing.silentMs / 2)
    expect(b.seat.seat).toBe('follower') // a short silence is not a crash
    await until(b.seat, 'writer')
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
})
