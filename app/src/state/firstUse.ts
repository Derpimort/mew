/* Code first paint can do without loads on first use, in its own chunk (PERF 1):
   the calendar's network side, the command palette, the weekly review and the
   first-run seed; inside the desktop shell, its calls (PERF 6, loaded at boot
   and never on the web). One load at a time; a load that failed (offline on the web,
   or a chunk gone after an update) is forgotten, so the next use tries again.
   Some browsers keep a failed module fetch for the life of the page (Chrome
   151 does; 159 fetches again), so the next try asks for the same file under
   a fresh URL, read from the error the browser gave. The guard in
   state/__tests__/lazy-first-use-guard.test.ts keeps each of these modules off
   the static import graph. */

export interface FirstUse<T> {
  /** The module once it has arrived, else null: a caller that has it goes on
      in the same turn, exactly as it did when the module was eager. */
  ready(): T | null
  /** Load it once. Resolves with the module, or with null when the chunk did
      not arrive; never rejects. A failed load is forgotten, so the next call
      fetches again. */
  load(): Promise<T | null>
}

/** The chunk's address in a failed dynamic import's message (Chrome: "Failed
    to fetch dynamically imported module: <url>", Firefox: "error loading
    dynamically imported module: <url>"): a script on this page's own origin.
    Null when the browser names none. */
export function failedChunkUrl(err: unknown): string | null {
  const message = err instanceof Error ? err.message : ''
  const url = /\bhttps?:\/\/[^\s'"]+?\.(?:m?js|jsx|tsx?)(?:\?[^\s'"]*)?(?=$|[\s'"])/.exec(
    message
  )?.[0]
  if (!url) return null
  if (typeof location !== 'undefined' && new URL(url).origin !== location.origin) return null
  return url
}

const freshImport = (url: string) => import(/* @vite-ignore */ url)

/** The loader for one chunk. `entry` names an export the chunk's own entry
    module carries: a re-import under a fresh URL counts only when it brings
    that module, so the fresh URL serves the chunk's entry alone (lazy-load
    rule 7). A failed static dependency stays failed under any entry URL; a
    reload is the way through for that, and for an engine whose error names no
    URL (WebKit), which is why the lines below offer one. */
export function firstUse<T extends object>(
  importer: () => Promise<T>,
  entry: keyof T & string,
  reimport: (url: string) => Promise<unknown> = freshImport
): FirstUse<T> {
  let mod: T | null = null
  let pending: Promise<T | null> | null = null
  let failed: string | null = null
  let tries = 0
  const isEntry = (m: unknown): m is T => typeof m === 'object' && m !== null && entry in m
  const fetchIt = async (): Promise<T> => {
    if (!failed) return importer()
    tries++
    const sep = failed.includes('?') ? '&' : '?'
    const m = await reimport(`${failed}${sep}retry=${tries}`)
    if (isEntry(m)) return m
    failed = null // that URL named another module: the next try asks the plain way
    throw new Error(`the module at that address has no ${entry}`)
  }
  return {
    ready: () => mod,
    load: () =>
      (pending ??= fetchIt().then(
        (m) => (mod = m),
        (err: unknown) => {
          pending = null
          failed = failedChunkUrl(err)?.replace(/[?&]retry=\d+$/, '') ?? failed
          return null
        }
      )),
  }
}

/* What MEW says when a part of it did not arrive (lazy-load rule 7). Trying
   again may well fetch the same failure (an engine that keeps a failed import,
   a chunk gone after an update), so each line says what happened in positive
   words and that a reload brings it, and claims only what is saved on that
   surface: the reload waits for the store's writes, so the week and the chats
   are kept (a draft still in the composer is the owner's to send first). The
   chat lines carry the "reload MEW" chip (state/reloadMew.ts); Settings' sync
   line is a status line. */
export const NOT_LOADED = {
  backupCare: `The answers to the backup offer are one reload away: reloading MEW brings them, and the offer stays open, with your week and chats as they are.`,
  backupLines: `MEW's notes on your backups are one reload away: reloading MEW brings them, and your week and chats stay as they are.`,
  calendarFile: `The calendar file reader is one reload away: reloading MEW brings it, and your week and chats stay as they are.`,
  calendarSync: `Calendar sync is one reload away: reloading MEW brings it, and your week stays as it is.`,
  calendarSettings: `Your calendar settings are one reload away: reloading MEW brings them, and your week and chats stay as they are.`,
  desktop: `MEW's desktop side (backups, the tray, updates, sign-in) is one reload away: reloading MEW brings it, and your week and chats stay as they are.`,
  palette: `The command palette is one reload away: reloading MEW brings it, and your week and chats stay as they are.`,
  review: `Your week in review is one reload away: reloading MEW brings it, and your week and chats stay as they are.`,
  morning: `Your morning notes are one reload away: reloading MEW brings them, and your queued notes stay queued.`,
  offer: `This change is one reload away: reloading MEW brings it, and your week and chats stay as they are.`,
  seed: `Your week starts as a clean page. The sample week is one reload away while the page stays empty: reloading MEW brings it, and your settings stay as they are.`,
  /* PERF 2: the brain stack (state/lazyBrain.ts); the week plans from this
     device's copy meanwhile */
  brain: `Your brain's recall is one reload away: reloading MEW brings it, and your week stays as it is.`,
  brainRow: `Your brain's connection is one reload away: reloading MEW brings it, and MEW plans from your on-device memory meanwhile.`,
  week: `The Week view is one reload away: reloading MEW brings it, and your blocks and chats stay as they are.`,
  /* PERF 8 (task 119): the keyless floor (adapters/model/keylessFloor.ts) */
  keyless: `Reading that line is one reload away: reloading MEW brings it, and your week stays as it is.`,
  /* PERF 8 (task 119): a tap whose reply the keyless floor reads */
  keylessTap: `That choice is one reload away: reloading MEW brings it, and the choice stays here for the same tap.`,
  life: `The life-counting lines are one reload away: reloading MEW brings them, and your blocks stay as they are.`,
  /* task 139: the replay of a close's journal; the journal waits for it */
  closeEdits: `Your last edits before MEW closed are one reload away: reloading MEW lays them in, and your week and chats stay as they are.`,
  closeAside: `The answers for your edits kept aside are one reload away: reloading MEW brings them, and the edits stay aside as they are.`,
  /* PERF 25 (task 204): the tool executors (state/executors.ts), for a line */
  executors: `Acting on that is one reload away: reloading MEW brings it, and your week and chats stay as they are.`,
  /* PERF 25 (task 204): a tap that runs an executor (a scenario pick, a
     nudge's "update it" or capture, a rule kept from the console) */
  executorsTap: `That step is one reload away: reloading MEW brings it, and the choice stays here for the same tap.`,
} as const

/** How the seed's reload offer reads once a later start brings the sample
    week: settled, so its chip is gone and the line stays true. */
export const SEED_LANDED = 'the sample week is here'

/** How the brain's reload offer reads once its stack is in (a later load in
    this page, or the next start): settled, so its chip is gone. */
export const BRAIN_LANDED = "your brain's recall is here"
