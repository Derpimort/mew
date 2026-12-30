/* The store's writes in flight, so a reload can wait for them (lazy-load rule
   7): a reload aborts an IndexedDB transaction that has not committed. Every
   call on the store's storage that returns a promise is tracked until it
   settles (a read in flight is waited for too; it is short). */

const inflight = new Set<Promise<unknown>>()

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

/** Resolves once every tracked call has settled, including any a settling
    call started. Writes begun in the current turn register first. */
export async function writesSettled(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0))
  while (inflight.size) await Promise.allSettled([...inflight])
}
