/* One tint per tag for every Focus surface that wears one (rows, all-day
   chips): the accent, the soft fill and the ring, from the theme's tokens. */

import { describe, expect, it } from 'vitest'
import { tagTint } from '../tagTint'

describe('tagTint', () => {
  it('work wears ice; every other tag wears teal, with the -bd token for the ring', () => {
    expect(tagTint('work')).toEqual({
      accent: 'var(--ice)',
      soft: 'var(--ice-soft)',
      ring: 'var(--ice-bd)',
    })
    for (const tag of ['private', 'health', 'rest'] as const)
      expect(tagTint(tag)).toEqual({
        accent: 'var(--teal)',
        soft: 'var(--teal-soft)',
        ring: 'var(--teal-bd)',
      })
  })
})
