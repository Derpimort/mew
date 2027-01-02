/* The brain port, loaded on first brain use (PERF 2). The gbrain HTTP port and
   the page builders live in their own chunk (adapters/brain/brainStack.ts);
   this is the port the store holds from the start, and every call goes
   through ONE queue:

   - The brain off and the chunk not in: each call answers the way the HTTP
     port answers while disabled, and nothing loads. A profile with the brain
     off never asks for the chunk.
   - The brain on and the chunk on its way: the call waits in the queue, and
     the chunk's arrival runs the whole queue in the order the calls were
     made, before any later call runs. Nothing is dropped, nothing runs twice.
   - The chunk in and the queue empty: the call goes straight to the port, in
     the same turn, exactly as when the port was built at module load.
   - The chunk did not arrive: each waiting call answers the way the port
     answers a brain that stayed quiet (a write is the outbox's to send again;
     the records in its ledger keep it). So does every call for the pause
     that follows, without a fetch: a loop of calls costs the one request
     that missed. The first call after the pause asks again, and so does a
     reload (the owner's tap). Some engines keep a failed import for the life
     of the page, so `missed()` tells the one line that names it to offer a
     reload (lazy-load rule 7), and `landed` tells the store when a later
     load brings the chunk after all. */

import type { GbrainConfig } from '../adapters/brain/gbrainHttp'
import type { BrainPage, BrainPort } from '../adapters/brain/types'
import type { FirstUse } from './firstUse'

export type BrainStack = typeof import('../adapters/brain/brainStack')

export interface LazyBrain {
  /** the port the store calls; every method waits for the chunk in one queue */
  port: BrainPort
  /** Send a page the brain stack builds. `build` runs once the stack is in,
      in the same queue as every other call, from the values it closed over
      when it was asked for. Answers whether it landed: false while `hears`
      holds it, with the brain off or the chunk out; true for a build with
      nothing to send. */
  ingestPage(build: (stack: BrainStack) => BrainPage | null): Promise<boolean>
  /** Send a page that is the owner's own word: a rule they set, confirmed or
      let go. It is no history of the sample week, so `hears` does not hold
      it (task 108); the outbox sends the same rule as a record. */
  ingestWord(page: BrainPage): Promise<boolean>
  /** Send a page whose claim the store has written and seen land (task 77
      × task 108, F3): the claim was made with the gate open, and its write
      was storage's own check of the writer seat, so neither stops the send
      now. It goes through the port as built, not its `wrap`, which would ask
      the seat again: a seat that moved after the claim landed is the new
      writer's from there on, and it read the claim. Answers whether it
      landed, as ingestPage does. */
  ingestClaimed(build: (stack: BrainStack) => BrainPage | null): Promise<boolean>
  /** Load the chunk (the queue runs when it lands). Resolves with the stack,
      or null when the brain is off or the chunk did not arrive; never
      rejects. A brain that is off loads nothing. */
  load(): Promise<BrainStack | null>
  /** the HTTP port once the chunk is in, else null */
  loaded(): BrainPort | null
  /** the stack once the chunk is in, with no microtask for an already-ready one */
  stack(): BrainStack | null
  /** the last load ended without the chunk (lazy-load rule 7) */
  missed(): boolean
}

type Waiting = { run: (port: BrainPort, stack: BrainStack) => void; miss: () => void }

/** After a load that missed, how long calls answer quietly before the next
    one asks for the chunk again. */
export const RETRY_PAUSE_MS = 30_000

export interface LazyBrainHooks {
  /** a load brought the chunk after an earlier one missed; runs once the
      calls that waited for it have gone */
  landed?: () => void
  /** wraps the HTTP port once, where it is built: every call, page and
      `loaded()` goes through it (the store's writer seat, task 77), but a
      page sent by `ingestClaimed`, whose claim already met the seat */
  wrap?: (port: BrainPort) => BrainPort
  /** task 108: while it answers false, no call that carries content (a page
      with its timeline and links, a link read, a recall query) reaches the
      brain: each answers as a disabled port, and nothing is kept to send
      later. The owner's word goes by `ingestWord`, and the records' calls
      are the outbox's, which waits on its own `ready`. */
  hears?: () => boolean
}

const notEnabled = () => Promise.reject(new Error('brain is not enabled'))
const stayedQuiet = () => Promise.reject(new Error('the brain stack is one reload away'))

export function lazyBrain(
  cfg: GbrainConfig,
  chunk: FirstUse<BrainStack>,
  hooks: LazyBrainHooks = {}
): LazyBrain {
  const hears = hooks.hears ?? (() => true)
  let http: BrainPort | null = null
  /** the port as built, before `wrap` */
  let built: BrainPort | null = null
  let missed = false
  let missedAt = 0
  const queue: Waiting[] = []
  /** a load missed a moment ago: calls answer quietly for the pause */
  const resting = () => missed && Date.now() - missedAt < RETRY_PAUSE_MS

  const live = (): { port: BrainPort; stack: BrainStack } | null => {
    const stack = chunk.ready()
    if (!stack) return null
    if (!http) {
      built = stack.createGbrainHttp(cfg)
      http = hooks.wrap ? hooks.wrap(built) : built
    }
    return { port: http, stack }
  }

  /** run the queue once the chunk lands, in the order the calls were made */
  const start = () => {
    void chunk.load().then(() => {
      const now = live()
      const back = missed && !!now
      missed = !now
      if (missed) missedAt = Date.now()
      /* one at a time off the front: a call made while the queue runs joins
         its end, so it still runs after every call made before it */
      for (let w = queue.shift(); w; w = queue.shift()) {
        if (now) w.run(now.port, now.stack)
        else w.miss()
      }
      if (back) hooks.landed?.()
    })
  }

  /** one call: straight to the port when it is in and nothing waits ahead of
      it; else in the queue; the brain off and the chunk out answers `off`;
      in the pause after a miss, `quiet` */
  function call<T>(
    send: (port: BrainPort, stack: BrainStack) => Promise<T>,
    off: () => Promise<T>,
    quiet: () => Promise<T>
  ): Promise<T> {
    const now = live()
    if (now && !queue.length) return send(now.port, now.stack)
    if (!now && !cfg.enabled()) return off()
    if (!now && !queue.length && resting()) return quiet()
    return new Promise<T>((resolve, reject) => {
      queue.push({
        run: (port, stack) => {
          try {
            send(port, stack).then(resolve, reject)
          } catch (err) {
            reject(err)
          }
        },
        miss: () => quiet().then(resolve, reject),
      })
      if (queue.length === 1) start()
    })
  }

  /** a page that did not go */
  const unsent = () => Promise.resolve(false)
  const port: BrainPort = {
    ingest: (page) => (hears() ? call((p) => p.ingest(page), unsent, unsent) : unsent()),
    putRecord: (page) => call((p) => p.putRecord(page), notEnabled, stayedQuiet),
    listChanged: (after, opts) => call((p) => p.listChanged(after, opts), notEnabled, stayedQuiet),
    /* a stand-in port with no page read reads no page, as the store's
       checks for one read it when the port was built at module load */
    getPage: (slug) =>
      call(
        (p) => (typeof p.getPage === 'function' ? p.getPage(slug) : Promise.resolve(null)),
        notEnabled,
        stayedQuiet
      ),
    restorePage: (slug) => call((p) => p.restorePage(slug), notEnabled, stayedQuiet),
    recall: (question, opts) =>
      hears()
        ? call(
            (p) => p.recall(question, opts),
            async () => [],
            async () => null
          )
        : Promise.resolve([]),
    health: () =>
      call(
        (p) => p.health(),
        async () => false,
        async () => false
      ),
    listPrefs: () =>
      call(
        (p) => p.listPrefs(),
        async () => [],
        async () => []
      ),
    links: (slug) =>
      hears()
        ? call(
            (p) => p.links(slug),
            async () => [],
            async () => []
          )
        : Promise.resolve([]),
  }

  return {
    port,
    ingestPage: (build) =>
      !hears()
        ? unsent()
        : call(
            (p, stack) => {
              const page = build(stack)
              return page ? p.ingest(page) : Promise.resolve(true)
            },
            unsent,
            unsent
          ),
    load: () =>
      call(
        async (_p, stack) => stack,
        async () => null,
        async () => null
      ),
    /* task 242: a long rule's page goes back to the page an older MEW
       wrote for it, while that page holds it (the stack reads it first);
       a read that went wrong sends nothing (a page that did not go) */
    ingestWord: (page) =>
      call(
        async (p, stack) => {
          const kept = await stack.keptPage(page, (slug) =>
            typeof p.getPage === 'function' ? p.getPage(slug) : Promise.resolve(null)
          )
          return kept ? p.ingest(kept) : false
        },
        unsent,
        unsent
      ),
    ingestClaimed: (build) =>
      call(
        (_p, stack) => {
          const page = build(stack)
          return !page ? Promise.resolve(true) : built ? built.ingest(page) : unsent()
        },
        unsent,
        unsent
      ),
    loaded: () => live()?.port ?? null,
    stack: () => chunk.ready() ?? null,
    missed: () => missed,
  }
}
