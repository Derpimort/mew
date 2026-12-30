/* PERF 10 (task 123): the brain outbox reads one event's marks, grouped by id
   once per read of them, where each check read every mark (rows x marks for
   a restore, a fold, a put-back or a new device id). The answers are the
   ones the checks as they were give, for every id of a seeded set: ids with
   no mark, with marks at several revisions, and with two devices' marks at
   the top revision (one removed, one restored). */

import { describe, expect, it } from 'vitest'
import type { EventMark } from '../../adapters/brain/records'
import { marksById, nextRevision, removedAtTop } from '../brainOutbox'

/* as they were (33e72d7), word for word */
const nextRevisionAsItWas = (marks: EventMark[], id: string) =>
  Math.max(0, ...marks.filter((mark) => mark.id === id).map((mark) => mark.revision)) + 1
const removedAtTopAsItWas = (marks: EventMark[], id: string) => {
  const revision = nextRevisionAsItWas(marks, id) - 1
  const top = marks.filter((mark) => mark.id === id && mark.revision === revision)
  return revision > 0 && top.length > 0 && top.every((mark) => mark.state === 'removed')
}

function seeded(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function markSet() {
  const rand = seeded(123)
  const marks: EventMark[] = []
  const ids: string[] = []
  for (let i = 0; i < 3000; i++) {
    const id = `e-${i}`
    ids.push(id)
    const count = Math.floor(rand() * 5) // 0 to 4 marks
    for (let k = 0; k < count; k++)
      marks.push({
        id,
        day: '2026-06-10',
        by: rand() < 0.5 ? 'device-a' : 'device-b',
        revision: 1 + Math.floor(rand() * 3),
        state: rand() < 0.6 ? 'removed' : 'restored',
      })
  }
  /* shuffled, as the ledger's order is its own */
  for (let i = marks.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[marks[i], marks[j]] = [marks[j], marks[i]]
  }
  return { marks, ids: [...ids, 'never-marked'] }
}

describe('PERF 10: the outbox reads one event’s marks', () => {
  it('the next revision and "removed at the top" are what they were, for every id', () => {
    const { marks, ids } = markSet()
    const byId = marksById(marks)
    let removed = 0
    let tied = 0
    for (const id of ids) {
      expect(nextRevision(byId, id), id).toBe(nextRevisionAsItWas(marks, id))
      expect(removedAtTop(byId, id), id).toBe(removedAtTopAsItWas(marks, id))
      if (removedAtTopAsItWas(marks, id)) removed++
      const top = nextRevisionAsItWas(marks, id) - 1
      const atTop = marks.filter((m) => m.id === id && m.revision === top)
      if (new Set(atTop.map((m) => m.state)).size > 1) tied++
    }
    /* the set reaches every branch: removed at the top, and a tie of a
       removed and a restored mark at the top (not removed) */
    expect(removed).toBeGreaterThan(100)
    expect(tied).toBeGreaterThan(100)
  })

  it('grouping keeps each id’s marks whole and in the ledger’s order', () => {
    const { marks } = markSet()
    const byId = marksById(marks)
    expect([...byId.values()].flat()).toHaveLength(marks.length)
    for (const [id, own] of byId) expect(own).toEqual(marks.filter((m) => m.id === id))
  })
})
