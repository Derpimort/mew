/* DS-1: how MEW tells an untouched seed. The first boot on an empty profile
   seeds a demo week; until the owner makes the profile theirs, it holds
   nothing worth a backup over one already on disk (a reinstall's real week). */

import type { Block, Capture, ChatMessage } from '../domain/types'

/** 64-bit non-cryptographic hash (cyrb53's mixing, both lanes kept), as 16
    hex chars. It tells a change apart; it guards nothing. Also the print of
    a cut-off way-back copy (store.ts letGoUnparsed, task 305). */
export function hash64(s: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0')
}

/** JSON with object keys sorted and undefined fields left out, so the print
    follows what a block says, not the order its fields were written in. */
function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null'
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  const o = v as Record<string, unknown>
  return `{${Object.keys(o)
    .sort()
    .filter((k) => o[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
    .join(',')}}`
}

/** The print of the week as the owner's: every block MEW did not place itself
    (`placedBy` marks the meals and breathers the day scaffold adds), in id
    order, every field of each. */
export function printWeek(blocks: readonly Block[]): string {
  let print = printed.get(blocks)
  if (print === undefined) {
    const own = blocks
      .filter((b) => !b.placedBy)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    print = hash64(canonical(own))
    printed.set(blocks, print)
  }
  return print
}
/* the store replaces its block list on every change, so a list's print is
   worked out once: the brain's gate (task 108) asks on every change */
const printed = new WeakMap<readonly Block[], string>()

/** An untouched seed: the week still prints as it was seeded, there is no
    capture, and the owner has said nothing in chat. MEW's own lines, the
    scaffold it places and the memory it records leave a seed untouched; any
    block the owner adds, moves, edits, completes or removes, any capture and
    any message the owner sends make the profile theirs. */
export function untouchedSeed(
  print: string | undefined,
  state: {
    blocks: readonly Block[]
    captures: readonly Capture[]
    chat: readonly ChatMessage[]
  }
): boolean {
  if (!print) return false
  if (state.captures.length > 0) return false
  if (state.chat.some((m) => m.role === 'user')) return false
  return printWeek(state.blocks) === print
}
