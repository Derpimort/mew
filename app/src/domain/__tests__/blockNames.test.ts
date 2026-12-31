/* SEC 5b (task 163): the ways MEW names a block live in one list (blockNames.ts), and
   modelCopy.ts finds a calendar's event in MEW's lines by each of them. This test reads
   the code the model's words come from (state, domain, adapters: the UI writes only to
   the screen) and fails on a way of rendering a title the list does not hold.

   It looks at every chain of calls on a name that ends in "title" (`b.title.split('—')
   [0].trim()`, `title.toLowerCase()` …). Each chain must be in CHAINS below, as either
   a NAME (MEW writes it; it must be one of NAME_FORMS, in any case) or a KEY (MEW
   compares or looks up with it and never writes it), with the reason. A new chain
   fails here until it is placed. */

import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { NAME_FORMS } from '../blockNames'

const APP = new URL('../../../', import.meta.url).pathname
const FILES = ['src/state', 'src/domain', 'src/adapters']
  .flatMap((dir) =>
    readdirSync(`${APP}${dir}`, { recursive: true, encoding: 'utf8' }).map((f) => `${dir}/${f}`)
  )
  .filter((f) => /\.tsx?$/.test(f) && !f.includes('__tests__'))
  .sort()
const source = (f: string) => readFileSync(`${APP}${f}`, 'utf8')

/* a chain of calls (or an index) on a name that ends in "title", across lines */
const CHAIN = /\b\w*[tT]itle!?((?:\s*\.\s*\w+\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|\[\d+\])+)/g
const chainsIn = (text: string) =>
  [...text.matchAll(CHAIN)].map((m) => m[1].replace(/\n\s*/g, '').replace(/\s*\.\s*/g, '.'))

type Placed = { name: (title: string) => string } | { key: string } | { case: string }
const CHAINS: Record<string, Placed> = {
  /* names MEW writes */
  ".split('—')[0].trim()": { name: (t) => t.split('—')[0].trim() },
  ".split('—')[0].trim().toLowerCase()": { name: (t) => t.split('—')[0].trim().toLowerCase() },
  ".split('\\u2014')[0].trim()": { name: (t) => t.split('\u2014')[0].trim() },
  ".split('—')[0]": { name: (t) => t.split('—')[0] },
  /* blockNames.ts's own bareName */
  ".split('—')[0].replace(/^\\s*(the|my|a|an)\\s+/i, '').trim()": {
    name: (t) =>
      t
        .split('—')[0]
        .replace(/^\s*(the|my|a|an)\s+/i, '')
        .trim(),
  },
  '.trim()': { name: (t) => t.trim() },
  '.toLowerCase()': { name: (t) => t.toLowerCase() },
  /* weekly.ts capitalises a short name it lowered (`title[0].toUpperCase() +
     title.slice(1)`): case, which the renderer reads through */
  '[0].toUpperCase()': { case: 'weekly.ts capitalises a lowered short name' },
  '.slice(1)': { case: 'weekly.ts capitalises a lowered short name' },
  /* rules.ts capitalises the title that opens a held-once line (`title.charAt(0)
     .toUpperCase()` + `title.slice(1)`, task 161): case as well */
  '.charAt(0).toUpperCase()': { case: 'rules.ts capitalises a title that opens a line' },
  /* keys: compared or looked up, never written */
  '.toLowerCase().includes(q)': { key: 'a search for the owner’s words' },
  ".toLowerCase().includes(person.replace(/-/g, ' '))": { key: 'matches a person slug' },
  '.toLowerCase().includes(person)': { key: 'matches a person slug' },
  '.includes(p.match.toLowerCase())': { key: 'matches a standing rule' },
  '.match(PROJECT_EXPLICIT)': { key: 'finds a project for the brain' },
  '.match(/^(?:.*\\b(?:interview|call|sync|meeting|1:1|chat|review)\\b.*?)—\\s*(.+)$/i)': {
    key: 'finds people for a brain query (not the model)',
  },
  '.match(/\\b(?:sync|call|meeting|1:1|standup)\\s*:\\s*(.+)$/i)': {
    key: 'finds people for a brain query (not the model)',
  },
  ".match(/\\bwith\\s+([a-z][a-z'-]+)\\s*$/i)": {
    key: 'finds people for a brain query (not the model)',
  },
  '.match(/^(.+?)\\s+and\\s+(.+)$/i)': { key: 'the owner’s typed words (the floor)' },
  '.trim().toLowerCase()': { key: 'a calendar merge key' },
  '.get(e.title)': { key: 'a cache lookup' },
  '.set(e.title, (tag = lifeTagIn(e.title, names)))': { key: 'a cache write' },
  '.localeCompare(b.title)': { key: 'a sort' },
  ".split('—')[0].trim().replace(/\\s+\\(part \\d+\\)$/i, '').toLowerCase()": {
    key: 'mergeName: which parts merge',
  },
  ".split('—')[0].toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').trim().split(' ')[0]": {
    key: 'which meal a title names',
  },
  ".split('—')[0].trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')": {
    key: 'a brain link query',
  },
  ".replace(/\\s+(?:please|pls|thanks)$/i, '')": { key: 'a courtesy suffix on a reopen' },
  ".replace(/[^\\w\\s]/g, '').trim()": { key: 'the owner’s typed words (parse)' },
  ".replace(/\\b(?:together|into\\s+one|blocks?|my|the|both|two|all|these|those|on)\\b/g, ' ').replace(/\\s+/g, ' ').trim()":
    { key: 'the owner’s typed words (parse)' },
  ".replace(/^\\s*for\\s+/i, '')": { key: 'the owner’s typed words (parse)' },
  '.trim().slice(0, 120)': { key: 'the owner’s own new title, capped (#171)' },
}

/* titles that exercise each form: an em dash, a leading article, mixed case */
const SAMPLES = ['The board sync — Q3 numbers', 'Standup', 'a Walk — with Sam', 'Retro']

describe('blockNames: one list of the names MEW gives a block', () => {
  it('every chain on a title in the code the model reads from is placed, as a name or a key', () => {
    const unplaced: string[] = []
    for (const f of FILES)
      for (const chain of chainsIn(source(f)))
        if (!(chain in CHAINS)) unplaced.push(`${f}: ${chain}`)
    expect(unplaced, 'place each in CHAINS, and a new name in blockNames.ts').toEqual([])
  })

  it('every name chain is one of NAME_FORMS, in some case', () => {
    for (const [chain, placed] of Object.entries(CHAINS)) {
      if (!('name' in placed)) continue
      for (const title of SAMPLES) {
        const written = placed.name(title).trim().toLowerCase()
        const known = NAME_FORMS.map((form) => form(title).toLowerCase())
        expect(known, `${chain} on "${title}"`).toContain(written)
      }
    }
  })

  it('an em dash only ever cuts a title to the words before it', () => {
    const cuts = FILES.flatMap((f) =>
      [...source(f).matchAll(/\.split\(\s*('—'|'\\u2014'|"—")\s*\)(.{0,3})/g)].map(
        (m) => `${f}: ${m[0]}`
      )
    )
    expect(cuts.length).toBeGreaterThan(0)
    expect(cuts.filter((c) => !c.endsWith('[0]'))).toEqual([])
  })

  it('only blockNames.ts drops a leading article from a title (parse.ts reads the owner’s words)', () => {
    const droppers = FILES.filter(
      (f) => /\((\?:)?the\|(my\|)?a\|an\)/.test(source(f)) && !f.endsWith('domain/parse.ts')
    )
    expect(droppers).toEqual(['src/domain/blockNames.ts'])
  })
})

/* SEC 5b: a calendar's event taken as the owner's copy keeps where its words came from
   (Block.takenFrom), so the model still reads its title quoted. outsideText.ts's
   ownCopy does it; the three places that take the link off by destructuring set it
   themselves. A new place that drops the link fails here. */
describe("the owner's copy of a calendar's event keeps where its words came from", () => {
  const ALL = readdirSync(`${APP}src`, { recursive: true, encoding: 'utf8' })
    .map((f) => `src/${f}`)
    .filter((f) => /\.tsx?$/.test(f) && !f.includes('__tests__'))
  const DROPS = /external: (?:undefined|_\w+)/g
  const KNOWN: Record<string, number> = {
    'src/domain/outsideText.ts': 1, // ownCopy itself
    'src/domain/week.ts': 1, // a merge: `...(keep.external ? { takenFrom } : {})`
    'src/adapters/calendar/merge.ts': 1, // a calendar let go
    'src/domain/mover.ts': 1, // a way back that leaves a changed copy MEW's own
  }

  it('only ownCopy and the three known places drop a calendar link, and those keep takenFrom', () => {
    const found: Record<string, number> = {}
    for (const f of ALL) {
      const n = (source(f).match(DROPS) ?? []).length
      if (n) found[f] = n
    }
    expect(found).toEqual(KNOWN)
    for (const f of Object.keys(KNOWN)) expect(source(f), f).toContain('takenFrom')
  })

  /* SEC 5d (task 222): wordsFrom also reads a block whose title only repeats an invite
     (titleFrom). Setting takenFrom from it would make that block an event's own copy,
     which keeps its time (askOrder.ts). A copy and a split's next part keep each mark as
     it is (keptMarks); a series' next day and a series day's next part keep the words'
     mark alone (wordsMark), as they held no takenFrom before. */
  it('no place sets takenFrom from wordsFrom: a copy, a next part or a next day keeps its marks through keptMarks or wordsMark', () => {
    expect(ALL.filter((f) => /takenFrom: wordsFrom\(/.test(source(f)))).toEqual([])
  })
})
