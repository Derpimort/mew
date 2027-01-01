/* The store's writes in flight, so a reload can wait for them (lazy-load rule
   7): a reload aborts an IndexedDB transaction that has not committed. Every
   call on the store's storage that returns a promise is tracked until it
   settles (a read in flight is waited for too; it is short). */

const inflight = new Set<Promise<unknown>>()
/* work a reload or a restart finishes first, once the writes have landed:
   the desktop backup that waits for its window (PERF 22) */
const flushers: (() => Promise<void>)[] = []

/** Adds work that runs before a reload or a restart, after the writes land. */
export function beforeLeave(flush: () => Promise<void>): void {
  flushers.push(flush)
}

/* task 109: what a reload asks once the writes have landed: whether what
   the write keeper still holds goes with it (the store's close journal).
   False keeps the page, and the store has said why */
let leaveCheck: () => Promise<boolean> = () => Promise.resolve(true)

/** Sets the check a reload makes before it goes (the store's, once). */
export function checkBeforeLeave(check: () => Promise<boolean>): void {
  leaveCheck = check
}

/** Whether a reload may go now: true unless the check keeps the page. */
export const leaveHolds = (): Promise<boolean> => leaveCheck()

/** The storage, with each of its promise-returning calls tracked. */
export function trackWrites<S extends object>(storage: S): S {
  return new Proxy(storage, {
    get(target, key, receiver) {
      const value: unknown = Reflect.get(target, key, receiver)
      if (typeof value !== 'function') return value
      return (...args: unknown[]) => {
        const out: unknown = value.apply(target, args)
        if (out && typeof (out as PromiseLike<unknown>).then === 'function') {
          const call = Promise.resolve(out)
          inflight.add(call)
          const done = () => inflight.delete(call)
          call.then(done, done)
        }
        return out
      }
    },
  })
}

/** Task 117: whether a tracked call is still on its way. */
export const writesInFlight = (): boolean => inflight.size > 0

/** Resolves once every tracked call on its way has settled, including any a
    settling call started, and runs no beforeLeave work: the way out's own
    flush is that work, and waits on this first (task 117). */
export async function writesLanded(): Promise<void> {
  while (inflight.size) await Promise.allSettled([...inflight])
}

/** Task 276: writesLanded for `ms` at most. True once every tracked call has
    settled, false when the time ran out first (the calls go on). With no
    time left the answer is now: a 0 ms timer is still a turn away */
export async function writesLandedWithin(ms: number): Promise<boolean> {
  if (!inflight.size || ms <= 0) return !inflight.size
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<boolean>((done) => (timer = setTimeout(done, ms, false)))
  try {
    return await Promise.race([writesLanded().then(() => true), late])
  } finally {
    clearTimeout(timer)
  }
}

/** Resolves once every tracked call has settled, including any a settling
    call started. Writes begun in the current turn register first. Then the
    work added by beforeLeave runs, and its own calls settle too. */
export async function writesSettled(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await writesLanded()
  if (!flushers.length) return
  await Promise.allSettled(flushers.map((flush) => flush()))
  while (inflight.size) await Promise.allSettled([...inflight])
}

/* Task 137: the brain outbox's memory writes on their way (its save, remove
   and fold, each from the chunk load it waits for until its rows are on
   this device; review m2: the outbox's work after that is no part of it).
   They write past the store's storage, so imports and every way out wait for
   them, for at most OUTBOX_WAIT_MS. `true`: the owner's change (a save or a
   remove); a fold only tidies */
const outboxWrites = new Map<Promise<unknown>, boolean>()

/** Tracks one of the brain outbox's memory writes until it settles. */
export function trackOutboxWrite<T>(write: Promise<T>, change: boolean): Promise<T> {
  outboxWrites.set(write, change)
  const done = () => outboxWrites.delete(write)
  write.then(done, done)
  return write
}

/** The longest an import or a way out waits for the outbox's writes. */
const OUTBOX_WAIT_MS = 3_000

/** Whether any brain outbox write is still on its way. */
export const outboxWritesInFlight = (): boolean => outboxWrites.size > 0

/** Task 137: resolves once the outbox's writes on their way have settled,
    with any begun meanwhile, or once `ms` (OUTBOX_WAIT_MS by default) has
    passed. An idle outbox adds no wait. False says the bound ran out first. */
export async function outboxWritesSettled(ms = OUTBOX_WAIT_MS): Promise<boolean> {
  if (!outboxWrites.size || ms <= 0) return !outboxWrites.size
  let timer: ReturnType<typeof setTimeout> | undefined
  const bound = new Promise<boolean>((resolve) => (timer = setTimeout(resolve, ms, false)))
  try {
    while (outboxWrites.size)
      if (!(await Promise.race([Promise.allSettled(outboxWrites.keys()).then(() => true), bound])))
        return false
    return true
  } finally {
    clearTimeout(timer)
  }
}

/** Task 137 (review m1, m2): an owner's change (a save or a remove) is on
    its way to this device still. Read as an import takes its copy: that
    copy lacks it. */
export const outboxChangeOnItsWay = (): boolean => [...outboxWrites.values()].some(Boolean)

/** Task 137: an import or a wipe replaced the copy. Every outbox write on
    its way belongs to the copy before, and task 111's check drops each
    once it goes on, so an import waits for none of them. */
export function outboxCopyReplaced(): void {
  outboxWrites.clear()
}
