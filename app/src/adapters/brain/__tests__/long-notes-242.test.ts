/* Task 242, the slug rule for a rule's older page (the page a brain MEW has
   not moved into takes, as rc1 wrote it): pref/<kind>-<its words' slug>, as
   before, while that slug fits its 64 characters; a slug cut there takes `--`
   and 6 hex of the rule's key, the slug the rule's record takes. So two notes
   alike for their first 64 characters take two pages, a let-go page is its
   own note's page, and a long note's page upgrades in place at the move.
   Through the store: state/__tests__/brain-long-notes-242.test.ts. */

import { describe, expect, it } from 'vitest'
import { prefKey } from '../../../domain/prefMerge'
import { stateSlug } from '../recordRender'
import { forgottenPrefPage, prefPage } from '../senses'
import type { PrefPayload } from '../types'

/* two notes, alike for their first 64 characters as a slug reads them */
const A = 'I always review the week on friday afternoons with a cup of tea and my blue notebook'
const B = 'I always review the week on friday afternoons with a cup of tea and my green notebook'
/** the page rc1 named either one by: its words' slug, cut at 64 */
const OLD = 'pref/fact-i-always-review-the-week-on-friday-afternoons-with-a-cup-of-tea'
const note = (said: string): PrefPayload => ({
  kind: 'fact',
  match: said,
  value: said,
  stated: said,
})

describe("task 242: a long rule's older page", () => {
  it('two notes alike for their first 64 characters take two pages', () => {
    expect(prefPage(note(A)).slug).not.toBe(prefPage(note(B)).slug)
  })

  it("a long note's page is its cut slug and 6 hex of its key: the slug its record takes", () => {
    for (const said of [A, B]) {
      const slug = prefPage(note(said)).slug
      expect(slug, said).toMatch(new RegExp(`^${OLD}--[0-9a-f]{6}$`))
      expect(slug, said).toBe(stateSlug('preference', prefKey(note(said))))
    }
  })

  it("a let-go page is its own note's page, never the other's", () => {
    expect(forgottenPrefPage(note(A)).slug).toBe(prefPage(note(A)).slug)
    expect(forgottenPrefPage(note(B)).slug).toBe(prefPage(note(B)).slug)
    expect(forgottenPrefPage(note(A)).slug).not.toBe(prefPage(note(B)).slug)
  })

  it('GUARD: a rule whose slug fits its 64 characters keeps the slug rc1 wrote', () => {
    const fits = 'I always review the week on friday afternoons'
    expect(prefPage(note(fits)).slug).toBe(
      'pref/fact-i-always-review-the-week-on-friday-afternoons'
    )
    const sixtyFour = 'a'.repeat(64)
    expect(prefPage(note(sixtyFour)).slug).toBe(`pref/fact-${sixtyFour}`)
    expect(forgottenPrefPage(note(sixtyFour)).slug).toBe(`pref/fact-${sixtyFour}`)
    /* other spellings that slugify alike keep rc1's slug on the older page,
       as before (the record tells them apart: records.test.ts) */
    const gym: PrefPayload = { kind: 'time-default', match: 'gym!', value: '7:00', stated: '' }
    expect(prefPage(gym).slug).toBe('pref/time-default-gym')
  })
})
