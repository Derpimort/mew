/* The blocks the life pass names, shared by its eager fallback and its lines'
   chunk. Up to three titles (one several blocks hold says how many), then how
   many blocks more. */

import { andList } from './placement'
import type { Block } from './types'

export function movedTitles(blocks: Block[]): string {
  const by = new Map<string, number>()
  for (const b of blocks) {
    const t = b.title.split('—')[0].trim()
    by.set(t, (by.get(t) ?? 0) + 1)
  }
  const named = [...by].map(([t, k]) => (k > 1 ? `${t} (${k} blocks)` : t))
  if (named.length <= 3) return andList(named)
  const rest = [...by.values()].slice(3).reduce((n, k) => n + k, 0)
  return `${named.slice(0, 3).join(', ')} and ${rest} more block${rest === 1 ? '' : 's'}`
}
