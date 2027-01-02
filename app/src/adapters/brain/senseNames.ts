/* The names the store reads from a title on first paint, brain on or off
   (PERF 2): the slug and the project names, for the query_brain rollup and
   the block-event page's known projects. Pure, with no page format in them,
   so they stay eager while the page builders (senses.ts) and the record
   format (records.ts) load with the brain stack. Moved here verbatim from
   senses.ts and records.ts. */

/** the page that says a brain holds MEW's records (the move wrote it). The
    store asks for it with the record switch off (task 72), before the record
    format loads. Moved here from records.ts, which re-exports it. */
export const META_SLUG = 'mew/meta'

/** the words as a slug, before its cut */
function slugWords(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** brain-safe slugs: lowercase alnum + hyphens, collapsed and trimmed */
export function slugify(text: string): string {
  return slugWords(text).slice(0, 64).replace(/-+$/g, '')
}

/** Whether slugify cuts these words at its 64 characters (task 242). */
export function slugCuts(text: string): boolean {
  return slugWords(text).length > 64
}

/* Projects follow the people rule: deliberate patterns only. Explicit
   naming ("for Kite London" — a proper-noun run after 'for') is how a
   project enters the graph; once known, a title fragment is enough to
   keep linking it. Lowercase "for deep work" stays a phrase, not a project. */
const PROJECT_EXPLICIT =
  /\bfor\s+((?:[A-Z][\w&'-]*|[0-9][\w&'-]*)(?:\s+(?:[A-Z][\w&'-]*|[0-9][\w&'-]*)){0,3})\s*$/

/** The explicit project name a title declares, if any — slug form. */
export function explicitProjectFrom(title: string): string | null {
  const m = title.match(PROJECT_EXPLICIT)
  return m ? slugify(m[1]) : null
}

/** Every project name the week's titles have declared, slug → first-seen
    display name. The graph's "existing project pages", derivable locally. */
export function knownProjectsFrom(titles: string[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const t of titles) {
    const m = t.match(PROJECT_EXPLICIT)
    if (m) {
      const slug = slugify(m[1])
      if (slug && !out.has(slug)) out.set(slug, m[1])
    }
  }
  return out
}
