/* The desktop's URL opener scope, read from capabilities/default.json and
   matched the way tauri-plugin-opener matches it: each `url` is a glob over
   the whole address (the glob crate's default options — `*` spans `/`, case
   counts), and an entry with no `app` lets only the default handler open it. */

import { readFileSync } from 'node:fs'

interface UrlEntry {
  url?: string
  app?: unknown
}
interface Permission {
  identifier?: string
  allow?: UrlEntry[]
  deny?: UrlEntry[]
}

const CAPABILITY = new URL(
  '../../../../desktop/src-tauri/capabilities/default.json',
  import.meta.url
)

export function capability(): { description: string; permissions: (string | Permission)[] } {
  return JSON.parse(readFileSync(CAPABILITY, 'utf8'))
}

/** Every `opener:allow-open-url` entry in the capability. */
export function openUrlEntries(): UrlEntry[] {
  return capability()
    .permissions.filter(
      (p): p is Permission => typeof p === 'object' && p.identifier === 'opener:allow-open-url'
    )
    .flatMap((p) => p.allow ?? [])
}

/** The glob patterns MEW's capability allows the opener to open. */
export function openUrlPatterns(): string[] {
  return openUrlEntries()
    .map((entry) => entry.url)
    .filter((url): url is string => typeof url === 'string')
}

/* `*` any run, `?` one character; the capability uses no character classes */
const globToRegExp = (glob: string): RegExp =>
  new RegExp(
    `^${glob
      .split('')
      .map((c) =>
        c === '*' ? '[\\s\\S]*' : c === '?' ? '[\\s\\S]' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
      )
      .join('')}$`
  )

/** Whether the desktop opener may open `url` with the default handler. */
export function openerAllows(url: string): boolean {
  return openUrlEntries().some(
    (entry) =>
      typeof entry.url === 'string' && entry.app == null && globToRegExp(entry.url).test(url)
  )
}
