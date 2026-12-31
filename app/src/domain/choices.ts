/* Clickable option chips (#254 · offer_choices) — pure chat-shape predicates.
   One home for "is this chip still live?", shared by the store's pick guard
   and the session log's inert rendering, so both always agree. Liveness is
   DERIVED from the chat itself (a picked flag, a newer user message), never
   stored — the same computed-not-stored law as liveNow. */

import type { ChatChoice, ChatMessage, NudgeAction } from './types'

/** The which-block ask's "both" / "all of them" chip: its pick removes exactly
    the blocks the ask named, read from its preview by id (task 138) */
export const REMOVE_NAMED = 'remove-named'

/** True once any option on the message was picked; a side chip's pick (the
    day's start, an anchor's room on a proposal) leaves the others live. */
export function choicePicked(msg: ChatMessage): boolean {
  return (msg.choices ?? []).some((c) => c.picked && !c.side)
}

/** Index of the newest user message, -1 when none. The one number a log needs
    to mark every older choices row superseded in a single pass (the session
    log computes it once per render and hands each row a boolean). */
export function lastUserIndex(chat: ChatMessage[]): number {
  for (let i = chat.length - 1; i >= 0; i--) if (chat[i].role === 'user') return i
  return -1
}

/** A choices message is superseded the moment any newer user message lands —
    typed or picked, the question below it has been answered or left behind.
    A message the chat does not hold is superseded by definition. */
export function choicesSuperseded(chat: ChatMessage[], msgId: string): boolean {
  const idx = chat.findIndex((m) => m.id === msgId)
  return idx < 0 || idx < lastUserIndex(chat)
}

/** True when the message offers a way back that stays open through the chat
    (ChatChoice.lasting): a newer user message leaves it live. */
export function choicesLast(msg: ChatMessage): boolean {
  return (msg.choices ?? []).some((c) => c.lasting)
}

/** Chips stay clickable only while the question is live: options exist, none
    picked yet, and no newer user message has landed (a way back that lasts
    stays live through those). */
export function choicesActive(chat: ChatMessage[], msg: ChatMessage): boolean {
  return (
    (msg.choices?.length ?? 0) > 0 &&
    !choicePicked(msg) &&
    (choicesLast(msg) || !choicesSuperseded(chat, msg.id))
  )
}

/* Plan-mode scenario cards (#293) ride the exact same grammar: one pick, a
   newer user message supersedes, liveness derived — never stored. Shared by
   the store's pickScenario guard and the session log's inert rendering. */

/** True once any scenario on the message was picked. */
export function scenarioPicked(msg: ChatMessage): boolean {
  return (msg.scenarios ?? []).some((s) => s.picked)
}

/** Scenario cards stay pickable only while the offer is live: scenarios exist,
    none picked yet, and no newer user message has landed. */
export function scenariosActive(chat: ChatMessage[], msg: ChatMessage): boolean {
  return (
    (msg.scenarios?.length ?? 0) > 0 && !scenarioPicked(msg) && !choicesSuperseded(chat, msg.id)
  )
}

/* Nudge cards (task 92): a tick can ask the same thing again while an older
   card still waits (the right-size ask comes back after its cooldown). The
   newest card is the live one. An older card that asks the same keeps its
   words, and its actions go inert, so the same action is never offered twice.
   The same ask is the same kind of nudge about the same thing, with the same
   actions: its type, its whole payload and its action ids. A card with no
   actions asks nothing. "Newer" is a later time, not a later place in the
   chat: a start reads the chat back from storage, and two cards made in the
   same millisecond can come back in either order, so a tie makes neither card
   inert. Shared by the store's nudgeAction guard and the log. */

/** The ask a nudge card makes, or null for any other row. */
function nudgeAsk(m: ChatMessage): string | null {
  if (m.role !== 'nudge' || !m.nudgeType || !m.actions?.length) return null
  const p = m.payload ?? {}
  const fields = Object.keys(p)
    .sort()
    .map((k) => [k, p[k]])
  return JSON.stringify([m.nudgeType, fields, m.actions.map((a) => a.id)])
}

/** The ids of the nudge cards that a later card in the chat asks again: two passes. */
export function nudgesAskedAgain(chat: readonly ChatMessage[]): ReadonlySet<string> {
  const latest = new Map<string, number>()
  const asks = chat.map(nudgeAsk)
  asks.forEach((ask, i) => {
    if (ask != null) latest.set(ask, Math.max(latest.get(ask) ?? -Infinity, chat[i].ts))
  })
  const again = new Set<string>()
  asks.forEach((ask, i) => {
    if (ask != null && chat[i].ts < latest.get(ask)!) again.add(chat[i].id)
  })
  return again
}

/** True when a later card in the chat asks what this nudge card asks. */
export function nudgeAskedAgain(chat: readonly ChatMessage[], msgId: string): boolean {
  const msg = chat.find((m) => m.id === msgId)
  const ask = msg ? nudgeAsk(msg) : null
  if (ask == null) return false
  return chat.some((m) => m.ts > msg!.ts && nudgeAsk(m) === ask)
}

/* ── a remove ask answered in words (#131) ─────────────────────────────
   The remove ask says "Tell me which, or say "both"/"all of them"", so a typed
   answer must do what the chip would. While the newest live chips message is a
   remove ask (every option removes), a typed reply that names one chip resolves
   to it: its label, the all-chip's words ("both", "all", "all of them",
   "remove all of them"), a day ("the thursday one", "thursday's") or a time
   ("the 12:00"), each only when it points at exactly one chip. Anything else is
   null, so it's an ordinary message exactly as before. */

const DAY_WORDS = 'today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday'
/* the all-chip in words: "all"-words fit any count, "both" only two, "all N"
   only N; a count word that doesn't fit is answered, never acted on */
const ALL_WORDS = /^(?:(?:remove|drop|delete)\s+)?(?:all(?:\s+of\s+them)?|them\s+all)$/
const BOTH_WORDS = /^(?:(?:remove|drop|delete)\s+)?both(?:\s+of\s+them)?$/
const ALL_N_WORDS =
  /^(?:(?:remove|drop|delete)\s+)?all\s+(two|three|four|five|six|seven|eight|\d+)(?:\s+of\s+them)?$/
const COUNT_WORDS: Record<string, number> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
}

const SPENT_ACT_IDS = new Set([
  'brain-records-yes',
  'brain-records-here',
  'adopt-back',
  'sample-send',
  'end-fill',
  'day-use',
  'day-min',
  'day-meals',
  'day-start',
])
const SPENT_ACK_IDS = new Set(['keep', 'leave', 'day-keep', 'notnow', 'later'])

function spentAck(choice: ChatChoice): boolean {
  return (
    choice.family === 'ack' || SPENT_ACK_IDS.has(choice.id) || choice.id.startsWith('offer-keep-')
  )
}

export type SpentAnswer = 'act' | 'ack' | 'answered' | 'todo'

function spentFamily(choice: ChatChoice): ChatChoice['family'] | null {
  // Chips stored before family ids keep the original roll label as their rescue fallback.
  return choice.family ?? (choice.label === 'roll to tomorrow' ? 'rescue' : null)
}

/** What a spent chip's own words mean now: a safe act, an acknowledgment, an
   answered offer, a to-do, or an ordinary message. Family and current pick
   state decide, never a literal weekday or rescue time. */
export function spentAnswer(
  msg: ChatMessage,
  choice: ChatChoice,
  _text: string
): SpentAnswer | null {
  if (choice.id === 'brain-records-yes' || choice.id === 'brain-records-here') return 'act'
  const act =
    SPENT_ACT_IDS.has(choice.id) ||
    choice.id.startsWith('close-aside-') ||
    choice.id.startsWith('series-clash-') ||
    choice.id.startsWith('rule-fit-') ||
    choice.id.startsWith('day-room-')
  const family = spentFamily(choice)
  const ack = spentAck(choice)
  if (!act && !family && !ack) return null
  if (msg.choices?.some((c) => c.picked)) return 'answered'
  if (act) return 'act'
  if (family === 'todo') return 'todo'
  if (ack) return 'ack'
  return 'answered'
}

/** The next step after a closed or answered offer, in the owner's words. */
export function spentLine(choice: ChatChoice, picked = false): string {
  const state = picked ? 'already answered' : 'now closed'
  const family = spentFamily(choice)
  if (family === 'series')
    return `"${choice.label}" was for a series offer ${state}. For those words, type "${choice.reply}".`
  if (family === 'rescue')
    return `"${choice.label}" was for a rescue offer ${state}. For those words, type "${choice.reply}".`
  if (choice.id === 'adopt-back')
    return `"${choice.label}" was for an offer already answered. Your rules hold that answer.`
  if (choice.id === 'sample-send')
    return `"${choice.label}" was for an offer already answered. Your brain holds that answer.`
  if (family === 'todo')
    return `"${choice.label}" was for an offer already answered. The Inbox holds that answer.`
  return `"${choice.label}" was for an offer already answered. The week shows that answer. "undo that" takes back the newest change.`
}

/** A known chip's exact label after its offer is spent. The newest matching
   chip is returned with its message; the store decides whether its act still
   applies. This never matches a label inside a longer sentence. */
export function spentChipLabel(
  chat: ChatMessage[],
  text: string
): { msgId: string; choice: ChatChoice } | null {
  const said = norm(text)
  if (!said) return null
  for (let i = chat.length - 1; i >= 0; i--) {
    const choice = chat[i].choices?.find((c) => norm(c.label) === said)
    if (choice) return { msgId: chat[i].id, choice }
  }
  return null
}

/** A typed reply that IS one of the live chips' own labels (#139): the pick the
    tap would make, for every chip family — a rescue offer, a no-room time, a
    batch confirm, a series-scope ask. Typing what is on screen was doing nothing
    outside a remove ask: some labels became inbox thoughts, others got the
    generic help line.

    Whole-message and exact, with case, surrounding space and one trailing
    ./!/? aside, and only when the words point at exactly ONE chip. The richer
    per-family readings (a remove ask's "both", "the thursday one", a count that
    does not fit) stay with typedRemoveAnswer, which the store tries first — this
    is the floor under all of them, not a replacement.

    Pure: it returns which chip on which message, and the store routes it through
    pickChoice, so the pick-time re-checks (#94) and retiring the chips are the
    tap's own, not a second implementation.

    Task 257: the chips it reads are every live chip on screen, newest message
    first. A lasting way back stays tappable under newer chips ("send them too",
    "end it where it was", "bring them in"), and so do an older message's chips
    while no line of the owner's came after them; their words reach them as a
    tap does. Two live chips on different messages that read the same are the
    newest one's. */
export function typedChipLabel(
  chat: ChatMessage[],
  text: string
): { msgId: string; choiceId: string } | null {
  const said = norm(text)
  if (!said) return null
  const live = chat.filter((m) => choicesActive(chat, m)).reverse()
  /* one pass over the screen: the newest message holding a chip that reads
     the words answers, with that chip when it is the only one there; null when
     two chips there read the same; undefined when no chip on screen does */
  const pass = (reads: (c: ChatChoice) => boolean) => {
    for (const ask of live) {
      const hits = ask.choices!.filter(reads)
      if (hits.length) return hits.length === 1 ? { msgId: ask.id, choiceId: hits[0].id } : null
    }
    return undefined
  }

  /* the exact label first, ALWAYS — a chip that reads exactly what was typed can
     never be beaten by a looser reading of a different chip (#139 slice 2), on
     its own message or a newer one. An ambiguous exact match refuses here rather
     than falling through: two chips reading the same way are not resolved by
     trying harder. */
  const exact = pass((c) => norm(c.label) === said)
  if (exact !== undefined) return exact

  /* then the same labels read the way an owner types them (#139 slice 2 audit).
     Two gaps, both found by typing at the real ask: a which-block label carries
     a day in brackets it has no reason to look load-bearing ("the 8:30
     (Wednesday)"), and MEW's own question offers the bare time ("two blocks —
     8:30 or 18:30? Which one?") while the chip reads "the 8:30". A question that
     declines the words it just offered is MEW contradicting itself, so the
     reader accepts both shapes — and still only when they point at ONE chip. */
  return pass((c) => labelReadings(c.label).includes(said)) ?? null
}

/** The looser ways a chip's own label reads: without the qualifier it carries in
    brackets, and without a leading article. Kept general rather than tied to the
    which-block family, so an ask whose labels gain a qualifier later is answerable
    the day it ships. The exact label is not included — that pass has already run. */
function labelReadings(label: string): string[] {
  const base = norm(label)
  const noBracket = base.replace(/\s*\([^)]*\)$/, '').trim()
  const bare = (s: string) => s.replace(/^the\s+/, '')
  return [...new Set([noBracket, bare(base), bare(noBracket)])].filter((s) => s && s !== base)
}

/** one shape for comparing what was typed with what a chip reads */
function norm(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, '')
    .replace(/\s+/g, ' ')
}

export function typedRemoveAnswer(
  chat: ChatMessage[],
  text: string,
  /* the clock, kept for the callers: since task 138 the re-offered ask reads
     the same on any day */
  _nowMs: number
): { msgId: string; choiceId: string } | { clarify: string; choices?: ChatChoice[] } | null {
  let ask: ChatMessage | undefined
  for (let i = chat.length - 1; i >= 0; i--) {
    if ((chat[i].choices?.length ?? 0) > 0) {
      ask = chat[i]
      break
    }
  }
  if (!ask || !choicesActive(chat, ask)) return null
  const options = ask.choices!
  if (!options.every((c) => /^remove\s/i.test(c.reply))) return null
  const pick = (c: { id: string } | undefined) => (c ? { msgId: ask!.id, choiceId: c.id } : null)
  const one = <T>(xs: T[]): T | undefined => (xs.length === 1 ? xs[0] : undefined)

  const said = text
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, '')
    .replace(/\s+/g, ' ')
  const bare = said.replace(/^(?:remove|drop|delete)\s+/, '')
  const label = (c: { label: string }) => c.label.toLowerCase()

  const exact = one(options.filter((c) => label(c) === said || label(c) === bare))
  if (exact) return pick(exact)
  /* the which-block ask's named chip, by its id (task 138): an ask posted
     before it carries its own "remove all" chip, which a tap or its label
     still picks as it always did */
  const allChip = options.find((c) => c.id === REMOVE_NAMED)
  if (allChip && (ALL_WORDS.test(said) || BOTH_WORDS.test(said) || ALL_N_WORDS.test(said))) {
    /* how many the ask is about: its line leads with the count ("3 "lunch" blocks") */
    const count = Number(ask.body.match(/^(\d+)\s/)?.[1] ?? options.length - 1)
    const n = said.match(ALL_N_WORDS)?.[1]
    const named = BOTH_WORDS.test(said) ? 2 : n ? (COUNT_WORDS[n] ?? Number(n)) : count
    if (named === count) return pick(allChip)
    /* "remove lunch: both" -> "lunch" (a title's own "all" stays: "All hands") */
    const base = allChip.reply.replace(/^remove |: (both|all of them)$/g, '')
    const many = count === 2 ? 'them both' : `all ${count}`
    /* The answer retired the ask's chips (#254: a newer user message settles
       them), so the line has to leave a way through: the very same chips come
       back under it — a tap, a label, a day or a time all answer again, and
       the line leads with the count so this message reads as the ask it
       repeats. That holds on a later day too: the named chip reads its blocks
       by id (task 138), and each time chip's own pick re-checks its day words
       (#94). */
    return {
      clarify: `${count} "${base}" blocks ahead — say "${allChip.label}" to drop ${many}, or tell me which one.`,
      /* the named chip keeps the blocks it names (its preview) */
      choices: options.map(({ picked: _picked, ...c }) => c),
    }
  }
  const day = bare.match(
    new RegExp(`^(?:the\\s+)?(?:one\\s+(?:on\\s+)?)?(${DAY_WORDS})(?:'s|’s)?(?:\\s+one)?$`)
  )
  if (day) return pick(one(options.filter((c) => label(c).split(' ')[0] === day[1])))
  const time = bare.match(/^(?:the\s+)?(?:one\s+at\s+)?(\d{1,2}:\d{2})(?:\s+one)?$/)
  if (time) return pick(one(options.filter((c) => label(c).endsWith(time[1]))))
  return null
}

/** a line that ends in a question mark asks; it answers no card */
const ASKS = /\?\s*$/

/** Task 258: an open nudge's button, typed. A nudge's card shows its buttons
    until one is tapped, so while a card is open, a line that reads as one of
    its buttons (case, surrounding space and one end mark aside, as a chip's
    label reads) is that button's tap. The newest open card whose button reads
    so is the one; `others` counts the earlier open cards with a button that
    reads the same, so the receipt can say which card it answered. Two buttons
    of one card that read the same answer for neither.

    Review of task 258: only a button that acts now reads (`acts`, the store's
    word: a reminder's Done whose block is done acts no more), and a line that
    asks ("done?") is a question, never a tap, as #426 reads it.

    Pure: the store routes the answer through nudgeAction, the tap's own path. */
export function typedNudgeAction(
  chat: ChatMessage[],
  text: string,
  acts: (m: ChatMessage, a: NudgeAction) => boolean = () => true
): { msgId: string; actionId: string; others: number } | null {
  if (ASKS.test(text)) return null
  const said = norm(text)
  if (!said) return null
  let hit: { msgId: string; actionId: string } | null = null
  let others = 0
  for (let i = chat.length - 1; i >= 0; i--) {
    const m = chat[i]
    if (!m.nudgeType || m.resolved || !m.actions?.length) continue
    const same = m.actions.filter((a) => norm(a.label) === said && acts(m, a))
    if (!same.length) continue
    if (hit) others++
    else if (same.length > 1) return null
    else hit = { msgId: m.id, actionId: same[0].id }
  }
  return hit && { ...hit, others }
}

/** Task 258: a shown scenario's name, typed. While the scenario cards are
    shown and none is picked, a line that reads as one card's name is its
    pick ("front-loaded", or "front loaded" as it is often typed). A line
    that asks ("front-loaded?") names none. Pure: the store routes it
    through pickScenario, the tap's own path. */
export function typedScenarioName(
  chat: ChatMessage[],
  text: string
): { msgId: string; scenarioId: string } | null {
  if (ASKS.test(text)) return null
  const said = norm(text).replace(/-/g, ' ')
  if (!said) return null
  const shown = chat.findLast((m) => (m.scenarios?.length ?? 0) > 0)
  if (!shown || !scenariosActive(chat, shown)) return null
  const named = shown.scenarios!.filter((x) => norm(x.name).replace(/-/g, ' ') === said)
  return named.length === 1 ? { msgId: shown.id, scenarioId: named[0].id } : null
}
