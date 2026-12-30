/* Code first paint can do without loads on first use, in its own chunk (PERF 1):
   the calendar's network side, the command palette, the weekly review and the
   first-run seed. One load at a time; a load that failed (offline on the web,
   or a chunk gone after an update) is not kept, so the next use tries again.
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

export function firstUse<T>(
  importer: () => Promise<T>,
  reimport: (url: string) => Promise<unknown> = freshImport
): FirstUse<T> {
  let mod: T | null = null
  let pending: Promise<T | null> | null = null
  let failed: string | null = null
  let tries = 0
  const fetchIt = (): Promise<T> => {
    if (!failed) return importer()
    tries++
    const sep = failed.includes('?') ? '&' : '?'
    return reimport(`${failed}${sep}retry=${tries}`) as Promise<T>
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

/* What MEW says when a part of it did not arrive. One positive line each: it
   names the part, says when it opens, and what to do then. */
export const NOT_LOADED = {
  calendarFile: `I can read that calendar file as soon as you're back online — import it again then.`,
  calendarSync: `picks up once you're online`,
  palette: `The command palette opens as soon as you're back online — press the shortcut again then.`,
  review: `Your week in review opens as soon as you're back online — ask for it again then.`,
  seed: `Your week starts empty this time — the sample week needs a connection. Everything else works as usual.`,
} as const
