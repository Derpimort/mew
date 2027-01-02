import type { Tag } from '../../domain/types'

/* One tint per tag for the Focus surfaces that wear one (the day rows, the
   all-day chips): work wears ice, every other tag teal. The ring takes the
   theme's -bd token, the one the dial's own rings use. */
export const tagTint = (tag: Tag) =>
  tag === 'work'
    ? { accent: 'var(--ice)', soft: 'var(--ice-soft)', ring: 'var(--ice-bd)' }
    : { accent: 'var(--teal)', soft: 'var(--teal-soft)', ring: 'var(--teal-bd)' }
