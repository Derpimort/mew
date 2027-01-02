/* SEC 3 (task 115), part C: a reply in a turn that read the web links only to the
   pages that search returned. The turn records those pages on its reply
   (`ChatMessage.linkable`); the chat's link renderer opens a link only when its
   address is one of them, and shows any other as plain text with its address. */

/** A URL as the link check compares it: scheme and host lowercased, the fragment
    and a trailing slash dropped, the query kept as sent. null for anything that
    is no http(s) URL. */
export function linkKey(url: string): string | null {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    const path = u.pathname.replace(/\/+$/, '')
    return `${u.protocol}//${u.host.toLowerCase()}${path}${u.search}`
  } catch {
    return null
  }
}

/** Whether a link in a reply opens: always, in a turn that did not search
    (`linkable` absent); in one that did, only to a page its search returned. */
export function linkOpens(href: string, linkable: readonly string[] | undefined): boolean {
  if (!linkable) return true
  const key = linkKey(href)
  return !!key && linkable.some((u) => linkKey(u) === key)
}

/* The schemes a tap hands to the system browser (desktop): the opener's
   capability allows http://* and https://* and nothing else. */
const BROWSER_SCHEMES = new Set(['http:', 'https:'])

/** The address a link click hands to the system browser: an absolute http or
    https URL, normalised; null for any other scheme or an unparsable href.
    The desktop's link hook opens this, and "copy link" copies this, so the
    two never differ. */
export function browserUrl(href: string): string | null {
  try {
    const url = new URL(href)
    return BROWSER_SCHEMES.has(url.protocol) ? url.href : null
  } catch {
    return null
  }
}
