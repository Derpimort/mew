/* The sources under a reply, as the chip's list shows them: each page's title,
   its site and its preview. Pure: SessionLog renders these rows and the tests
   read them without a DOM.

   Every row has a title and, for a web page, a site. A page the search sent
   with no title takes its path in readable form ("Articles › PMC6534416"), so
   no row is a bare host beside titled ones. A titled row with no preview (the
   usual row on a plan route, whose search sends no page text) carries its path
   on the site line ("pmc.ncbi.nlm.nih.gov › articles › PMC6534416"). SEC 2: only an http(s) address is
   a link; a restored chat can carry any address, and anything else shows as
   plain text with no site. */

import { sourcePreview } from '../../domain/sources'
import type { SourceRef } from '../../domain/types'
import { safeHref } from './markdownParser'

export interface SourceRow {
  /** the row's React key: its place and address */
  key: string
  title: string
  /** the page's site (host, without www.); empty for an address that is not a web page */
  site: string
  /** a titled row with no preview: its path in readable form, for the site line */
  path?: string
  /** the link, for an http(s) address only */
  href: string | null
  preview?: string
}

/** The most path segments a readable title keeps, from the end. */
const PATH_SEGMENTS = 3

const fold = (s: string) => s.replace(/\s+/g, ' ').trim()

/** A path segment as words: "how-to-focus_better" → "how to focus better";
    an id ("PMC6534416", "s41586-021-03819-2") stays as it is. */
function segmentWords(segment: string): string {
  let text = segment
  try {
    text = decodeURIComponent(segment)
  } catch {
    /* a malformed escape shows as written */
  }
  return /[a-z]{2,}[-_+][a-z]{2,}/i.test(text) ? text.replace(/[-_+]+/g, ' ') : text
}

/** A page's path in readable form: the last few segments as words, joined by
    ' › '; empty for a site's front page. */
function readablePath(url: URL): string {
  const parts = url.pathname
    .split('/')
    .filter(Boolean)
    .map((s, i, all) => (i === all.length - 1 ? s.replace(/\.(?:s?html?|php|aspx?|jsp)$/i, '') : s))
    .filter((s) => s && !/^index$/i.test(s))
    .map(segmentWords)
  const kept = parts.slice(-PATH_SEGMENTS)
  return fold(`${parts.length > kept.length ? '… › ' : ''}${kept.join(' › ')}`)
}

/** A page's address in readable form for a row with no title: its path, or the
    host for a site's front page. */
export function readableTitle(url: URL): string {
  const path = readablePath(url)
  if (!path) return url.hostname.replace(/^www\./, '') || url.href
  return path.charAt(0).toUpperCase() + path.slice(1)
}

/** One source as its row in the list. */
export function sourceRow(src: SourceRef, index: number): SourceRow {
  const title = fold(src.title ?? '')
  const preview = sourcePreview(src.preview)
  const web = /^https?:\/\//i.test(src.url.trim()) ? safeHref(src.url) : null
  let url: URL | null = null
  if (web) {
    try {
      url = new URL(web)
    } catch {
      url = null
    }
  }
  const row: SourceRow = {
    key: `${index}:${src.url}`,
    title: title || (url ? readableTitle(url) : src.url),
    site: url ? url.hostname.replace(/^www\./, '') : '',
    href: url ? web : null,
  }
  /* a front page with no title reads its host once, as the title */
  if (row.site === row.title) row.site = ''
  if (preview) {
    row.preview = preview
  } else if (title && url) {
    /* the common case on a plan route, a title and an address only: the site
       line carries the path, so the row reads finished without a preview */
    const path = readablePath(url)
    if (path) row.path = path
  }
  return row
}

export const sourceRows = (sources: readonly SourceRef[]): SourceRow[] => sources.map(sourceRow)

/** The chip's words: "sources · 5". */
export const sourcesLabel = (n: number) => `sources · ${n}`

/** The chip's name for a screen reader, starting with its visible word: how
    many sources, and how many of them are links (a source whose address is not
    a web address is plain text, and a list of those says so). */
export function sourcesName(n: number, links = n): string {
  if (links === n) return `sources, ${n} ${n === 1 ? 'link' : 'links'}`
  if (links === 0) return `sources, ${n}, ${n === 1 ? 'plain text' : 'all plain text'}`
  return `sources, ${n}, ${links} of them ${links === 1 ? 'a link' : 'links'}`
}

/** What a key does on the chip or inside its open list: Escape closes an open
    list and hands focus back to the chip; every other key does what it does. */
export const sourcesKey = (key: string, open: boolean): 'close' | null =>
  open && key === 'Escape' ? 'close' : null
