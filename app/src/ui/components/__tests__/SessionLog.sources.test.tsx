/* SEC 2 — the sources row under a reply. A restored backup's chat is written
   as it was, so a source can carry any scheme. The row links a web address
   and shows anything else as its title in plain text. Headless render, as in
   the chips suite. */

import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { LogLine } from '../SessionLog'
import type { ChatMessage } from '../../../domain/types'

const reply = (sources: NonNullable<ChatMessage['sources']>): ChatMessage => ({
  id: 'r1',
  role: 'mew',
  body: 'Two studies say a short walk helps.',
  ts: new Date(2026, 5, 19, 9, 5).getTime(),
  sources,
})

describe('SEC 2 — a source links only to the web', () => {
  it('a file: source shows its title with no link', () => {
    const html = renderToStaticMarkup(
      <LogLine msg={reply([{ url: 'file:///home/someone/notes.txt', title: 'Walking study' }])} />
    )
    expect(html).toContain('Walking study')
    expect(html).not.toContain('<a')
    expect(html).not.toContain('file:')
  })

  it('a custom scheme or a script shows as text too, by title or by its address', () => {
    const html = renderToStaticMarkup(
      <LogLine
        msg={reply([
          { url: 'mew-desktop://open?x=1', title: 'Opener' },
          { url: 'javascript:alert(1)' },
        ])}
      />
    )
    expect(html).not.toContain('<a')
    expect(html).toContain('Opener')
    expect(html).toContain('javascript:alert(1)')
  })

  it('an http source still links', () => {
    const html = renderToStaticMarkup(
      <LogLine
        msg={reply([
          { url: 'https://www.example.org/walks', title: 'Walking study' },
          { url: 'http://example.net/paper' },
        ])}
      />
    )
    expect(html).toContain(
      '<a class="md-link" href="https://www.example.org/walks" target="_blank" rel="noopener noreferrer">Walking study</a>'
    )
    expect(html).toContain('href="http://example.net/paper"')
    expect(html).toContain('>example.net</a>')
  })
})
