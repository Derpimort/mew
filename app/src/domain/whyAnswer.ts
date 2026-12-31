/* Task 107: "why is X there?" read from what placed the block: the reason it
   keeps (BlockWhy), the marks of the steps that laid it, or the standing
   rule it sits by. A move names the act and who made it, and a move of
   MEW's offers its way back again while that still applies. Pure: the
   executor hands in the week, the rulebook and the chat, and posts what
   this returns. */

import { choicePicked, choicesActive } from './choices'
import { andList, placementLabel } from './placement'
import { prefValueText } from './planPrefs'
import { previewFresh } from './preview'
import { addDaysKey, dayInWords, fromDayKey } from './time'
import type { Block, ChatChoice, ChatMessage, PrefPayload, WhyAsk } from './types'

const base = (b: Pick<Block, 'title'>) => b.title.split('—')[0].trim()
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)
const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
const POINTER = /^(?:it|that|this)(?: one)?$/

/** The reason still explains where the block stands. */
export const whyHolds = (b: Block): boolean =>
  !!b.why && b.why.day === b.dayKey && b.why.start === b.startMin

/** the kinds of rule that say where a block sits */
const PLACE_KINDS = new Set<PrefPayload['kind']>(['time-default', 'anchor', 'flex', 'float'])

function ruleHolds(p: PrefPayload, start: number): boolean {
  const s = p.spec
  if (s?.t === 'anchor') return Math.abs(start - s.atMin) <= s.toleranceMin
  if (s?.t === 'flex') return start >= s.earliestStartMin && start <= s.latestStartMin
  if (s?.t === 'float') return start >= s.startMin && start < s.endMin
  if (p.kind !== 'time-default') return false
  const m = p.value.match(/(\d{1,2}):(\d{2})/)
  return !!m && Number(m[1]) * 60 + Number(m[2]) === start
}

/** The standing rule for the block's place, by its name: the one it sits
    by (`holds`), else the one it sits off. */
export function placeRule(
  b: Block,
  prefs: readonly PrefPayload[]
): { rule: PrefPayload; holds: boolean } | null {
  const name = norm(base(b))
  const mine = prefs.filter((p) => PLACE_KINDS.has(p.kind) && norm(p.match) === name)
  const holds = mine.find((p) => ruleHolds(p, b.startMin))
  if (holds) return { rule: holds, holds: true }
  return mine[0] ? { rule: mine[0], holds: false } : null
}

/** "paperwork starts 20:30", "lunch 45–60 min, starting between 11:00 and 13:30" */
const ruleWords = (p: PrefPayload) => `${p.match} ${prefValueText(p)}`

/** The block a "why" asks about. By name (or "it": the block last touched),
    on the day and at the time it names. Of several, the one last touched;
    for a move, the newest one moved, then one off its rule; else the next
    one still ahead, or the latest. */
export function whyTarget(
  blocks: readonly Block[],
  ask: WhyAsk,
  todayKey: string,
  nowMin: number,
  referentId: string | null | undefined,
  prefs: readonly PrefPayload[]
): Block | null {
  const live = blocks.filter((b) => b.status !== 'rolled')
  const q = norm(ask.query.replace(/^(?:my|the|your)\s+/i, ''))
  if (!q) return null
  let pool = POINTER.test(q)
    ? live.filter((b) => b.id === referentId)
    : live.filter((b) => norm(base(b)) === q)
  if (!pool.length && !POINTER.test(q))
    pool = live.filter((b) => ` ${norm(b.title)} `.includes(` ${q} `))
  if (ask.dayOffset != null) {
    const key = addDaysKey(todayKey, ask.dayOffset)
    pool = pool.filter((b) => b.dayKey === key)
  }
  if (ask.weekday != null) pool = pool.filter((b) => fromDayKey(b.dayKey).getDay() === ask.weekday)
  if (ask.startMin != null) pool = pool.filter((b) => b.startMin === ask.startMin)
  if (pool.length < 2) return pool[0] ?? null
  const touched = pool.find((b) => b.id === referentId)
  if (touched) return touched
  const inOrder = [...pool].sort(
    (a, b) => a.dayKey.localeCompare(b.dayKey) || a.startMin - b.startMin
  )
  const next = (of: Block[]) =>
    of.find((b) => b.dayKey > todayKey || (b.dayKey === todayKey && b.endMin > nowMin)) ??
    of.at(-1)!
  if (ask.moved) {
    const moves = inOrder.filter((b) => whyHolds(b) && b.why!.act === 'moved' && b.why!.by)
    if (moves.length) {
      const rank = (b: Block) => (b.why!.by === 'mew' ? 1 : 0)
      return [...moves].sort((a, b) => rank(b) - rank(a) || b.why!.on.localeCompare(a.why!.on))[0]
    }
    const off = inOrder.filter((b) => placeRule(b, prefs)?.holds === false)
    if (off.length) return next(off)
  }
  return next(inOrder)
}

/** The line when no block answers to the name. */
export function whyMissing(query: string): string {
  return POINTER.test(norm(query))
    ? 'Name the block, and I’ll say what placed it.'
    : `"${query}" is a name the week has yet to hold.`
}

/** A move's way back: the chip that puts the block back where it stood
    before the move, while that still applies, and whether it is still live
    on screen (a lasting one) or is offered again with the answer. `with`
    names the other blocks the same tap puts back. */
export function wayBackFor(
  chat: readonly ChatMessage[],
  blocks: Block[],
  b: Block,
  todayKey: string
): { msgId: string; choice: ChatChoice; live: boolean; with: string[] } | null {
  const from = b.why?.from
  for (let i = chat.length - 1; i >= 0; i--) {
    const m = chat[i]
    if (!m.choices?.length || choicePicked(m)) continue
    for (const c of m.choices) {
      if (c.picked || !c.appliesPreview || !c.preview) continue
      const mine = c.preview.ghosts.find(
        (g) =>
          g.kind === 'move' &&
          g.blockId === b.id &&
          (from ? g.dayKey === from.day && g.startMin === from.start : !!g.restores)
      )
      if (!mine || !previewFresh(blocks, c.preview, todayKey)) continue
      const others = c.preview.ghosts
        .filter((g) => g !== mine && g.kind !== 'add' && g.blockId !== b.id)
        .map((g) => base(g))
      return {
        msgId: m.id,
        choice: c,
        live: choicesActive([...chat], m),
        with: [...new Set(others)],
      }
    }
  }
  return null
}

/** What placed the block, in one line. `back`: the way back a move of
    MEW's still has (from wayBackFor). */
export function whyLine(inp: {
  b: Block
  prefs: readonly PrefPayload[]
  todayKey: string
  back?: { live: boolean; with: string[] } | null
}): string {
  const { b, prefs, todayKey, back } = inp
  const name = cap(base(b))
  const at = placementLabel(b, todayKey)
  if (b.external) return `${name} sits ${at} as your calendar has it; I plan around it.`
  const w = whyHolds(b) ? b.why! : null
  /* the day of the act, when it was not today: "On Tuesday, …" */
  const lead = (on: string) => (on === todayKey ? '' : `On ${dayInWords(on, todayKey)}, `)
  const opener = (on: string, s: string) => (on === todayKey ? cap(s) : `${lead(on)}${s}`)
  const notes = w?.notes?.length ? ` — ${w.notes.join('; ')}` : ''
  const asked = (ask: string) => `"${ask.length > 100 ? `${ask.slice(0, 99)}…` : ask}"`
  if (w?.by === 'owner') return opener(w.on, `you moved ${name} to ${at}${notes}.`)
  if (w?.by === 'mew' && w.act === 'moved') {
    const why = w.cleared
      ? ` to clear ${w.cleared}`
      : w.ask
        ? `, as you asked (${asked(w.ask)})`
        : ''
    const too = back?.with.length ? `; the tap puts ${andList(back.with)} back too` : ''
    const way = back
      ? ` Putting it back is one tap away${back.live ? ' on screen' : ''}${too}.`
      : ''
    return `${opener(w.on, `I moved ${name} to ${at}${why}${notes}.`)}${way}`
  }
  if (w?.by === 'mew') {
    const rule = w.rule
      ? prefs.find((p) => PLACE_KINDS.has(p.kind) && norm(p.match) === norm(w.rule!))
      : undefined
    const ruleSaid = rule
      ? `your rule puts it there: ${ruleWords(rule)}`
      : w.rule
        ? `your rule for ${w.rule} put it there`
        : ''
    if (w.ask)
      return `${name} sits ${at} because you asked for it (${asked(w.ask)})${ruleSaid ? `, and ${ruleSaid}` : ''}${notes}.`
    if (ruleSaid) return `${name} sits ${at} because ${ruleSaid}${notes}.`
    return opener(w.on, `I placed ${name} ${at}${w.shape ? ', setting the day' : ''}${notes}.`)
  }
  /* no reason kept for this place: what laid it, or the rule it sits by */
  if (b.placedBy === 'pacing') return `I added ${name} ${at} to break up a long run of work.`
  if (b.placedBy === 'sustenance') return `I added ${name} ${at} so the day has its meal.`
  if (b.sample !== undefined) return `${name} sits ${at} as part of the sample week.`
  const found = placeRule(b, prefs)
  if (found?.holds) return `${name} sits ${at}, where your rule puts it: ${ruleWords(found.rule)}.`
  if (b.setBy === 'shape') return `I placed ${name} ${at} when I set the day.`
  const off = found ? `, off your rule for it (${ruleWords(found.rule)})` : ''
  if (b.why)
    return w
      ? `${opener(b.why.on, `${name} was placed ${at}${off}`)}; that step keeps no reason yet.`
      : `${name} moved to ${at}${off}; that step keeps no reason yet.`
  return `${name} sits ${at}${off}; it was placed before I kept reasons.`
}
