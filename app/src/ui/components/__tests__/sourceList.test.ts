/* The sources list under a reply, row by row: every source shows a title and,
   for a web page, its site; a page with no title reads its path, never a bare
   host beside titled ones; only an http(s) address is a link (SEC 2); the
   preview shows when the search returned one. */

import { describe, expect, it } from 'vitest'
import {
  readableTitle,
  sourceRow,
  sourceRows,
  sourcesKey,
  sourcesLabel,
  sourcesName,
} from '../sourceList'
import { PREVIEW_MAX } from '../../../domain/sources'

describe('each source shows a title and its site', () => {
  it('a titled page: its title, its site without www., and its link', () => {
    expect(
      sourceRow({ url: 'https://www.example.org/walks', title: '  Walking\nstudy ' }, 0)
    ).toEqual({
      key: '0:https://www.example.org/walks',
      title: 'Walking study',
      site: 'example.org',
      path: 'walks',
      href: 'https://www.example.org/walks',
    })
  })

  it('the common case (a plan route sends a title and an address only): the site line carries the path', () => {
    const rows = sourceRows([
      {
        url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6534416/',
        title: 'Ultradian rhythms in task performance, self-evaluation, and EEG activity',
      },
      { url: 'https://www.example.org/blog/deep-work-blocks.html', title: 'How long to focus' },
      { url: 'https://example.com/', title: 'Example home' },
    ])
    expect(rows.map(({ title, site, path }) => [title, site, path])).toEqual([
      [
        'Ultradian rhythms in task performance, self-evaluation, and EEG activity',
        'pmc.ncbi.nlm.nih.gov',
        'articles › PMC6534416',
      ],
      ['How long to focus', 'example.org', 'blog › deep work blocks'],
      /* a front page has no path to add */
      ['Example home', 'example.com', undefined],
    ])
  })

  it('a row with a preview, or whose title is already its path, adds no path', () => {
    expect(
      sourceRow({ url: 'https://example.org/a/b', title: 'A', preview: 'Words.' }, 0)
    ).not.toHaveProperty('path')
    expect(sourceRow({ url: 'https://example.org/a/b' }, 0)).not.toHaveProperty('path')
  })

  it('a page with no title reads its path, with its site beside it (no bare host)', () => {
    const rows = sourceRows([
      { url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6534416/' },
      {
        url: 'https://example.org/ultradian',
        title: 'Ultradian rhythms in task performance, self-evaluation, and EEG activity',
      },
    ])
    expect(rows[0].title).toBe('Articles › PMC6534416')
    expect(rows[0].site).toBe('pmc.ncbi.nlm.nih.gov')
    expect(rows[0].href).toBe('https://pmc.ncbi.nlm.nih.gov/articles/PMC6534416/')
    for (const row of rows) expect(row.title).not.toBe(row.site)
  })

  it('a slug reads as words; an id stays as written; a long path keeps its end', () => {
    const at = (u: string) => readableTitle(new URL(u))
    expect(at('https://example.org/blog/how-to-focus_better.html')).toBe(
      'Blog › how to focus better'
    )
    expect(at('https://www.nature.com/articles/s41586-021-03819-2')).toBe(
      'Articles › s41586-021-03819-2'
    )
    expect(at('https://example.org/a/b/c/d/walks-in-the-park')).toBe(
      '… › c › d › walks in the park'
    )
    expect(at('https://example.org/notes/index.html')).toBe('Notes')
    expect(at('https://example.org/r/caf%C3%A9-au-lait')).toBe('R › café au lait')
    expect(at('https://example.org/r/%E0%A4%A')).toBe('R › %E0%A4%A')
  })

  it("a site's front page with no title shows its host once, as the title", () => {
    const row = sourceRow({ url: 'https://www.example.org/' }, 2)
    expect(row.title).toBe('example.org')
    expect(row.site).toBe('')
    expect(row.href).toBe('https://www.example.org/')
  })
})

describe('SEC 2: only a web address is a link', () => {
  it('file:, mailto:, a custom scheme and a script are plain text with no site', () => {
    const rows = sourceRows([
      { url: 'file:///notes/walking.txt', title: 'Walking study' },
      { url: 'mailto:someone@example.org', title: 'Write to the author' },
      { url: 'mew-desktop://open?x=1' },
      { url: 'javascript:alert(1)' },
      { url: 'example.org/no-scheme', title: 'No scheme' },
    ])
    for (const row of rows) {
      expect(row.href).toBeNull()
      expect(row.site).toBe('')
    }
    expect(rows.map((r) => r.title)).toEqual([
      'Walking study',
      'Write to the author',
      'mew-desktop://open?x=1',
      'javascript:alert(1)',
      'No scheme',
    ])
  })
})

describe('the preview', () => {
  it('shows the words the search returned, capped', () => {
    const row = sourceRow(
      { url: 'https://example.org/a', title: 'A', preview: `Cited words. ${'more '.repeat(60)}` },
      0
    )
    expect(row.preview!.startsWith('Cited words.')).toBe(true)
    expect(row.preview!.length).toBe(PREVIEW_MAX)
  })

  it('an old message with no previews shows titles and sites, and no preview', () => {
    const rows = sourceRows([
      { url: 'https://doi.org/10.1016/j.obhdp.2009.04.002', title: 'Leroy, 2009' },
      { url: 'http://example.net/paper' },
    ])
    expect(rows.map(({ title, site, path }) => [title, site, path])).toEqual([
      ['Leroy, 2009', 'doi.org', '10.1016 › j.obhdp.2009.04.002'],
      ['Paper', 'example.net', undefined],
    ])
    for (const row of rows) expect(row).not.toHaveProperty('preview')
  })
})

describe('the chip', () => {
  it('counts its sources, and its name starts with its visible word', () => {
    expect(sourcesLabel(5)).toBe('sources · 5')
    expect(sourcesName(5, 5)).toBe('sources, 5 links')
    expect(sourcesName(1, 1)).toBe('sources, 1 link')
  })

  it('its name counts only the sources that are links', () => {
    expect(sourcesName(5, 4)).toBe('sources, 5, 4 of them links')
    expect(sourcesName(3, 1)).toBe('sources, 3, 1 of them a link')
  })

  it('a list with no link says what it is: plain text (task 312)', () => {
    expect(sourcesName(2, 0)).toBe('sources, 2, all plain text')
    expect(sourcesName(1, 0)).toBe('sources, 1, plain text')
  })

  it('Escape closes an open list; no other key does, and a closed one ignores it', () => {
    expect(sourcesKey('Escape', true)).toBe('close')
    expect(sourcesKey('Escape', false)).toBeNull()
    for (const key of ['Enter', ' ', 'Tab', 'ArrowDown']) expect(sourcesKey(key, true)).toBeNull()
  })
})
