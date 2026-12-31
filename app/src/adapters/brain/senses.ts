/* Senses — pure mapping from what happens in MEW to brain pages. No I/O:
   the store decides WHEN to ingest; this decides WHAT a moment looks like
   as knowledge. Positive voice carries through ("rolled", never "missed"). */

import type { Block, ChatMessage } from '../../domain/types'
import type { LearnedRule } from '../../domain/prefs'
import { prefKey } from '../../domain/prefMerge'
import { fmtTime } from '../../domain/time'
import { BrainToolError, type BrainPage, type PrefPayload } from './types'
import { letGoPref, prefFromBody, prefSlug, ruleDims, ruleSlug, slugify } from './records'
import { explicitProjectFrom } from './senseNames'

/* Slugs and the fence reader live in records.ts, the one home of the page
   format; the project names the store reads on first paint live in
   senseNames.ts (PERF 2). Senses keeps their exports so every caller reads
   the same. */
export { slugify }
export { explicitProjectFrom, knownProjectsFrom } from './senseNames'

const STOP_NAMES = new Set(['the', 'a', 'an', 'team', 'everyone', 'all', 'me', 'us', 'them'])

/** People a title names. Deliberate patterns only — guessing wrong people
    into the graph is worse than missing one:
    "interview — mira"          → mira
    "sync: jordan/remy"         → jordan, remy
    "1:1 with dana"               → dana                                   */
export function peopleFrom(title: string): string[] {
  const out = new Set<string>()
  const dash = title.match(
    /^(?:.*\b(?:interview|call|sync|meeting|1:1|chat|review)\b.*?)—\s*(.+)$/i
  )
  if (dash) {
    for (const part of dash[1].split(/[,/&]|\band\b/i)) {
      const name = slugify(part)
      if (name && !STOP_NAMES.has(name)) out.add(name)
    }
  }
  const colon = title.match(/\b(?:sync|call|meeting|1:1|standup)\s*:\s*(.+)$/i)
  if (colon) {
    for (const part of colon[1].split(/[,/&]|\band\b/i)) {
      const name = slugify(part)
      if (name && !STOP_NAMES.has(name)) out.add(name)
    }
  }
  const withM = title.match(/\bwith\s+([a-z][a-z'-]+)\s*$/i)
  if (withM) {
    const name = slugify(withM[1])
    if (name && !STOP_NAMES.has(name)) out.add(name)
  }
  return [...out].map((n) => `person/${n}`)
}

export function taskSlug(title: string): string {
  return `task/${slugify(title.split('—')[0].trim())}`
}

/** project/ links for a title: its explicit declaration, plus any known
    project whose name the title carries as a fragment. */
export function projectsFrom(title: string, known: Iterable<string> = []): string[] {
  const out = new Set<string>()
  const explicit = explicitProjectFrom(title)
  if (explicit) out.add(`project/${explicit}`)
  const titleSlug = slugify(title)
  for (const k of known) {
    if (k && titleSlug.includes(k)) out.add(`project/${k}`)
  }
  return [...out]
}

/* task 88: 'reopened' follows a 'completed' the owner took back: the day's
   timeline keeps both, in order, so the page reads as the day went */
export type BlockEventKind = 'completed' | 'rolled' | 'interrupted' | 'reopened'

/** A block event becomes: the day's timeline entry + an upserted task page
    linked to the day and any people the title names. */
export function blockEventPage(
  b: Block,
  kind: BlockEventKind,
  dayKey: string,
  atMin: number,
  knownProjects: Iterable<string> = [],
  /* the day it happened on (task 88 review Y3): named before the time when
     it is another day than the page's, so Monday's page reads the Wednesday
     it was checked off */
  onDay: string = dayKey
): BrainPage {
  const title = b.title.split('—')[0].trim()
  const dur = b.endMin - b.startMin
  const deep = b.tag === 'work' && dur >= 60
  /* outcome words give recall substance: "ran over" is the fact a pre-meeting
     heads-up most wants back. ≥10m past the planned end counts; under that is
     calendar noise, not an outcome. */
  const overMin = kind === 'completed' && onDay === dayKey ? atMin - b.endMin : 0
  const ranOver = overMin >= 10 ? ` · ran over +${overMin}m` : ''
  const when = `${onDay === dayKey ? '' : `${onDay} `}${fmtTime(atMin)}`
  const summary = `${when} ${kind} — ${title} (${dur}m${deep ? ', deep' : ''})${ranOver}`
  const people = peopleFrom(b.title)
  const projects = projectsFrom(b.title, knownProjects)
  return {
    slug: taskSlug(b.title),
    type: 'task',
    tags: ['mew', b.tag, kind],
    body: `# ${title}\n\nlast: ${kind} on ${dayKey} · planned ${fmtTime(b.startMin)}–${fmtTime(b.endMin)} (${dur}m)${ranOver}\n`,
    links: [`week/${dayKey}`, ...people, ...projects],
    timeline: [{ slug: `week/${dayKey}`, date: dayKey, summary }],
  }
}

/** A standing rule becomes one pref page. The slug is kind+match, so
    restating the same rule upserts — newest wins, count stays one. The
    payload travels as fenced JSON; the human line keeps it readable. */
export function prefPage(p: PrefPayload): BrainPage {
  return {
    slug: prefSlug(p),
    type: 'pref',
    tags: ['mew', 'preference', p.kind],
    body: `${p.match} → ${p.value}\n\nstated: "${p.stated.trim()}"\n\n\`\`\`json\n${JSON.stringify(p)}\n\`\`\`\n`,
  }
}

/** A forgotten standing rule (#15): the SAME slug as its prefPage, so the upsert
    replaces the brain's copy. It drops the 'preference' tag (listPrefs stops
    returning it) and keeps a plain record that it was let go, in the positive voice. */
export function forgottenPrefPage(p: Pick<PrefPayload, 'kind' | 'match'>): BrainPage {
  return {
    slug: prefSlug(p),
    type: 'pref',
    tags: ['mew', 'forgotten-preference', p.kind],
    body: `${p.match} — let go of this rule; MEW no longer applies it.\n`,
  }
}

/** The rule an older pref page at `slug` holds, by its key: the payload of a
    live page, or the words of a "let go" page. Null for neither. */
function olderPrefKey(slug: string, body: string): string | null {
  const live = prefFromBody(body)
  if (live) return prefKey(live)
  const gone = letGoPref(slug, body)
  return gone ? prefKey(gone) : null
}

/** Task 242: where an older rule page lands. A rule whose words' slug is cut
    at 64 has a page of its own (prefSlug), but rc1 put it at the cut slug,
    where a page an older MEW wrote may hold this same rule, live or let go:
    then the page goes back there, so the rule keeps one page (no second copy,
    none left behind). A page there that holds another rule, or no page
    (null: the brain says it is absent), leaves it at its own slug. A read
    that goes wrong (it does not answer, or answers with neither a page nor
    page_not_found) says nothing about where the rule lives, so the page goes
    nowhere: null, a page that did not go, which the next connect's replay
    sends (review M1). Every other page is as built. `read` is the brain
    port's page read. */
export async function keptPage(
  page: BrainPage,
  read: (slug: string) => Promise<BrainPage | null>
): Promise<BrainPage | null> {
  const cut = /^(pref\/.+)--[0-9a-f]{6}$/.exec(page.slug)?.[1]
  const mine = cut && page.body ? olderPrefKey(page.slug, page.body) : null
  if (!cut || !mine) return page
  let there: BrainPage | null
  try {
    there = await read(cut)
  } catch (err) {
    return err instanceof BrainToolError ? page : null
  }
  return there?.body && olderPrefKey(cut, there.body) === mine ? { ...page, slug: cut } : page
}

/** A rule confirmed from repetition (#327) becomes one page, so recall and
    cross-session survival ride the graph. Slug is the match, so re-confirming
    upserts. Local memory is the always-on floor; this only enriches when a
    brain is connected. */
export function learnedRulePage(r: LearnedRule): BrainPage {
  const dims = ruleDims(r)
  return {
    slug: ruleSlug(r.match),
    type: 'pref',
    tags: ['mew', 'learned', 'rule'],
    body: `${r.match} → ${dims || 'confirmed'}\n\nlearned from what you repeatedly do, confirmed by you\n\n\`\`\`json\n${JSON.stringify(r)}\n\`\`\`\n`,
  }
}

/** A learned rule let go (task 72, M11): the SAME slug as its
    learnedRulePage, so the upsert replaces the brain's copy. It drops the
    'learned' tag and keeps the line an older MEW writes on a rule it let go,
    which the move reads as that rule let go. */
export function forgottenRulePage(match: string): BrainPage {
  return {
    slug: ruleSlug(match),
    type: 'pref',
    tags: ['mew', 'forgotten-rule'],
    body: `${match} — let go of this rule; MEW no longer applies it.\n`,
  }
}

/** Parse a pref page body back into its payload (null on anything off). Reads
    the pages above and the v1 record pages alike; a retired v1 record is null. */
export function parsePrefBody(body: string): PrefPayload | null {
  return prefFromBody(body)
}

/** The evening debrief, landing on the day page's timeline — the same story
    chat told, durable for week-in-review to read back. */
export function debriefPage(body: string, dayKey: string): BrainPage {
  return {
    slug: `week/${dayKey}`,
    tags: ['mew'],
    timeline: [
      { slug: `week/${dayKey}`, date: dayKey, summary: `debrief: ${body.replace(/\n/g, ' · ')}` },
    ],
  }
}

/** A batch of chat turns → one timeline-only write on the day page.
    Nudges never go in (engine chatter isn't the user's story). */
export function chatBatchPage(turns: ChatMessage[], dayKey: string): BrainPage | null {
  const said = turns.filter((t) => t.role === 'user' || t.role === 'mew')
  if (!said.length) return null
  return {
    slug: `week/${dayKey}`,
    tags: ['mew'],
    timeline: said.map((t) => ({
      slug: `week/${dayKey}`,
      date: dayKey,
      summary: `${t.role === 'user' ? 'you' : 'mew'}: ${t.body.slice(0, 140)}`,
    })),
  }
}

/** 60s coalescing batcher for chat turns — pure factory, fake-timer friendly. */
export function makeChatBatcher(
  flush: (turns: ChatMessage[], dayKey: string) => void,
  delayMs = 60_000
): { add(turn: ChatMessage, dayKey: string): void; flushNow(): void } {
  let pending: ChatMessage[] = []
  let pendingDay = ''
  let timer: ReturnType<typeof setTimeout> | null = null
  const fire = () => {
    timer = null
    if (!pending.length) return
    const batch = pending
    const day = pendingDay
    pending = []
    flush(batch, day)
  }
  return {
    add(turn, dayKey) {
      /* a day rollover mid-batch flushes the old day first */
      if (pending.length && pendingDay !== dayKey) fire()
      pendingDay = dayKey
      const existing = pending.findIndex((t) => t.id === turn.id)
      if (existing < 0) pending.push(turn)
      else pending[existing] = turn
      if (!timer) timer = setTimeout(fire, delayMs)
    },
    flushNow() {
      if (timer) clearTimeout(timer)
      fire()
    },
  }
}

/* ── condensation (#250 phase 2): old chat → one durable digest per day ──
   Chat older than the horizon stops being scrollback and becomes knowledge:
   the day's turns distill into ONE page the brain can recall, then the raw
   rows prune locally (store.ts owns when; this owns what). The page is an
   idempotent BODY upsert — no timeline entries — because the prune waits for
   proof the write landed: a retried ingest must overwrite itself, never
   append a second copy. The slug stays in the week/ namespace so MEW-scope
   recall surfaces it, but is its own page (`-chat` suffix) so the day page's
   timeline is never clobbered. */

/** Cap on digest lines per day — a digest is the story, not the transcript. */
export const CONDENSE_MAX_LINES = 20

/* MEW lines that carry a committed fact (the ✓-class confirmations every
   executor returns) — the durable half of a day's story. Prose replies and
   parenthetical asides are conversation, not facts, and fall away. */
const DURABLE_MEW =
  /^(done|moved|held|released|kept|placed|started|right-sized|updated|removed|cleared|marked|remembered|captured|imported|restored|undone|paused|guarded|pulled)\b/i

/** The digest page's slug for a day — named here so the store's read-back
    proof (links of this slug must include the day page) can't drift. */
export function condensedChatSlug(dayKey: string): string {
  return `week/${dayKey}-chat`
}

/** A past day's chat turns → one digest page, or null when the day holds no
    user/mew turns at all (nudges are engine chatter, not the user's story —
    same rule as chatBatchPage). Kept lines: everything the user said, plus
    MEW's committed facts; a day of pure prose keeps its turns rather than
    condensing to nothing. Deterministic, so a retry re-produces the same
    page byte-for-byte. */
export function condenseChatPage(turns: ChatMessage[], dayKey: string): BrainPage | null {
  const said = turns.filter((t) => t.role === 'user' || t.role === 'mew')
  if (!said.length) return null
  const durable = said.filter((t) => t.role === 'user' || DURABLE_MEW.test(t.body))
  const kept = (durable.length ? durable : said).slice(0, CONDENSE_MAX_LINES)
  const lines = kept.map(
    (t) =>
      `- ${t.role === 'user' ? 'you' : 'mew'}: ${t.body.replace(/\s+/g, ' ').trim().slice(0, 160)}`
  )
  return {
    slug: condensedChatSlug(dayKey),
    type: 'week',
    tags: ['mew', 'chat-digest'],
    body: `# chat — ${dayKey}, distilled\n\n${lines.join('\n')}\n`,
    links: [`week/${dayKey}`],
  }
}
