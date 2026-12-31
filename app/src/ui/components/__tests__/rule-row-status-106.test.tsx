/* Task 106 with task 234: a rule in the memory console speaks in ONE live
   region. Two lines can come under a rule: the line a held key comes back
   with (task 234) and the count of the placed blocks outside a rule saved
   there (task 106). Each stood in a region of its own, so every row held two
   role="status" regions, one always empty, and a screen reader had two places
   to listen. One region speaks either line: a held save keeps no rule, so it
   has no count; while an edit holds a line, that line is what the region
   says. Headless, as keys-doors-regions-234.test.tsx: static markup. */

import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MEMORY_CONSOLE_TITLE, type MemoryConsoleData } from '../../../domain/console'
import { FitInPlace, MemoryConsole, type FitHereView } from '../MemoryConsole'

const noop = () => {}
const HELD =
  'That looks like a key, so I kept it out of your rules and your backups. Enter it again to save it as typed.'
const COUNT = '5 lunches this week sit outside that.'

const DATA: MemoryConsoleData = {
  title: MEMORY_CONSOLE_TITLE,
  taskRules: [],
  rhythm: [],
  standingRules: [
    {
      match: 'lunch',
      value: 'starts 12:00–13:00, 30 min',
      stated: 'lunch at 12',
      pref: {
        kind: 'time-default',
        match: 'lunch',
        value: 'starts 12:00–13:00, 30 min',
        stated: 'lunch at 12',
      },
    },
  ],
  pending: [],
  dismissed: [],
  empty: false,
}
const FIT: FitHereView = {
  match: 'lunch',
  body: COUNT,
  choices: [{ id: 'rule-fit', label: 'fit them to it', reply: 'fit them to it' }],
}

/** the lunch rule's row in the console, as the page draws it */
function row(fitHere: FitHereView | null) {
  const html = renderToStaticMarkup(
    <MemoryConsole
      data={DATA}
      onConfirm={noop}
      onForget={noop}
      onReEnable={noop}
      onSavePref={noop}
      onForgetPref={noop}
      fitHere={fitHere}
      onFitHere={noop}
    />
  )
  const at = html.indexOf('data-match="lunch"')
  expect(at, 'the rule row').toBeGreaterThan(-1)
  /* the row runs to the next row's data-claim (data-claim comes first) */
  const next = html.indexOf('data-claim=', at)
  return html.slice(at, next < 0 ? undefined : next)
}
const regions = (html: string) => html.split('role="status"').length - 1

describe('task 106 with task 234: a rule speaks in one live region', () => {
  it('before any save: one region under the rule, empty until it speaks', () => {
    const html = row(null)
    expect(regions(html), 'one status region in the row').toBe(1)
    expect(html).toContain('<div role="status"></div>')
  })

  it('with the count of the blocks outside it: one region, and the count and its tap are in it', () => {
    const html = row(FIT)
    expect(regions(html), 'one status region in the row').toBe(1)
    const region = html.slice(html.indexOf('role="status"'))
    expect(region, 'the count').toContain(COUNT)
    expect(region, 'its tap').toContain('fit them to it')
  })

  it('with the held line: the same one region says it, and only it', () => {
    const html = renderToStaticMarkup(<FitInPlace held={HELD} fit={null} />)
    expect(regions(html), 'one status region').toBe(1)
    expect(html).toContain(`>${HELD}</div>`)
    /* a count left from an earlier save stays out while an edit holds a line */
    const both = renderToStaticMarkup(<FitInPlace held={HELD} fit={FIT} onPick={noop} />)
    expect(regions(both), 'one status region').toBe(1)
    expect(both).toContain(`>${HELD}</div>`)
    expect(both, 'the held line alone').not.toContain(COUNT)
  })

  it('a no-spec note waits whenever the count and its taps have a fit to show', () => {
    const note = 'I read no flexible window in these words, so I keep them as a note.'
    const html = renderToStaticMarkup(<FitInPlace fit={FIT} onPick={noop} note={note} />)
    expect(regions(html), 'one status region').toBe(1)
    expect(html).toContain(COUNT)
    expect(html).toContain('fit them to it')
    expect(html).not.toContain(note)
  })

  it('GUARD: with no held line, the region holds the count as before', () => {
    const html = renderToStaticMarkup(<FitInPlace fit={FIT} onPick={noop} />)
    expect(regions(html)).toBe(1)
    expect(html).toContain(COUNT)
  })
})
