/* The sources under a reply, as the chip's list shows them: each page's title,
   its site and its preview. Pure: SessionLog renders these rows and the tests
   read them without a DOM.

   Every row has a title and, for a web page, a site. A page the search sent
   with no title takes its path in readable form ("Articles › PMC6534416"), so
   no row is a bare host beside titled ones. SEC 2: only an http(s) address is
   a link; a restored chat can carry any address, and anything else shows as
   plain text with no site. */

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

/* red first: the old row's labels, until the next commit */
export function readableTitle(url: URL): string {
  return url.hostname.replace(/^www\./, '')
}

export function sourceRow(src: SourceRef, index: number): SourceRow {
  const href = safeHref(src.url)
  let host = src.url
  try {
    host = new URL(src.url).hostname.replace(/^www\./, '') || src.url
  } catch {
    /* the address as written */
  }
  return { key: `${index}:${src.url}`, title: src.title || host, site: '', href }
}

export const sourceRows = (sources: readonly SourceRef[]): SourceRow[] => sources.map(sourceRow)

export const sourcesLabel = (n: number) => `# sources: ${n}`

export const sourcesName = (_n: number) => ''

export const sourcesKey = (_key: string, _open: boolean): 'close' | null => null
