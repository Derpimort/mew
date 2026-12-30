/* SEC 5b (task 163): MEW's own words, as the model reads them. A change's result and
   the chat lines a later turn's thread carries are written for the owner, so they
   name outside text as written: the calendar event a clash note names, a meeting that
   just ended, a heads-up's brain lines. The model gets its own copy of those words,
   with each piece of outside text in them quoted as outsideText.ts quotes it (its
   source in brackets, one quoted line). Two doors use this: runTool for a result, and
   the save of a chat line for the thread. */

import { NAME_FORMS } from './blockNames'
import { modelTitle, wordsFrom } from './outsideText'
import { prefValueText, type RuleRead } from './planPrefs'
import { inert, lookAlike, quoted } from './quoted'
import type { Block, ConnectedCalendar, PrefPayload } from './types'

/** Outside text, by its words in lower case, each with the form the model reads. */
export type Outside = ReadonlyMap<string, string>

/* a block or an inbox capture (SEC 5c): a title and the marks of where it came from */
type Worded = Pick<Block, 'title' | 'external' | 'takenFrom' | 'titleFrom'>

/** The run of outside text that counts as reaching the model: 12 characters in a row
    of it, outside the quoted lines the renderer wrote. */
export const LEAK_RUN = 12

/* plain words: letters, digits, spaces and the marks a short title uses ("Lunch",
   "Gym", "Q3 review") */
const PLAIN = /^[\p{L}\p{N} '’.,&/-]*$/u

/* whether a name reads quoted by itself: three characters or more, and LEAK_RUN long or
   not plain words */
const standsOut = (name: string) =>
  name.length > 2 && (name.length >= LEAK_RUN || !PLAIN.test(name))

/* the names the owner's own blocks carry, in lower case (the owner wrote those words);
   each distinct title once: a year holds thousands of blocks and a few hundred names */
function ownNamesOf(blocks: readonly Worded[]): Set<string> {
  const titles = new Set(
    blocks.filter((b) => wordsFrom(b) == null).map((b) => b.title.toLowerCase())
  )
  return new Set([...titles].flatMap((title) => NAME_FORMS.map((form) => form(title))))
}

/** The outside text a week holds. A calendar's event, and the owner's copy MEW took of
    one (its words are still the calendar's), count under each name MEW gives a block
    (blockNames.ts). Some names stay out, read as written:
    - a name one of the owner's own blocks also carries (the owner wrote those words);
    - a name of plain words under LEAK_RUN characters ("Lunch", "Gym", "today"): no tag
      and no mark, shorter than the run the guard counts, and quoting it would turn
      the same words in MEW's own sentences into the event's;
    - a name under three characters.
    A brain line MEW holds reads as the brain's. A standing rule's match that keeps
    where its words came from (markOf, brainMarkOf) reads quoted the same way for as
    long as the rule stands, after the event or the line is gone. So (SEC 5c) does an
    inbox capture's title that keeps its mark, while the capture stands. */
export function outsideOf(
  blocks: readonly Block[],
  calendars: readonly ConnectedCalendar[],
  brainLines: readonly string[] = [],
  rules: readonly PrefPayload[] = [],
  captures: readonly Worded[] = []
): Map<string, string> {
  const names = (title: string) => NAME_FORMS.map((form) => form(title))
  const own = ownNamesOf(blocks)
  const seen = new Set<string>()
  const out = new Map<string, string>()
  const add = (text: string, read: string) => {
    const key = text.toLowerCase()
    if (standsOut(key) && !own.has(key)) out.set(key, read)
  }
  /* the rules first: an event still in the week names itself over a rule's copy */
  for (const p of rules) {
    if (p.takenFrom != null) {
      const marked = { title: p.match, takenFrom: p.takenFrom }
      for (const t of new Set(names(p.match))) add(t, modelTitle(marked, calendars, t))
    } else if (p.fromBrain) add(p.match, quoted('brain', p.match))
  }
  for (const b of [...blocks, ...captures]) {
    const from = wordsFrom(b)
    if (from == null || seen.has(`${from}\n${b.title}`)) continue
    seen.add(`${from}\n${b.title}`)
    for (const t of new Set(names(b.title))) add(t, modelTitle(b, calendars, t))
  }
  for (const line of brainLines) add(line, quoted('brain', line))
  return out
}

/* the week's names, with the three letters each starts with and the lengths they
   come in (every name has three or more letters), so a line is read once: at each
   place a name could start, only the lengths the week holds are tried */
const indexOf = new WeakMap<Outside, { heads: Set<string>; lengths: number[] }>()
function namesIn(low: string, outside: Outside): string[] {
  let index = indexOf.get(outside)
  if (!index) {
    const keys = [...outside.keys()]
    index = {
      heads: new Set(keys.map((name) => name.slice(0, 3))),
      lengths: [...new Set(keys.map((name) => name.length))].sort((a, b) => a - b),
    }
    indexOf.set(outside, index)
  }
  const found = new Set<string>()
  for (let i = 0; i + 3 <= low.length; i++) {
    if (!index.heads.has(low.slice(i, i + 3))) continue
    for (const length of index.lengths) {
      if (i + length > low.length) break
      const name = low.slice(i, i + length)
      if (outside.has(name)) found.add(name)
    }
  }
  return [...found]
}

/* the week's own quoted lines (the forms the model reads), once per map */
const oursIn = new WeakMap<Outside, Set<string>>()
function oursOf(outside: Outside): Set<string> {
  let ours = oursIn.get(outside)
  if (!ours) oursIn.set(outside, (ours = new Set(outside.values())))
  return ours
}

const literal = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
/* a quoted line: a source in brackets, which may hold a quoted name, then one JSON
   string, with nothing that quoted() writes as an escape or a look-alike left raw */
const QUOTED_LINE = String.raw`\[[^\]"\n<>]*(?:"(?:[^"\\\n<>\u0085\u2028\u2029]|\\.)*"[^\]"\n<>]*)*\] "(?:[^"\\\n<>\u0085\u2028\u2029]|\\.)*"`
const WORD = /[\p{L}\p{N}_]/u

/** `text`, written for the owner, as the model reads it: each outside text in it
    quoted. A name is found whatever its case, since some lines lower a title, and only
    where it stands as words of its own, never inside a longer word; a longer name wins
    over a shorter one inside it, and a name wins over a quoted line that starts where
    it starts. A line quoted already stays as it is when it is one of the week's own (a
    read that quoted its titles itself); anything else that only looks quoted is read
    as text, so a title cannot pass itself off as quoted. */
export function modelCopy(text: string, outside: Outside): string {
  const low = text.toLowerCase()
  const names = namesIn(low, outside).sort((a, b) => b.length - a.length)
  if (!names.length) return text
  const byName = names.map((n) => `(${literal(n)})`).join('|')
  const ours = oursOf(outside)
  const word = (c: string | undefined) => c != null && WORD.test(c)
  const namesOnly = new RegExp(byName, 'giu')
  const swap = (find: RegExp, part: string): string =>
    part.replace(find, (hit: string, ...groups: unknown[]) => {
      const i = groups.findIndex((g) => g !== undefined)
      /* a quoted line: the week's own stays, anything else is read as text */
      if (i === names.length) return ours.has(hit) ? hit : swap(namesOnly, hit)
      const at = groups[groups.length - 2] as number
      const inWord =
        (word(hit[0]) && word(part[at - 1])) ||
        (word(hit[hit.length - 1]) && word(part[at + hit.length]))
      return inWord ? hit : outside.get(names[i])!
    })
  return swap(new RegExp(`${byName}|(${QUOTED_LINE})`, 'giu'), text)
}

const runsOf = new WeakMap<Outside, Set<string>>()
/** Whether `copy` still holds LEAK_RUN characters in a row of any outside text, in any
    case, outside the week's own quoted lines. */
export function leaks(copy: string, outside: Outside): boolean {
  let runs = runsOf.get(outside)
  if (!runs) {
    runs = new Set()
    for (const text of outside.keys())
      for (let i = 0; i + LEAK_RUN <= text.length; i++) runs.add(text.slice(i, i + LEAK_RUN))
    runsOf.set(outside, runs)
  }
  if (!runs.size) return false
  const ours = oursOf(outside)
  const rest = copy
    .replace(new RegExp(QUOTED_LINE, 'gu'), (line) => (ours.has(line) ? '\n' : line))
    .toLowerCase()
  for (let i = 0; i + LEAK_RUN <= rest.length; i++)
    if (runs.has(rest.slice(i, i + LEAK_RUN))) return true
  return false
}

/* a text's words as a mark compares them: in lower case, and with angle brackets as
   the look-alikes the model read them as */
const compared = (text: string) => lookAlike(text.toLowerCase())

/* whether a text repeats outside text, both as `compared` writes them: LEAK_RUN
   characters in a row of it, or, for a name shorter than that which reads quoted all
   the same (not plain words), the whole name */
function repeatsIn(old: string, low: string): boolean {
  if (old.length < LEAK_RUN) return standsOut(old) && low.includes(old)
  for (let i = 0; i + LEAK_RUN <= old.length; i++)
    if (low.includes(old.slice(i, i + LEAK_RUN))) return true
  return false
}
const repeats = (source: string, text: string) => repeatsIn(compared(source), compared(text))

/** A block's new title and its marks. It keeps the mark of where its old words came
    from while it repeats them (repeats: LEAK_RUN characters in a row, or a short name
    that is not plain words, whole; the invite's words written back are still the
    invite's). Otherwise (SEC 5d) words that repeat an invite in `blocks` take that
    invite's mark, as a new block's title does (markOf), and words of its own hold
    none. `blocks` is the week the words are read against, always given: a missing
    week would read every title as the owner's own. */
export function titled(
  b: Block,
  title: string,
  blocks: readonly Block[]
): Pick<Block, 'title' | 'takenFrom' | 'titleFrom'> {
  if ((b.takenFrom ?? b.titleFrom) != null && repeats(b.title, title))
    return { title, takenFrom: b.takenFrom, titleFrom: b.titleFrom }
  return { title, takenFrom: undefined, titleFrom: markOf(title, blocks) }
}

/* the week's marked words as markOf reads them: each calendar and title once, in the
   week's order, kept per week (a series' days are placed against one week). A short
   title one of the owner's own blocks also carries is left out. Kept per array, read
   again only when its length changes: no array of blocks or captures is written in
   place (each change to the week or the inbox is a new array, and a pass that copies
   one, as marksAtStart does, writes only its own copy before it is shown) */
const markedIn = new WeakMap<readonly Worded[], { n: number; words: [string, string][] }>()
function markedOf(blocks: readonly Worded[]): [string, string][] {
  const kept = markedIn.get(blocks)
  if (kept && kept.n === blocks.length) return kept.words
  let own: Set<string> | undefined
  const seen = new Set<string>()
  const words: [string, string][] = []
  for (const b of blocks) {
    const from = wordsFrom(b)
    if (from == null || seen.has(`${from}\n${b.title}`)) continue
    seen.add(`${from}\n${b.title}`)
    if (b.title.length < LEAK_RUN && (own ??= ownNamesOf(blocks)).has(b.title.toLowerCase()))
      continue
    words.push([from, compared(b.title)])
  }
  markedIn.set(blocks, { n: blocks.length, words })
  return words
}

/** The calendar whose event a text repeats (LEAK_RUN characters in a row of its title,
    or a short title that is not plain words, whole), if any. A standing rule keeps it
    as its mark, so its match reads quoted after the event goes; so does (SEC 5d) a
    block placed or retitled under those words, whoever chose them. A short title one
    of the owner's own blocks also carries reads as written in the week, and marks
    nothing. `blocks` may be inbox captures too (SEC 5c): their marked titles count
    as an event's. */
export function markOf(text: string, blocks: readonly Worded[]): string | undefined {
  const low = compared(text)
  return markedOf(blocks).find(([, old]) => repeatsIn(old, low))?.[0]
}

/** SEC 5d (task 222): the week at a start, each block an earlier build placed under an
    invite's words (a block with no mark) marked as a place marks one now: with the
    first of the week's marked words it repeats (repeatsIn), against the invites and
    marked words the week holds then. It is read against those alone, so the block's
    own copy of a short title is no owner's name. It runs to a fixed point in one start:
    a block that repeats a block this pass marked takes that mark too, as a place does
    once the first is marked, so the next start finds nothing to mark. A block whose
    invite is gone stays as it is, and a week with nothing to mark comes back the same.
    It runs at every start before the week shows, so its work is linear in the week's
    characters: the marked words go into one index, built once, and each block's title
    is read once. `tally` counts both. */
export function marksAtStart(blocks: Block[], tally?: { index: number; reads: number }): Block[] {
  const read = (b: Block) => {
    if (tally) tally.reads++
    return compared(b.title)
  }
  /* the marked words: each key (a LEAK_RUN run of a marked title, or a short marked
     title that stands out, whole) with the first source that holds it, by its place in
     `froms` (the week's order, then the order this pass marks in) */
  const index = new Map<string, number>()
  const lengths = new Set<number>()
  const froms: string[] = []
  /* a source's keys; those no earlier source holds come back, to follow a chain */
  const add = (t: string, from: string) => {
    const n = froms.push(from) - 1
    const fresh: string[] = []
    const put = (key: string) => {
      if (index.has(key)) return
      index.set(key, n)
      lengths.add(key.length)
      fresh.push(key)
    }
    if (t.length >= LEAK_RUN)
      for (let j = 0; j + LEAK_RUN <= t.length; j++) put(t.slice(j, j + LEAK_RUN))
    else if (standsOut(t)) put(t)
    return fresh
  }
  blocks.forEach((b) => {
    const from = wordsFrom(b)
    if (from != null) add(read(b), from)
  })
  if (tally) tally.index++
  /* each block with no mark, read once: the first marked words it repeats; or, when it
     repeats none, it waits, its runs kept (`holders`) for a block this pass marks */
  const low: string[] = []
  const holders = new Map<string, number[]>()
  const waiting = new Set<number>()
  let found: [number, number][] = []
  blocks.forEach((b, i) => {
    if (wordsFrom(b) != null) return
    const t = (low[i] = read(b))
    let n: number | undefined
    for (const k of lengths)
      for (let j = 0; j + k <= t.length; j++) {
        const m = index.get(t.slice(j, j + k))
        if (m != null && (n == null || m < n)) n = m
      }
    if (n != null) return void found.push([i, n])
    waiting.add(i)
    for (let j = 0; j + LEAK_RUN <= t.length; j++) {
      const run = t.slice(j, j + LEAK_RUN)
      const at = holders.get(run)
      if (at) at.push(i)
      else holders.set(run, [i])
    }
  })
  /* to a fixed point: the blocks marked now, in the week's order, become sources, and a
     waiting block that holds a run one of them added repeats it (the first such source
     decides, as markOf's order does). A short title added reaches no waiting block: it
     holds the marked words it was marked by, and so would any block holding it. Each
     round marks a block at least, so the week's length bounds the rounds. */
  let out: Block[] | undefined
  while (found.length) {
    const fresh: [string, number][] = []
    for (const [i, n] of found.sort((x, y) => x[0] - y[0])) {
      ;(out ??= [...blocks])[i] = { ...blocks[i], titleFrom: froms[n] }
      const source = froms.length
      for (const key of add(low[i], froms[n])) fresh.push([key, source])
    }
    found = []
    for (const [key, n] of fresh)
      for (const i of holders.get(key) ?? []) if (waiting.delete(i)) found.push([i, n])
  }
  return out ?? blocks
}

/** Whether a text repeats a line the brain gave the model (as markOf reads a title). A
    standing rule keeps that as its mark, so its match reads quoted as the brain's
    after the brain stops recalling the line. */
export const brainMarkOf = (text: string, lines: readonly string[]): boolean =>
  lines.some((line) => repeats(line, text))

/** The rulebook as the model reads it (its rules, priorities and budgets): a marked
    match as its source's quoted text (its calendar's, or the brain's), the rest through
    modelCopy, and every name and value inert: no angle bracket or line break of a
    rule's words, marked or not, opens or closes a tag or starts a line. */
export const ruleRead = (calendars: readonly ConnectedCalendar[], outside: Outside): RuleRead => ({
  name: (p) =>
    inert(
      p.takenFrom != null
        ? modelTitle({ title: p.match, takenFrom: p.takenFrom }, calendars)
        : p.fromBrain
          ? quoted('brain', p.match)
          : modelCopy(p.match, outside)
    ),
  value: (p) => inert(modelCopy(prefValueText(p), outside)),
})

/** What a line is about, when it is about an outside thing: the forms the model reads
    for the event it names, whether every line after its first is brain text (a
    heads-up's recall), and the label it goes by alone. */
export interface About {
  reads: readonly string[]
  tail?: boolean
  label: string
}

/** The calendar event a line is about: each of its names as the model reads them, and
    its label alone, `[calendar "Work"] event`. */
export function aboutEvent(b: Block, calendars: readonly ConnectedCalendar[]): About {
  const reads = NAME_FORMS.map((form) => modelTitle(b, calendars, form(b.title)))
  return { reads, label: `${reads[0].slice(0, reads[0].indexOf('] "') + 1)} event` }
}

/** A heads-up: every line after its first is a line the brain recalled, about an
    event or not. */
export const carrying = (about?: About): About => ({
  reads: about?.reads ?? [],
  tail: true,
  label: about ? `${about.label}, [brain] lines` : '[brain] lines',
})

/* whether a line's copy quotes what it is about: one of the event's names, where the
   week quotes any (a name the owner's own block carries, or a short plain one, reads
   as written), and, for a heads-up, each line after the first as one of the week's
   own quoted lines */
function quotes(copy: string, about: About, outside: Outside): boolean {
  const ours = oursOf(outside)
  const names = about.reads.filter((read) => ours.has(read))
  if (names.length && !names.some((read) => copy.includes(read))) return false
  return (
    !about.tail ||
    copy
      .split('\n')
      .slice(1)
      .every((line) => ours.has(line))
  )
}

/** A chat line as a later turn's thread reads it: its copy (modelCopy). It FAILS
    CLOSED: when the copy still holds a run of outside text (leaks), or the line is
    about an outside thing and the copy does not quote it, the line goes as its label
    alone, never as written. */
export function threadCopy(text: string, outside: Outside, about?: About): string {
  const copy = modelCopy(text, outside)
  if (leaks(copy, outside)) return about?.label ?? '[a line that named outside text]'
  if (about && !quotes(copy, about, outside)) return about.label
  return copy
}
