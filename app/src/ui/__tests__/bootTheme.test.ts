import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { keptTheme } from '../bootTheme'

/* Task 235, guards: a start paints the stored theme from its first frame.
   public/boot-theme.js marks <html> boot-white when the kept choice is white,
   before the first paint, and tokens.css paints <html> in each theme's --bg.
   Those two colours are written out there (the theme's variables live on the
   app's root, which is not on the page yet), so the first rows keep them equal
   to the themes' own; the last ones run the script as the page does. */
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const tokens = read('../tokens.css').replace(/\/\*[\s\S]*?\*\//g, '')
const script = read('../../../public/boot-theme.js')

/** a declaration's value across every rule written for exactly `selector` */
const decl = (selector: string, name: string): string | undefined => {
  const at = new RegExp(`(?:^|\\n)${selector.replace(/[.[\]'=-]/g, '\\$&')}\\s*\\{([^}]*)\\}`, 'g')
  const hits = [...tokens.matchAll(at)].map((m) =>
    new RegExp(`(?:^|[\\s;])${name}:\\s*([^;]+);`).exec(m[1])?.[1].trim()
  )
  return hits.find((v) => v !== undefined)
}

describe("guards: the page's own background is the stored theme's (task 235)", () => {
  it("carbon: <html> paints carbon's --bg", () => {
    expect(decl('.nx.sys', '--bg')).toBeDefined()
    expect(decl('html', 'background')).toBe(decl('.nx.sys', '--bg'))
  })

  it("white: <html> marked boot-white paints white's --bg", () => {
    expect(decl('.nx.sys.sys--light', '--bg')).toBeDefined()
    expect(decl('html.boot-white', 'background')).toBe(decl('.nx.sys.sys--light', '--bg'))
  })
})

describe('guards: the boot script marks the page for white alone (task 235)', () => {
  /** runs public/boot-theme.js against a page whose storage holds `kept` */
  const boot = (kept: string | null | Error): string[] => {
    const marks: string[] = []
    const storage = {
      getItem: () => {
        if (kept instanceof Error) throw kept
        return kept
      },
    }
    const document = { documentElement: { classList: { add: (c: string) => marks.push(c) } } }
    new Function('localStorage', 'document', script)(storage, document)
    return marks
  }

  it.each([
    ['white', ['boot-white']],
    ['carbon', []],
    [null, []],
    ['something else', []],
  ] as const)('kept %s: marks %j', (kept, marks) => {
    expect(boot(kept)).toEqual(marks)
  })

  it('a storage that refuses: no mark, and the page goes on (carbon)', () => {
    expect(boot(new Error('the storage refused'))).toEqual([])
  })
})

/* Task 235, n1: App writes the theme it shows under 'mew-theme' for the next
   start. Settings are read from disk as they are, so an older copy or a
   restored backup can hold any string there: the key keeps 'white' for white
   and 'carbon' for anything else, the theme App paints for it. */
describe("the key keeps 'white' or 'carbon' and nothing else (task 235)", () => {
  it.each([
    ['white', 'white'],
    ['carbon', 'carbon'],
    ['sepia', 'carbon'],
    ['', 'carbon'],
    [undefined, 'carbon'],
  ] as const)('stored %j: keeps %s', (stored, kept) => {
    expect(keptTheme(stored)).toBe(kept)
  })
})

/* Task 235: the web server (app/docker/default.conf) keeps boot-theme.js for
   an hour, so a start on a remote host paints without waiting on a
   revalidation of it. In nginx an add_header inside a location drops every
   one the server sets, so that location includes the security headers itself,
   as every location here that adds a header does. */
const nginx = read('../../../docker/default.conf').replace(/#[^\n]*/g, '')
const locations = [...nginx.matchAll(/location\s+([^{]+?)\s*\{([^}]*)\}/g)].map((m) => ({
  at: m[1].trim(),
  body: m[2],
}))
const SECURITY = /include\s+\/etc\/nginx\/snippets\/security-headers\.conf;/
const own = () => locations.find((l) => l.at === '= /boot-theme.js')?.body ?? ''

describe('the web server keeps boot-theme.js for an hour (task 235)', () => {
  it('it has a location of its own, cached for an hour', () => {
    expect(own(), 'location = /boot-theme.js').toMatch(
      /add_header\s+Cache-Control\s+"public, max-age=3600"\s+always;/
    )
  })

  it('that location sends the security headers too', () => {
    expect(own(), 'location = /boot-theme.js').toMatch(SECURITY)
  })

  it('guard: every location that adds a header includes the security headers', () => {
    expect(locations.length).toBeGreaterThan(2)
    expect(
      locations.filter((l) => /add_header/.test(l.body) && !SECURITY.test(l.body)).map((l) => l.at)
    ).toEqual([])
  })
})
