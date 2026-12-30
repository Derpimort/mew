/* VIEW 4: a day row is a listitem holding one button, which carries the tab
   stop, the keys and the card it opens (a listitem itself cannot announce a
   popup or be pressed). Its keys follow the dial's grammar. */

import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Block } from '../../../domain/types'
import { DayRow } from '../DayRow'
import { dayRowsFor, rowKeyAction } from '../dayRows'

const DAY = '2026-09-16'
const block = (over: Partial<Block>): Block => ({
  id: 'b1',
  title: 'Feature work',
  tag: 'work',
  dayKey: DAY,
  startMin: 9 * 60,
  endMin: 10 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})

describe('a day row', () => {
  it('Enter on a background row promotes it and opens nothing; Space opens', () => {
    expect(rowKeyAction('Enter', true)).toBe('promote')
    expect(rowKeyAction(' ', true)).toBe('open')
    expect(rowKeyAction('Enter', false)).toBe('open')
    expect(rowKeyAction(' ', false)).toBe('open')
    expect(rowKeyAction('ArrowDown', false)).toBeNull()
    expect(rowKeyAction('a', true)).toBeNull()
  })

  it('is a listitem holding one pressable button that names the card it opens', () => {
    const [row] = dayRowsFor([block({ attention: 'background' })], DAY, 8 * 60, true)
    const html = renderToStaticMarkup(
      <DayRow
        row={row}
        index={0}
        tabIndex={0}
        onFocus={() => {}}
        onOpen={() => {}}
        onPromote={() => {}}
        rowRef={() => {}}
      />
    )
    expect(html).toMatch(
      /^<div class="focus-row [^"]*"[^>]*role="listitem"[^>]*data-block-id="b1">/
    )
    expect(html).not.toMatch(/role="listitem"[^>]*(tabindex|aria-haspopup)/)
    expect(html.match(/<button/g)).toHaveLength(1)
    expect(html).toMatch(
      /<button type="button" class="focus-row-hit" tabindex="0"[^>]*aria-haspopup="dialog"/
    )
    expect(html).toContain('Enter brings it to focus')
  })
})
