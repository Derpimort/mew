/* One writer per profile (task 77; data-safety audit DS-2, M7, M8, M9).

   Two tabs (web) or two windows of one profile share its storage, and before
   this nothing coordinated them: a stale tab's next write put back what the
   other had deleted, its nudges rewrote settings set elsewhere, each ran the
   once-a-day passes, and both pushed the calendar.

   Storage decides the seat. A claim is a compare-and-swap of a seat row in
   one IndexedDB transaction (SeatStore, adapters/storage.ts), and every write
   checks the row inside its own transaction, so a tab whose seat moved
   writes nothing, whatever it has or has not heard yet. Messages and locks
   only say when to claim and when to look:

   - With Web Locks, the tab holding a lock tied to the profile's storage
     claims. A tab that finds it held follows and queues for it, so when the
     writer closes or crashes (the browser frees a dead page's locks) the
     next tab claims. "use MEW here" steals the lock, then claims.
   - Where Web Locks are missing, a BroadcastChannel says who is open. A tab
     never makes itself the writer because the writer went quiet: it claims
     when it opens and no writer answers, when the writer says goodbye (each
     follower claims from that writer's seat, and exactly one wins), or when
     the owner taps "use MEW here". It claims from the seat it read before
     it listened, so a tab that took the seat meanwhile keeps it.
   - With neither, the tab claims and writes, as before.

   A tab writes only on a seat storage gave it. Where storage does not
   answer (the seat's read or its claim), the tab takes none: it follows,
   every write it makes is refused, and it tries again after a pause (or at
   the owner's tap, with neither).

   A write refused because the seat moved is an outcome, not an error: the
   tab follows and reads storage again (`moved`).

   "use MEW here" asks the writer first: it says it heard, lands what it has
   in flight (an operation of several steps, pending writes) and answers,
   and then the seat moves. A writer that does not hear within the listen
   window (a frozen page, an older build) or answer in time is not waited
   for longer: whatever it was doing is cut as a crash cuts it, and every
   write it makes after is refused. */

import type { SeatRow, SeatStore } from '../adapters/storage'

export type Seat = 'writer' | 'follower'

export interface SeatEvents {
  /** this tab writes now: it claimed the seat (it reads storage again before
      it writes anything) */
  writer(): void
  /** another tab holds the seat: this one follows */
  follower(): void
  /** the writer changed storage (followers only) */
  stale(): void
  /** another tab asks for the seat (writer only): resolves once what this
      tab has in flight has landed */
  settle?(): Promise<void>
}

export interface WriterSeat {
  seat: Seat
  /** take the profile here; the writer elsewhere follows */
  takeOver(): Promise<void>
  /** a write landed: followers read storage again */
  changed(): void
  /** a write was refused: another tab holds the seat now */
  moved(): void
  /** this tab is closing: its lock and its seat go now */
  release(): void
}

interface Env {
  locks?: LockManager
  channel?: (name: string) => BroadcastChannel
  /** the seat row in storage; without one (tools, tests) a claim always wins */
  store?: SeatStore
  /** how long a tab that opens listens for a writer (tests) */
  listenMs?: number
  /** how long "use MEW here" waits for a writer that heard it to land what
      it has in flight (tests) */
  settleMs?: number
}

/** how long a tab listens for a writer (who is open; did it hear "use MEW
    here") */
const LISTEN_MS = 500
/** how long "use MEW here" waits at most for a writer that heard it */
export const HAND_OVER_MS = 2000

type Msg = {
  t: 'who' | 'here' | 'take' | 'bye' | 'changed' | 'ask' | 'settling' | 'settled'
  id: string
  seat?: SeatRow | null
  /** the tab a 'settling' or 'settled' answers */
  to?: string
}

/** this page's Web Locks and BroadcastChannel, where it has them */
export const seatEnv = (): Env => ({
  locks: globalThis.navigator?.locks,
  channel:
    typeof BroadcastChannel === 'function' ? (name) => new BroadcastChannel(name) : undefined,
})

export async function claimSeat(
  name: string,
  on: SeatEvents,
  env: Env = seatEnv()
): Promise<WriterSeat> {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  const store = env.store
  const bc = env.channel?.(name) ?? null
  let closed = false
  /** the seat this tab holds (null while it follows) */
  let held: SeatRow | null = null
  const send = (t: Msg['t'], seat?: SeatRow | null, to?: string) => {
    if (!closed)
      bc?.postMessage({
        t,
        id,
        ...(seat !== undefined ? { seat } : {}),
        ...(to ? { to } : {}),
      } satisfies Msg)
  }
  const close = () => {
    closed = true
    bc?.close()
  }
  /** the compare-and-swap; without a store, the claim is this tab's. A
      claim that loses leaves `held` as it was: a follower holds none, and a
      claim that won while this one was out keeps the seat it won (n2r) */
  const tryClaim = async (
    expected: SeatRow | null | 'any'
  ): Promise<'won' | 'lost' | 'unanswered'> => {
    try {
      const won = store ? await store.claim(expected, id) : { n: 0, tab: id }
      if (won) held = won
      return won ? 'won' : 'lost'
    } catch {
      /* storage did not answer: no seat is taken here, so the tab follows
         (review n2), and every write it makes stays refused */
      return 'unanswered'
    }
  }
  const claim = async (expected: SeatRow | null | 'any') => (await tryClaim(expected)) === 'won'
  /* undecided until the claim settles: it decides without telling */
  const handle: WriterSeat = {
    seat: 'follower',
    takeOver: async () => {},
    changed: () => send('changed'),
    moved: () => {},
    release: () => {},
  }
  const become = (seat: Seat) => {
    if (handle.seat === seat) return
    handle.seat = seat
    if (seat === 'writer') on.writer()
    else {
      held = null
      store?.drop()
      on.follower()
    }
  }
  /** follow from the start, telling no one */
  const startFollowing = () => {
    handle.seat = 'follower'
    held = null
    store?.drop()
  }
  const writing = () => handle.seat === 'writer'
  /** "use MEW here": the writer elsewhere lands what it has in flight, and
      answers; one that does not answer in time is not waited for longer.
      Only the answers of the tab holding the seat storage records count (a
      tab that woke still thinking it writes answers at once) */
  let answered: ((m: Msg) => void) | null = null
  const askWriter = async () => {
    if (!bc) return
    /* a seat storage does not answer for is no writer recorded: every
       answer counts (n2r) */
    const writer = store ? await store.read().catch(() => null) : null
    await new Promise<void>((done) => {
      const finish = () => {
        clearTimeout(timer)
        answered = null
        done()
      }
      let timer = setTimeout(finish, env.listenMs ?? LISTEN_MS)
      answered = (m) => {
        if (writer && !(m.seat && m.seat.n === writer.n && m.seat.tab === writer.tab)) return
        if (m.t === 'settled') return finish()
        clearTimeout(timer)
        timer = setTimeout(finish, env.settleMs ?? HAND_OVER_MS)
      }
      send('ask')
    })
  }
  let heardWriter = false
  if (bc)
    bc.onmessage = (e: MessageEvent<Msg>) => {
      const m = e.data
      if (m.id === id) return
      if (m.t === 'changed' && handle.seat === 'follower') on.stale()
      if (m.t === 'ask' && handle.seat === 'writer') {
        send('settling', held, m.id)
        void (on.settle?.() ?? Promise.resolve())
          .catch(() => {})
          .then(() => send('settled', held, m.id))
      }
      if ((m.t === 'settling' || m.t === 'settled') && m.to === id) answered?.(m)
      if (env.locks) return
      /* where Web Locks are missing: who is open, and when to claim */
      if (m.t === 'who' && handle.seat === 'writer') send('here')
      else if (m.t === 'here') heardWriter = true
      else if (m.t === 'take') become('follower')
      else if (m.t === 'bye' && handle.seat === 'follower')
        void claim(m.seat ?? null).then((won) => won && become('writer'))
    }

  if (env.locks) {
    const locks = env.locks
    let free: (() => void) | null = null
    let waiting: AbortController | null = null
    const hold = () => new Promise<void>((r) => (free = r))
    /** let go of the lock, if this tab still has it */
    const giveBack = () => {
      const mine = free
      free = null
      mine?.()
    }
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
        .request(name, { signal: ctl.signal }, async () => {
          if (waiting === ctl) waiting = null
          if (await claim('any')) {
            become('writer')
            return hold()
          }
          /* storage did not answer: the lock goes back, and the tab queues
             again after a pause */
          setTimeout(() => closed || waiting || writing() || wait(), env.listenMs ?? LISTEN_MS)
          return undefined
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
    if (got && (await claim('any'))) handle.seat = 'writer'
    else {
      /* a claim that failed with the lock in hand gives the lock back */
      startFollowing()
      wait()
      giveBack()
    }
    handle.takeOver = async () => {
      if (handle.seat === 'writer') return
      await askWriter()
      /* the writer said goodbye while it settled, and this tab took the seat */
      if (writing()) return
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
      if (await claim('any')) become('writer')
      else {
        /* storage did not answer: the lock goes back to the tab that writes */
        giveBack()
        if (!waiting) wait()
      }
    }
    /* storage says another tab holds the seat, though this tab may not have
       heard (a frozen page whose lock was taken, or a seat row cleared under
       it): follow, give the lock back if it is still this tab's, and queue */
    handle.moved = () => {
      if (handle.seat !== 'writer') return
      become('follower')
      if (!waiting) wait()
      giveBack()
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
    /** Who is open, and the seat storage records. The seat is read before
        the tab listens, so a tab that claimed while it listened (and could
        not answer yet) keeps the seat: this claim no longer matches it */
    const look = async (): Promise<'writer' | 'follower' | 'unanswered'> => {
      let seen: SeatRow | null
      try {
        seen = store ? await store.read() : null
      } catch {
        return 'unanswered'
      }
      heardWriter = false
      send('who')
      await new Promise((r) => setTimeout(r, env.listenMs ?? LISTEN_MS))
      /* a writer's goodbye made this tab the writer while it listened */
      if (writing()) return 'writer'
      if (heardWriter || closed) return 'follower'
      const got = await tryClaim(seen)
      return got === 'won' ? 'writer' : got === 'lost' ? 'follower' : 'unanswered'
    }
    /* storage did not answer: the tab follows, and looks again after a
       pause until it writes, hears a writer, or closes (n2r) */
    const lookAgain = () =>
      setTimeout(async () => {
        if (closed || writing()) return
        const now = await look()
        if (now === 'writer') become('writer')
        else if (now === 'unanswered') lookAgain()
      }, env.listenMs ?? LISTEN_MS)
    const first = await look()
    if (first === 'writer') handle.seat = 'writer'
    else {
      startFollowing()
      if (first === 'unanswered') lookAgain()
    }
    handle.takeOver = async () => {
      if (handle.seat === 'writer') return
      await askWriter()
      /* the writer said goodbye while it settled, and this tab took the seat */
      if (writing()) return
      if (!(await claim('any'))) return
      send('take', held)
      become('writer')
    }
    handle.moved = () => become('follower')
    handle.release = () => {
      if (handle.seat === 'writer') send('bye', held)
      close()
    }
    return handle
  }
  /* a claim storage does not answer takes no seat: the tab follows, and
     the owner's tap claims (n2r); without a store, the claim is this tab's */
  handle.takeOver = async () => {
    if (!writing() && (await claim('any'))) become('writer')
  }
  handle.moved = () => become('follower')
  if (await claim('any')) handle.seat = 'writer'
  else startFollowing()
  return handle
}
