/* Task 256: the memory console's note under a rule kept with words only ("I
   read no … in these words, so I keep them as a note.") follows the planner's
   readers. Words the planner now reads (a budget's "3 sessions a week", a
   priority with no number, which takes the next rank) show no note; words it
   still reads nothing in keep it. Headless markup, as memoryConsole.test.tsx
   pins it. Rows red first; the guard holds on the head. */

import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryConsole } from '../MemoryConsole'
import { MEMORY_CONSOLE_TITLE, type MemoryConsoleData } from '../../../domain/console'
import type { PrefPayload } from '../../../domain/types'

const noop = () => {}
const NOTE = 'so I keep them as a note.'

const markup = (pref: PrefPayload, unranked = false) => {
  const data: MemoryConsoleData = {
    title: MEMORY_CONSOLE_TITLE,
    taskRules: [],
    rhythm: [],
    standingRules: [
      {
        match: pref.match,
        value: pref.value,
        stated: pref.stated,
        pref,
        ...(unranked ? { unranked: true } : {}),
      },
    ],
    pending: [],
    dismissed: [],
    empty: false,
  }
  return renderToStaticMarkup(
    <MemoryConsole
      data={data}
      onConfirm={noop}
      onForget={noop}
      onReEnable={noop}
      onSavePref={noop}
      onForgetPref={noop}
    />
  )
}
const words = (kind: PrefPayload['kind'], match: string, value: string): PrefPayload => ({
  kind,
  match,
  value,
  stated: `${match} ${value}`,
})

describe('MemoryConsole (task 256): the note follows the planner’s readers', () => {
  it.each([
    words('budget', 'fitness', '3 sessions a week'),
    words('budget', 'reading', 'at least 4h a week'),
    words('priority', 'fitness', 'matters most'),
  ])('the planner reads $kind "$value", so no note shows', (pref) => {
    expect(markup(pref)).not.toContain(NOTE)
  })

  it('(guard) words the planner reads nothing in keep the note', () => {
    expect(markup(words('budget', 'fitness', 'about three sessions a week'))).toContain(
      'I read no weekly budget in these words, so I keep them as a note.'
    )
  })

  it('an unranked priority says it stays as a note', () => {
    expect(markup(words('priority', 'gym', 'is not my top priority'), true)).toContain(
      'I read no priority rank in these words, so I keep them as a note.'
    )
  })

  it.each(['matters most', 'priority 2'])('a ranked priority "$value" shows no note', (value) => {
    expect(markup(words('priority', 'gym', value))).not.toContain(NOTE)
  })
})
