/* The life pass's receipt and the answers to its "put them back" chip. The
   store's retag, history and placement stay eager: they feed synchronous undo.
   The receipt also keeps an exact eager fallback for a rule made while this
   chunk is out; the chip itself waits and changes nothing when it cannot load. */

import { andList } from '../domain/placement'
import { movedTitles } from '../domain/lifeTitles'
import type { Block } from '../domain/types'

export function lifeMoved(changed: Block[], names: string[]) {
  return {
    body: `I count ${andList(names)} apart from work now: ${movedTitles(changed)}.`,
    choice: {
      label: 'put them back',
      reply: 'put them back',
      lasting: true,
      touches: changed.map((b) => ({ blockId: b.id, label: 'counts as work' })),
    },
  }
}

export function lifeKept(own: Block[]): string {
  const one = own.length === 1
  return `${movedTitles(own)} keep${one ? 's' : ''} the tag you gave ${one ? 'it' : 'them'}, so everything stays as it is.`
}

export const lifeAlreadyBack = 'Those blocks count as work already, so everything stays as it is.'

export function lifePutBack(moved: Block[]): string {
  const n = moved.length
  return `Put back: ${movedTitles(moved)} count${n === 1 ? 's' : ''} as work again, and keep${n === 1 ? 's' : ''} that tag as yours.`
}
