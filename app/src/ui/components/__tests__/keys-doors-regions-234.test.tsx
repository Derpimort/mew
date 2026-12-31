/* Task 234 (the keys law at the other doors), the two lines a held key
   comes back with in place: the inbox page's line under its capture box, and
   the line under a rule's edit in the memory console. Each is a live region
   (role="status") that stays mounted, empty until it speaks, so a screen
   reader is listening before the line arrives; a region that mounts with its
   words already in it is often read by none. Headless, as inbox.test.tsx and
   memoryConsole.test.tsx: static markup. */

import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MEMORY_CONSOLE_TITLE, type MemoryConsoleData } from '../../../domain/console'
import { InboxView } from '../InboxView'
import { MemoryConsole } from '../MemoryConsole'

const noop = () => {}
const LINE = 'That looks like a key, so I kept it out of your inbox and your backups.'

const inbox = (note?: string) =>
  renderToStaticMarkup(
    <InboxView
      rows={[]}
      draft=""
      note={note}
      todayKey="2026-12-30"
      onDraftChange={noop}
      onCapture={noop}
      onPlace={noop}
      onDismiss={noop}
      onRemove={noop}
      onBack={noop}
    />
  )

const DATA: MemoryConsoleData = {
  title: MEMORY_CONSOLE_TITLE,
  taskRules: [],
  rhythm: [],
  standingRules: [
    {
      match: 'standup',
      value: 'starts 09:00',
      stated: 'standup at 9',
      pref: {
        kind: 'time-default',
        match: 'standup',
        value: 'starts 09:00',
        stated: 'standup at 9',
      },
    },
  ],
  pending: [],
  dismissed: [],
  empty: false,
}

describe('task 234: the held line’s regions stay mounted, empty until they speak', () => {
  it('the inbox page: an empty status region under the box, and the line in that same region', () => {
    expect(inbox()).toContain('<p class="inbox-sub" role="status"></p>')
    expect(inbox(LINE)).toContain(`<p class="inbox-sub" role="status">${LINE}</p>`)
  })

  it('the memory console: each rule carries an empty status region before any edit', () => {
    const html = renderToStaticMarkup(
      <MemoryConsole
        data={DATA}
        onConfirm={noop}
        onForget={noop}
        onReEnable={noop}
        onSavePref={noop}
        onForgetPref={noop}
      />
    )
    const at = html.indexOf('data-match="standup"')
    expect(at, 'the rule row').toBeGreaterThan(-1)
    /* the row runs to the next row's data-claim (data-claim comes first) */
    const next = html.indexOf('data-claim=', at)
    const row = html.slice(at, next < 0 ? undefined : next)
    expect(row).toContain('<div role="status"></div>')
  })
})
