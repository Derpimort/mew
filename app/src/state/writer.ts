/* One writer per profile (task 77; data-safety audit DS-2, M7, M8, M9).

   Two tabs (web) or two windows of one profile share its storage, and before
   this nothing coordinated them: a stale tab's next write put back what the
   other had deleted, its nudges rewrote settings set elsewhere, each ran the
   once-a-day passes, and both pushed the calendar.

   Now the profile has one writing tab at a time, held by a Web Lock on a name
   tied to its storage. A tab that finds the lock held opens as a follower: it
   shows the week as storage holds it, writes nothing and runs no tick pass,
   sync or backup. One tap ("use MEW here") steals the lock; the tab that lost
   it follows from then on. A follower queues for the lock, so when the writer
   closes or crashes (the browser frees a dead page's locks) it becomes the
   writer. Where Web Locks are missing, a BroadcastChannel heartbeat does the
   same; with neither, this tab writes, as before. */

export type Seat = 'writer' | 'follower'

export interface SeatEvents {
  /** this tab writes now: the lock freed, or this tab took it */
  writer(): void
  /** another tab took the profile: this one follows */
  follower(): void
  /** the writer changed storage (followers only) */
  stale(): void
}

export interface WriterSeat {
  seat: Seat
  /** take the profile here; the writer elsewhere follows */
  takeOver(): Promise<void>
  /** a write landed: followers read storage again */
  changed(): void
  /** this tab is closing: its lock goes now */
  release(): void
}

interface Env {
  locks?: LockManager
  channel?: (name: string) => BroadcastChannel
  /** heartbeat timings (tests) */
  beatMs?: number
  silentMs?: number
}

type Msg = { t: 'who' | 'here' | 'take' | 'bye' | 'changed'; id: string }

const defaultEnv = (): Env => ({
  locks: globalThis.navigator?.locks,
  channel:
    typeof BroadcastChannel === 'function' ? (name) => new BroadcastChannel(name) : undefined,
})

export async function claimSeat(
  name: string,
  on: SeatEvents,
  env: Env = defaultEnv()
): Promise<WriterSeat> {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  const bc = env.channel?.(name) ?? null
  let closed = false
  const send = (t: Msg['t']) => {
    if (!closed) bc?.postMessage({ t, id } satisfies Msg)
  }
  const close = () => {
    closed = true
    bc?.close()
  }
  let heard = 0
  /* undecided until the claim settles: it decides without telling */
  const handle: WriterSeat = {
    seat: 'follower',
    takeOver: async () => {},
    changed: () => send('changed'),
    release: () => {},
  }
  const become = (seat: Seat) => {
    if (handle.seat === seat) return
    handle.seat = seat
    if (seat === 'writer') on.writer()
    else on.follower()
  }
  if (bc)
    bc.onmessage = (e: MessageEvent<Msg>) => {
      const m = e.data
      if (m.id === id) return
      if (m.t === 'changed' && handle.seat === 'follower') on.stale()
      if (env.locks) return
      /* the heartbeat, where Web Locks are missing */
      if (m.t === 'who' && handle.seat === 'writer') send('here')
      else if (m.t === 'here') {
        heard = Date.now()
        /* two writers at once (both claimed in the same instant): the
           smaller id keeps it */
        if (handle.seat === 'writer' && m.id < id) become('follower')
      } else if (m.t === 'take') {
        heard = Date.now()
        become('follower')
      } else if (m.t === 'bye' && handle.seat === 'follower') become('writer')
    }

  if (env.locks) {
    const locks = env.locks
    let free: (() => void) | null = null
    let waiting: AbortController | null = null
    const hold = () => new Promise<void>((r) => (free = r))
    /* the request this tab held (or queued) ended without a grant: a steal
       took the lock from it, or its wait was called off */
    const lost = () => {
      if (handle.seat !== 'writer') return
      free = null
      become('follower')
      wait()
    }
    const wait = () => {
      const ctl = (waiting = new AbortController())
      locks
        .request(name, { signal: ctl.signal }, () => {
          if (waiting === ctl) waiting = null
          become('writer')
          return hold()
        })
        /* a wait this tab called off (it took the lock) is no loss */
        .catch(() => ctl.signal.aborted || lost())
    }
    const got = await new Promise<boolean>((done) => {
      locks
        .request(name, { ifAvailable: true }, (lock) => {
          done(lock !== null)
          return lock ? hold() : undefined
        })
        .catch(lost)
    })
    handle.seat = got ? 'writer' : 'follower'
    if (!got) wait()
    handle.takeOver = async () => {
      if (handle.seat === 'writer') return
      waiting?.abort()
      waiting = null
      await new Promise<void>((done) => {
        locks
          .request(name, { steal: true }, () => {
            done()
            return hold()
          })
          .catch(lost)
      })
      become('writer')
    }
    handle.release = () => {
      waiting?.abort()
      free?.()
      free = null
      close()
    }
    return handle
  }

  if (bc) {
    const beatMs = env.beatMs ?? 1000
    const silentMs = env.silentMs ?? 3500
    send('who')
    await new Promise((r) => setTimeout(r, beatMs / 2))
    handle.seat = heard ? 'follower' : 'writer'
    const beat = setInterval(() => {
      if (handle.seat === 'writer') send('here')
      else if (Date.now() - heard > silentMs) become('writer')
    }, beatMs)
    handle.takeOver = async () => {
      send('take')
      become('writer')
    }
    handle.release = () => {
      clearInterval(beat)
      if (handle.seat === 'writer') send('bye')
      close()
    }
    return handle
  }
  handle.seat = 'writer'
  return handle
}
