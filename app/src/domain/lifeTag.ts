/* Task 103: what the owner keeps apart from work is not counted as work.
   A block's tag is its root tag (inferTag, from the title alone) unless
   something of the owner's says otherwise: the rule's own tag (a priority's
   area) or the owner's hand (tagBy 'owner'). Teaching a rule never changes a
   tag by itself (round-299 R1, replacing ruling 4340 A): a name the root
   reads as work ("team review", "deck prep") stays work, and a name whose
   tag is the root's speaks only where the title's own root agrees, so a
   "run" rule leaves "Run payroll" as the root reads it. One source decides
   (workThing's, in parse.ts). A float's own name is apart from work: it takes
   its use's tag, else private. Every count that says "work" reads tag 'work'
   only, so with the tags right the counts are right: new blocks take the tag
   here (placeTag), stored ones a rule names are corrected by one pass
   (relabelLife), and the history the readers count from is read through the
   same names (livedEvents). A tag the owner set by hand is theirs. Pure. */

import { inferTag, ownTag } from './parseWords'
import { prefMatchKey } from './prefs'
import type { Block, MemoryEvent, PrefPayload, Tag } from './types'

/** the planner kinds that name a part of the owner's life */
const NAMING = new Set<PrefPayload['kind']>(['priority', 'budget', 'anchor', 'flex', 'float'])

/** A name the rulebook keeps and the tag a block it names takes (null:
    work). `root`: that tag is the root's reading of the name, not the owner's
    word or a float's own, so it speaks only where the title's root agrees. */
export interface LifeName {
  key: string
  tag: Tag | null
  root: boolean
}

/** Every name the rulebook keeps, the most specific (longest) first. */
export function lifeNames(prefs: readonly PrefPayload[]): LifeName[] {
  const out = new Map<string, LifeName>()
  const add = (name: string, float = false) => {
    const key = prefMatchKey(name)
    if (!key || out.has(key)) return
    const own = ownTag(name, prefs)
    const tag = own ?? inferTag(name)
    const floatOwn = tag === 'work' && float && !own
    out.set(key, {
      key,
      tag: tag !== 'work' ? tag : floatOwn ? 'private' : null,
      root: !own && !floatOwn,
    })
  }
  for (const p of prefs) {
    if (!NAMING.has(p.kind)) continue
    add(p.match, p.spec?.t === 'float')
    /* a float's block takes the tag of the use it is given */
    if (p.spec?.t === 'float')
      for (const use of [...p.spec.uses, ...Object.values(p.spec.useByDay ?? {})]) if (use) add(use)
  }
  return [...out.values()].sort((a, b) => b.key.length - a.key.length)
}

/** The life tag the most specific name in `names` gives `title`; null when
    no name holds it or that name is work itself. */
export function lifeTagIn(title: string, names: readonly LifeName[]): Tag | null {
  return lifeNameIn(title, names)?.tag ?? null
}

/** The most specific name in `names` that holds `title`. A name whose tag
    is the root's holds it only where the title's own root reads the same
    (reviewer-gate on c836970: a "run" rule took "Run payroll" to health). */
function lifeNameIn(title: string, names: readonly LifeName[]): LifeName | undefined {
  const t = ` ${prefMatchKey(title)} `
  let root: Tag | undefined
  return names.find(
    (n) => t.includes(` ${n.key} `) && (!n.root || (n.tag ?? 'work') === (root ??= inferTag(title)))
  )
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
    event keep theirs. Only the tag changes. `names` are the rule names that
    moved them, in the order first met (the pass says them, round-299 R3). */
export function relabelLife(
  blocks: Block[],
  prefs: readonly PrefPayload[]
): { blocks: Block[]; changed: Block[]; names: string[] } {
  const names = lifeNames(prefs)
  if (!names.some((n) => n.tag)) return { blocks, changed: [], names: [] }
  const changed: Block[] = []
  const said = new Set<string>()
  const next = blocks.map((b) => {
    if (b.tag !== 'work' || b.tagBy === 'owner' || b.external) return b
    const name = lifeNameIn(b.title, names)
    if (!name?.tag) return b
    said.add(name.key)
    const out = { ...b, tag: name.tag }
    changed.push(out)
    return out
  })
  return changed.length
    ? { blocks: next, changed, names: [...said] }
    : { blocks, changed, names: [] }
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
