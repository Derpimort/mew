/* The sources under a reply: one chip, "sources · N", closed by default, that
   opens in place into a list of links, each with its site and a short preview.
   SEC 2: a restored backup's chat is written as it was, so a source can carry
   any scheme; the list links a web address and shows anything else as plain
   text. Headless render, as in the chips suite: the chip renders from LogLine,
   the open list from SourcesList (the keys are the browser proof's). */

import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { LogLine, SourcesList } from '../SessionLog'
import { sourceRows } from '../sourceList'
import type { ChatMessage } from '../../../domain/types'

type Sources = NonNullable<ChatMessage['sources']>

const reply = (sources: Sources): ChatMessage => ({
  id: 'r1',
  role: 'mew',
  body: 'Two studies say a short walk helps.',
  ts: new Date(2026, 5, 19, 9, 5).getTime(),
  sources,
})

const list = (sources: Sources) =>
  renderToStaticMarkup(<SourcesList id="sources-r1" rows={sourceRows(sources)} />)

const FIVE: Sources = [
  {
    url: 'https://www.example.org/walks',
    title: 'Walking study',
    preview: 'A ten-minute walk lifted mood.',
  },
  { url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6534416/' },
  { url: 'https://doi.org/10.1016/j.obhdp.2009.04.002', title: 'Leroy, 2009' },
  { url: 'http://example.net/paper', title: 'A paper' },
  { url: 'https://example.com/notes', title: 'Notes' },
]

describe('the sources chip under a reply', () => {
  it('is one chip with its count, closed by default: no list, no links, no # row', () => {
    const html = renderToStaticMarkup(<LogLine msg={reply(FIVE)} />)
    expect(html).toContain('class="src-chip"')
    expect(html).toContain('sources · 5')
    expect(html).toContain('aria-expanded="false"')
    expect(html).toContain('aria-label="sources, 5 links"')
    expect(html).not.toContain('src-list')
    expect(html).not.toContain('<a')
    expect(html).not.toContain('# sources')
  })

  it('its name counts the links alone: a source that is plain text is not one', () => {
    const html = renderToStaticMarkup(
      <LogLine
        msg={reply([...FIVE.slice(0, 4), { url: 'file:///notes/walking.txt', title: 'A note' }])}
      />
    )
    expect(html).toContain('sources · 5')
    expect(html).toContain('aria-label="sources, 5, 4 of them links"')
  })

  it('a reply with no sources shows no chip', () => {
    const html = renderToStaticMarkup(<LogLine msg={reply([])} />)
    expect(html).not.toContain('src-chip')
  })
})

describe('the open list: a title, a site and a preview per page', () => {
  it('each web page: its title as the link, its site, and its preview when the search gave one', () => {
    const html = list(FIVE)
    expect(html).toContain('<ul id="sources-r1" class="src-list">')
    expect(html).toContain(
      '<a class="md-link src-title" href="https://www.example.org/walks" target="_blank" rel="noopener noreferrer">Walking study</a><span class="src-site">example.org</span><span class="src-preview">A ten-minute walk lifted mood.</span>'
    )
    /* a page with no title reads its path, with its site beside it */
    expect(html).toContain(
      '>Articles › PMC6534416</a><span class="src-site">pmc.ncbi.nlm.nih.gov</span>'
    )
    expect(html.match(/<li /g)).toHaveLength(5)
    expect(html.match(/class="src-preview"/g)).toHaveLength(1)
  })

  it('the common case, titles and addresses only: each row reads whole, its path beside its site', () => {
    const html = list([
      {
        url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6534416/',
        title: 'Ultradian rhythms in task performance, self-evaluation, and EEG activity',
      },
      { url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC2796445/' },
      { url: 'https://www.example.org/blog/deep-work-blocks.html', title: 'How long to focus' },
    ])
    expect(html).toContain(
      '>Ultradian rhythms in task performance, self-evaluation, and EEG activity</a><span class="src-site">pmc.ncbi.nlm.nih.gov › articles › PMC6534416</span>'
    )
    expect(html).toContain(
      '>Articles › PMC2796445</a><span class="src-site">pmc.ncbi.nlm.nih.gov</span>'
    )
    expect(html).toContain(
      '>How long to focus</a><span class="src-site">example.org › blog › deep work blocks</span>'
    )
    expect(html).not.toContain('src-preview')
  })

  it('an old message with sources and no previews shows titles and sites', () => {
    const html = list([
      { url: 'https://doi.org/10.1016/j.obhdp.2009.04.002', title: 'Leroy, 2009' },
      { url: 'http://example.net/paper' },
    ])
    expect(html).toContain(
      '>Leroy, 2009</a><span class="src-site">doi.org › 10.1016 › j.obhdp.2009.04.002</span>'
    )
    expect(html).toContain('href="http://example.net/paper"')
    expect(html).toContain('>Paper</a><span class="src-site">example.net</span>')
    expect(html).not.toContain('src-preview')
  })
})

describe('SEC 2 — a source links only to the web', () => {
  it('a file: source shows its title with no link', () => {
    const html = list([{ url: 'file:///notes/walking.txt', title: 'Walking study' }])
    expect(html).toContain('<span class="src-title">Walking study</span>')
    expect(html).not.toContain('<a')
    expect(html).not.toContain('file:')
  })

  it('a custom scheme, a mail address or a script shows as text too, by title or by its address', () => {
    const html = list([
      { url: 'mew-desktop://open?x=1', title: 'Opener' },
      { url: 'mailto:someone@example.org', title: 'Write to the author' },
      { url: 'javascript:alert(1)' },
    ])
    expect(html).not.toContain('<a')
    expect(html).not.toContain('src-site')
    expect(html).toContain('>Opener<')
    expect(html).toContain('>Write to the author<')
    expect(html).toContain('<span class="src-title">javascript:alert(1)</span>')
  })

  it("a page's preview is text, never markup", () => {
    const html = list([
      { url: 'https://example.org/x', title: 'X', preview: '<img src=x onerror=alert(1)>' },
    ])
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })
})
