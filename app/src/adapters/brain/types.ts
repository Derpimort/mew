/* BrainPort — the engine-agnostic contract between MEW and a knowledge
   brain. MEW is a SENSE (it writes what happens) and a recall CONSUMER (it
   reads what matters into the model's context). Pure contract: any
   `gbrain serve` endpoint satisfies it — a desktop sidecar, a dev's own
   install, or a hosted engine. Every implementation must degrade
   gracefully: a dead brain can never block the week. */

export interface BrainTimelineEntry {
  slug: string
  date: string
  summary: string
}

export interface BrainPage {
  slug: string
  /** page taxonomy: task | person | week | pref | … (brains may auto-type) */
  type?: string
  /** full markdown body (frontmatter added by the adapter); omit for
      timeline-only writes — the target pages are stubbed if missing */
  body?: string
  tags?: string[]
  /** slugs this page links to (person/<name>, week/<dayKey>, …) */
  links?: string[]
  /** timeline entries to attach: date is YYYY-MM-DD */
  timeline?: BrainTimelineEntry[]
  title?: string
  /** server-stamped metadata, present on pages read from the brain */
  updatedAt?: string
  deletedAt?: string | null
}

export interface BrainRecordPage extends BrainPage {
  type: string
  title: string
  tags: string[]
  body: string
}

export class BrainToolError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'BrainToolError'
    this.code = code
  }
}

/** A refusal that retrying cannot fix (invalid parameters, content gate). */
export class BrainRejected extends BrainToolError {
  constructor(code: string, message: string) {
    super(code, message)
    this.name = 'BrainRejected'
  }
}

/** The pinned feed cannot resume a full page sharing one exact timestamp. */
export class BrainCursorError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BrainCursorError'
  }
}

export interface BrainChange {
  slug: string
  updatedAt: string
  deletedAt: string | null
}

export interface BrainChanges {
  pages: BrainChange[]
  /** pass back as `after` on the next sync; null only for an empty first sync */
  cursor: string | null
}

export interface RecallOpts {
  limit?: number
  /** 'mew' (default): only the page namespaces MEW itself writes —
      task/ week/ pref/ person/ project/. 'all': the whole brain, every
      agent's pages, each line carrying its source. Strictly opt-in. */
  scope?: 'mew' | 'all'
}

/** The structured rule shape lives in the domain (it outlives any brain). */
export type { PrefKind, PrefPayload } from '../../domain/types'
import type { PrefPayload } from '../../domain/types'

export interface BrainPort {
  /** Fire-and-forget write; failures warn and flip health, never throw.
      Answers whether every write of the page landed (task 147): false with
      the brain off, or when a write did not land after its one retry. */
  ingest(page: BrainPage): Promise<boolean>
  /** Durable record write for the sync outbox. Rejects when disabled or when
      the brain does not acknowledge the write. BrainRejected is permanent. */
  putRecord(page: BrainRecordPage): Promise<void>
  /** mew-record pages, ascending, with a one-minute lookback behind `after` for
      transaction-start timestamps on Postgres. Callers hash-filter the overlap.
      opts.tag lists the legacy chat-digest pages; that import runs on connect
      until every page has come home, and again after a restore. The cursor is the
      greatest of `after` and the returned server timestamps. */
  listChanged(
    after?: string,
    opts?: { includeDeleted?: boolean; tag?: string }
  ): Promise<BrainChanges>
  /** A page with its server metadata; null only when the brain says it is absent. */
  getPage(slug: string): Promise<BrainPage | null>
  /** A day's exact timeline entries; null means no answer (or a stand-in without
      the read), which is not proof that an entry is absent. */
  getTimeline?(slug: string): Promise<BrainTimelineEntry[] | null>
  /** Bring back a page the brain soft-deleted, so a put reaches it again (a
      put alone stores into a deleted page and leaves it deleted). Resolves
      when the page is live, or absent and so free for a put; rejects like
      putRecord. */
  restorePage(slug: string): Promise<void>
  /** Hybrid recall: short, citable lines for the model's context. [] is a
      real empty answer; null means the brain didn't answer (unreachable or
      errored) — degraded, not empty, so callers can say so instead of
      passing silence off as an empty history (#249). Never rejects. */
  recall(question: string, opts?: RecallOpts): Promise<string[] | null>
  /** Cheap reachability probe (also flipped by every failed call). */
  health(): Promise<boolean>
  /** Every stored preference (tag=preference), newest first; [] on failure. */
  listPrefs(): Promise<PrefPayload[]>
  /** Outgoing link targets of a page (slugs). Empty on any failure —
      silence, not error. */
  links(slug: string): Promise<string[]>
}
