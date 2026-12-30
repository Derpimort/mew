/* Task 103: what the owner keeps apart from work is not counted as work.
   A block whose title a rule of theirs names (a priority, a budget, an anchor,
   a flex piece or a float, or one of a float's uses) is apart from work,
   unless that name is work itself. It takes the rule's own tag (a priority's
   area), else the root's life tag (fitness health, lunch private, nap rest),
   else private. Every count that says "work" reads tag 'work' only, so with
   the tags right the counts are right: new blocks take the tag here
   (placeTag), stored ones are corrected by one pass (relabelLife), and the
   history the readers count from is read through the same names
   (livedEvents). A tag the owner set by hand is theirs. Pure. */

import { inferTag } from './parse'
import { prefMatchKey } from './prefs'
import type { Block, MemoryEvent, PrefPayload, Tag } from './types'

/** the planner kinds that name a part of the owner's life */
const NAMING = new Set<PrefPayload['kind']>(['priority', 'budget', 'anchor', 'flex', 'float'])

/** A name that is work itself: the word work (deep work, work stop; never
    paperwork or housework) or a plain work word (ruling 4340). */
const WORK_NAME =
  /\b(work|meetings?|sync|standups?|stand-ups?|1:1s?|one-on-ones?|emails?|inbox|clients?|code|coding)\b/i

/** A name the rulebook keeps and the tag a block it names takes (null: work). */
export interface LifeName {
  key: string
  tag: Tag | null
}

/** Every name the rulebook keeps, the most specific (longest) first. */
export function lifeNames(prefs: readonly PrefPayload[]): LifeName[] {
  const own = new Map<string, Tag>()
  for (const p of prefs)
    if (p.spec?.t === 'priority' && p.spec.tag) own.set(prefMatchKey(p.match), p.spec.tag)
  const out = new Map<string, LifeName>()
  const add = (name: string) => {
    const key = prefMatchKey(name)
    if (!key || out.has(key)) return
    const given = own.get(key)
    const root = inferTag(name)
    const tag = given
      ? given === 'work'
        ? null
        : given
      : WORK_NAME.test(name)
        ? null
        : root === 'work'
          ? 'private'
          : root
    out.set(key, { key, tag })
  }
  for (const p of prefs) {
    if (!NAMING.has(p.kind)) continue
    add(p.match)
    /* a float's block takes the tag of the use it is given */
    if (p.spec?.t === 'float')
      for (const use of [...p.spec.uses, ...Object.values(p.spec.useByDay ?? {})]) if (use) add(use)
  }
  return [...out.values()].sort((a, b) => b.key.length - a.key.length)
}

/** The life tag the most specific name in `names` gives `title`; null when
    no name holds it or that name is work itself. */
export function lifeTagIn(title: string, names: readonly LifeName[]): Tag | null {
  const t = ` ${prefMatchKey(title)} `
  return names.find((n) => t.includes(` ${n.key} `))?.tag ?? null
}

/** The tag a title takes when a rule names it apart from work; null otherwise. */
export function lifeTag(title: string, prefs: readonly PrefPayload[]): Tag | null {
  return lifeTagIn(title, lifeNames(prefs))
}

/** The tag a new block takes: the one it came with, unless that is work and a
    rule names its title apart from work. */
export function placeTag(title: string, tag: Tag, prefs: readonly PrefPayload[]): Tag {
  return tag === 'work' ? (lifeTag(title, prefs) ?? 'work') : tag
}

/** Stored blocks saved as work that a rule names apart from work take the
    rule's tag, once: a pass over what is already right changes nothing and
    hands back the same array. A tag the owner set by hand and a calendar's
    event keep theirs. Only the tag changes. */
export function relabelLife(
  blocks: Block[],
  prefs: readonly PrefPayload[]
): { blocks: Block[]; changed: Block[] } {
  const names = lifeNames(prefs)
  if (!names.some((n) => n.tag)) return { blocks, changed: [] }
  const changed: Block[] = []
  const next = blocks.map((b) => {
    if (b.tag !== 'work' || b.tagBy === 'owner' || b.external) return b
    const tag = lifeTagIn(b.title, names)
    if (!tag) return b
    const out = { ...b, tag }
    changed.push(out)
    return out
  })
  return changed.length ? { blocks: next, changed } : { blocks, changed }
}

/** The history the readers count from (the usual, the realistic best, the
    energy bands): the events stay as recorded, and a work event whose title a
    rule names apart from work counts with that rule's tag, not as deep work,
    unless its block is still in the week tagged work by the owner's hand (by
    day and title). Hands back the same array when nothing reads otherwise. */
export function livedEvents(
  events: MemoryEvent[],
  prefs: readonly PrefPayload[],
  blocks: readonly Block[]
): MemoryEvent[] {
  const names = lifeNames(prefs)
  if (!names.some((n) => n.tag)) return events
  const owned = new Set(
    blocks
      .filter((b) => b.tagBy === 'owner' && b.tag === 'work')
      .map((b) => `${b.dayKey}|${prefMatchKey(b.title)}`)
  )
  const byTitle = new Map<string, Tag | null>()
  let changed = false
  const out = events.map((e) => {
    if (e.tag !== 'work' || !e.title) return e
    let tag = byTitle.get(e.title)
    if (tag === undefined) byTitle.set(e.title, (tag = lifeTagIn(e.title, names)))
    if (!tag || owned.has(`${e.dayKey}|${prefMatchKey(e.title)}`)) return e
    changed = true
    return { ...e, tag, ...(e.deep ? { deep: false } : {}) }
  })
  return changed ? out : events
}
