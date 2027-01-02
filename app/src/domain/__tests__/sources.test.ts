/* A source's preview: only words the search returned, folded and capped, so a
   page's text never grows the chat past a short line. */

import { describe, expect, it } from 'vitest'
import { PREVIEW_MAX, sourcePreview } from '../sources'

describe('a source preview is a short line', () => {
  it('folds whitespace to single spaces and keeps a short line whole', () => {
    expect(sourcePreview('  Finishing a task\n\tbefore you   switch. ')).toBe(
      'Finishing a task before you switch.'
    )
  })

  it(`cuts a long text to ${PREVIEW_MAX} characters, ending in an ellipsis`, () => {
    const long = 'word '.repeat(80)
    const cut = sourcePreview(long)!
    expect(cut).toHaveLength(PREVIEW_MAX)
    expect(cut.endsWith('…')).toBe(true)
    expect(cut).not.toMatch(/\s…$/)
    /* a stored preview passes through as it was */
    expect(sourcePreview(cut)).toBe(cut)
  })

  it('has none for no text, blank text or a value that is not text', () => {
    expect(sourcePreview(undefined)).toBeUndefined()
    expect(sourcePreview('   \n ')).toBeUndefined()
    expect(sourcePreview(42)).toBeUndefined()
    expect(sourcePreview({ text: 'x' })).toBeUndefined()
  })
})
