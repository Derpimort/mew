/* BrainPort — the engine-agnostic contract between MEW and a knowledge
   brain. MEW is a SENSE (it writes what happens) and a recall CONSUMER (it
   reads what matters into the model's context). Pure contract: any
   `gbrain serve` endpoint satisfies it — a desktop sidecar, a dev's own
   install, or a hosted engine. Every implementation must degrade
   gracefully: a dead brain can never block the week. */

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
  timeline?: { slug: string; date: string; summary: string }[]
  title?: string
  /** server-stamped metadata, present on pages read from the brain */
  updatedAt?: string
  deletedAt?: string | null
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
  /** Fire-and-forget write; failures warn and flip health, never throw. */
  ingest(page: BrainPage): Promise<void>
  /** Durable record write for the sync outbox. Rejects when disabled or when
      the brain does not acknowledge the write. */
  putRecord(page: BrainPage): Promise<void>
  /** mew-record pages changed strictly after `after`, ascending and complete.
      The cursor is the last returned server timestamp. Rejects on failure. */
  listChanged(after?: string, opts?: { includeDeleted?: boolean }): Promise<BrainChanges>
  /** A page with its server metadata; null only when the brain says it is absent. */
  getPage(slug: string): Promise<BrainPage | null>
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
