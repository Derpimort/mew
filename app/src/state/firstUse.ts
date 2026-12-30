/* Code first paint can do without loads on first use, in its own chunk (PERF 1):
   the calendar's network side, the command palette, the weekly review and the
   first-run seed. One load at a time; a load that failed (offline on the web,
   or a chunk gone after an update) is not kept, so the next use tries again.
   The guard in state/__tests__/lazy-first-use.test.ts keeps each of these
   modules off the static import graph. */

export interface FirstUse<T> {
  /** The module once it has arrived, else null: a caller that has it goes on
      in the same turn, exactly as it did when the module was eager. */
  ready(): T | null
  /** Load it once; resolves with the module, rejects when the chunk did not
      arrive (and forgets that load, so the next call fetches again). */
  load(): Promise<T>
}

export function firstUse<T>(importer: () => Promise<T>): FirstUse<T> {
  let mod: T | null = null
  let pending: Promise<T> | null = null
  return {
    ready: () => mod,
    load: () =>
      (pending ??= importer().then(
        (m) => (mod = m),
        (err: unknown) => {
          pending = null
          throw err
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
  seed: `Your sample week arrives as soon as you're back online — reload MEW then.`,
} as const
