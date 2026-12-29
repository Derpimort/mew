/* Records (MEMORY S1): the v1 page format every later slice stands on. What
   these pin: every memory kind and every pref kind survives render → gbrain →
   parse exactly; an rc1 build still reads what this build writes and skips
   what it retires; the hash ignores whitespace; a broken page is named, never
   guessed at; lossy slugs never merge two rules; and the pages senses writes
   with the switch off stay byte-for-byte what rc1 wrote. */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import type { MemoryEvent, MemoryKind, PrefKind, PrefPayload } from '../../../domain/types'
import {
  META_SLUG,
  canonicalJson,
  dayLogSlug,
  eventsOf,
  isoWeekKey,
  parseRecord,
  prefFromBody,
  prefSlug,
  recordHash,
  recordMarkdown,
  recordOf,
  recordSlug,
  renderRecord,
  resolveSlug,
  retiredRecord,
  ruleSlug,
  stateKey,
  stateRecord,
  weekLogSlug,
  type MemRecord,
  type RecordPage,
  type RecordWarning,
} from '../records'
import { forgottenPrefPage, learnedRulePage, parsePrefBody, prefPage } from '../senses'

/* ── the kinds, read from types.ts so a new one fails here by name ── */

const TYPES = fileURLToPath(new URL('../../../domain/types.ts', import.meta.url))

/** The string members of a union alias in domain/types.ts. Read from the
    source, not from a list kept here, so a kind added there with no case
    here fails by name. */
function unionOf(name: string): string[] {
  const sf = ts.createSourceFile(TYPES, readFileSync(TYPES, 'utf8'), ts.ScriptTarget.Latest, true)
  const alias = sf.statements.find(
    (s): s is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(s) && s.name.text === name
  )
  if (!alias) throw new Error(`types.ts declares no type ${name}`)
  const out: string[] = []
  const walk = (t: ts.TypeNode): void => {
    if (ts.isUnionTypeNode(t)) t.types.forEach(walk)
    else if (ts.isParenthesizedTypeNode(t)) walk(t.type)
    else if (ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal)) out.push(t.literal.text)
    else throw new Error(`${name} has a member that is not a string literal: ${t.getText(sf)}`)
  }
  walk(alias.type)
  return out
}

/* ── fixtures: neutral, fixed clock ─────────────────────────────── */

const BY = 'dev-a'
const DAY = '2026-12-29'
const TS = Date.UTC(2026, 11, 29, 7, 0)

/** PrefPayload as the planner lane extends it: `spec` and `source` are plain
    JSON the codec carries as-is, so they ride a cast until types.ts has them. */
const pref = (p: Record<string, unknown>): PrefPayload => p as unknown as PrefPayload

/** One case per PrefKind, each with a spec. A Record, so a new PrefKind also
    fails `tsc -b` here by name. */
const PREF_CASES: Record<PrefKind, PrefPayload> = {
  'time-default': pref({
    kind: 'time-default',
    match: 'gym',
    value: '7:00',
    stated: 'gym is always 7:00',
    spec: { t: 'anchor', atMin: 420, durationMin: 60, toleranceMin: 15, weekendToleranceMin: 30 },
    source: 'stated',
  }),
  'duration-default': pref({
    kind: 'duration-default',
    match: 'standup',
    value: '15m',
    stated: 'standup takes 15 minutes',
    spec: {
      t: 'flex',
      minMin: 10,
      maxMin: 20,
      earliestStartMin: 540,
      latestStartMin: 600,
      skippable: true,
    },
    source: 'stated',
  }),
  flexibility: pref({
    kind: 'flexibility',
    match: 'deep work',
    value: 'stays where it is',
    stated: 'deep work stays put',
    spec: { t: 'priority', rank: 1, tag: 'work' },
    source: 'observed',
  }),
  ordering: pref({
    kind: 'ordering',
    match: 'order lunch',
    value: 'after standup',
    stated: 'lunch order goes after standup',
    spec: { t: 'if-then', when: 'standup ends', then: 'order lunch' },
  }),
  fact: pref({
    kind: 'fact',
    match: '2026-12-29',
    value: 'launch day',
    stated: 'the launch is on 2026-12-29',
    spec: {
      t: 'budget',
      unit: 'min',
      floor: 120,
      target: 240,
      cap: 300,
      days: ['mon', 'wed'],
      note: null,
      nested: { a: [1, 2.5, -3], b: '' },
    },
  }),
}

const ev = (id: string, kind: MemoryKind, extra: Partial<MemoryEvent> = {}): MemoryEvent => ({
  id,
  ts: TS,
  kind,
  dayKey: DAY,
  ...extra,
})

/** One case per MemoryKind. A Record, so a new MemoryKind also fails `tsc -b`. */
const EVENT_CASES: Record<MemoryKind, MemoryEvent> = {
  completed: ev('e-completed', 'completed', {
    tag: 'work',
    plannedMin: 60,
    deep: true,
    title: 'Deep work — 7:00 start',
    startMin: 420,
    endMin: 480,
    attention: 'focus',
  }),
  rolled: ev('e-rolled', 'rolled', {
    tag: 'private',
    plannedMin: 30,
    title: 'Order lunch',
    startMin: 750,
    endMin: 780,
  }),
  drift: ev('e-drift', 'drift'),
  interruption: ev('e-interruption', 'interruption'),
  nudge_outcome: ev('e-nudge', 'nudge_outcome', { nudgeType: 'guard', outcome: 'declined' }),
  rest_kept: ev('e-rest-kept', 'rest_kept'),
  rest_skipped: ev('e-rest-skipped', 'rest_skipped'),
  preference: ev('e-pref', 'preference', { pref: PREF_CASES['time-default'] }),
  learned_rule: ev('e-rule', 'learned_rule', {
    rule: {
      match: 'the deck',
      durationMin: 90,
      tag: 'work',
      window: 'morning',
      attention: 'focus',
      protected: true,
      rrule: { freq: 'WEEKLY', interval: 1, until: '2027-03-01', byday: ['MO', 'TH'] },
      stated: 'yes, 90m mornings',
    },
  }),
  dismissed_rule: ev('e-dismissed', 'dismissed_rule', { rule: { match: 'email' } }),
  forgotten_pref: ev('e-forgot', 'forgotten_pref', {
    pref: { kind: 'time-default', match: 'gym', value: '', stated: '' },
  }),
  weekly_summary: ev('e-week', 'weekly_summary', {
    dayKey: '2026-11-02',
    summary: { completed: 12, rolled: 3, deepMin: 240, restKept: 4, restSkipped: 1, drifts: 2 },
  }),
}

/* ── helpers ─────────────────────────────────────────────────────── */

/** What get_page hands back as compiled_truth for a put_page of `content`:
    the body after the frontmatter, trimmed (verified live on the pin). */
function throughGbrain(content: string): string {
  const m = content.match(/^---\n[\s\S]*?\n---\n([\s\S]*)$/)
  if (!m) throw new Error('no frontmatter')
  return m[1].trim()
}

function fenceOf(body: string): string {
  const lines = body.split('\n')
  const open = lines.findLastIndex((l) => l === '```json')
  const close = lines.findIndex((l, i) => i > open && l === '```')
  return lines.slice(open + 1, close).join('\n')
}

function roundTrip(rec: MemRecord): { page: RecordPage; back: MemRecord | null; warns: string[] } {
  const page = renderRecord(rec)
  const warns: string[] = []
  const back = parseRecord(throughGbrain(recordMarkdown(page)), (code) => warns.push(code))
  return { page, back, warns }
}

/** The rc1 reader, verbatim as v2026.12-rc1 shipped it (senses.ts
    parsePrefBody). Frozen here so this build's parsePrefBody can move on
    while the compatibility promise stays pinned to what is in the field. */
function rc1ParsePrefBody(body: string): PrefPayload | null {
  const m = body.match(/```json\s*\n([\s\S]*?)\n```/)
  if (!m) return null
  try {
    const p = JSON.parse(m[1]) as PrefPayload
    if (typeof p.match === 'string' && typeof p.value === 'string' && typeof p.kind === 'string')
      return p
    return null
  } catch {
    return null
  }
}

function warnsOf(body: string): { out: MemRecord | null; warns: [RecordWarning, string][] } {
  const warns: [RecordWarning, string][] = []
  const out = parseRecord(body, (code, detail) => warns.push([code, detail]))
  return { out, warns }
}

/* ── the acceptance tests ───────────────────────────────────────── */

describe('records: round trips', () => {
  it('every MemoryKind and PrefKind round-trips exactly, spec included', () => {
    const memoryKinds = unionOf('MemoryKind')
    const prefKinds = unionOf('PrefKind')
    expect(memoryKinds.length).toBeGreaterThan(10)
    expect(prefKinds.length).toBeGreaterThan(4)

    for (const kind of memoryKinds) {
      const row = (EVENT_CASES as Record<string, MemoryEvent | undefined>)[kind]
      expect(row, `no round-trip case for MemoryKind '${kind}'`).toBeDefined()
      const rec = recordOf(row!, BY)
      expect(rec, `MemoryKind '${kind}' has no record`).not.toBeNull()
      const { page, back, warns } = roundTrip(rec!)
      expect(warns, `MemoryKind '${kind}'`).toEqual([])
      expect(back, `MemoryKind '${kind}'`).toStrictEqual(rec)
      expect(eventsOf(back!), `MemoryKind '${kind}'`).toStrictEqual([row])
      /* parse → render gives back the same bytes */
      expect(renderRecord(back!).body, `MemoryKind '${kind}'`).toBe(page.body)
      expect(page.tags).toContain('mew-record')
    }

    for (const kind of prefKinds) {
      const p = (PREF_CASES as Record<string, PrefPayload | undefined>)[kind]
      expect(p, `no round-trip case for PrefKind '${kind}'`).toBeDefined()
      expect((p as { spec?: unknown }).spec, `PrefKind '${kind}' case has no spec`).toBeDefined()
      const row = ev(`e-${kind}`, 'preference', { pref: p })
      const { page, back, warns } = roundTrip(stateRecord(row, BY)!)
      expect(warns, `PrefKind '${kind}'`).toEqual([])
      expect(eventsOf(back!), `PrefKind '${kind}'`).toStrictEqual([row])
      expect(prefFromBody(page.body), `PrefKind '${kind}'`).toStrictEqual(p)
      expect(page.slug).toBe(prefSlug(p!))
      expect(page.tags).toEqual(['mew', 'mew-record', 'preference', kind])
    }
  })

  it('a day page holds many rows, one verbatim row per line, in a stable order', () => {
    const rows = [
      EVENT_CASES.rolled,
      { ...EVENT_CASES.completed, ts: TS - 60_000 },
      EVENT_CASES.drift,
      EVENT_CASES.nudge_outcome,
    ]
    const rec: MemRecord = { rec: 'events', period: DAY, by: BY, events: rows }
    const { page, back } = roundTrip(rec)
    expect(page.slug).toBe(`mew/log/${DAY}-dev-a`)
    expect(page.slug).toBe(dayLogSlug(DAY, BY))
    const want = [...rows].sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id))
    expect(eventsOf(back!)).toStrictEqual(want)
    /* the fence lists each row on its own line, exactly as stored */
    const fenceLines = fenceOf(page.body).split('\n')
    const rowLines = fenceLines.filter((l) => l.startsWith('    {'))
    expect(rowLines.map((l) => JSON.parse(l.trim().replace(/,$/, '')))).toStrictEqual(want)
    expect(fenceLines).toHaveLength(5 + want.length)
    /* the same set in another order, or with keys assigned in another order,
       renders the same bytes */
    const shuffled = [...rows].reverse().map((r) => Object.fromEntries(Object.entries(r).reverse()))
    expect(renderRecord({ ...rec, events: shuffled as MemoryEvent[] }).body).toBe(page.body)
    /* readable lines above, in the senses voice */
    expect(page.body).toContain('- 7:00 completed — Deep work — 7:00 start (60m, deep)')
    expect(page.body).toContain('- 12:30 rolled — Order lunch')
    expect(page.body).toContain('- nudge guard: passed on')
    expect(page.body).not.toMatch(/missed|overdue|failed/)
  })

  it('each device writes its own day and week pages', () => {
    expect(dayLogSlug(DAY, 'dev-a')).not.toBe(dayLogSlug(DAY, 'dev-b'))
    const summary = EVENT_CASES.weekly_summary
    const rec = recordOf(summary, 'dev-b')!
    expect(recordSlug(rec)).toBe('mew/log/2026-w45-dev-b')
    expect(recordSlug(rec)).toBe(weekLogSlug('2026-w45', 'dev-b'))
  })

  it('ISO weeks cross year ends the ISO way', () => {
    expect(isoWeekKey('2026-12-29')).toBe('2026-w53')
    expect(isoWeekKey('2027-01-03')).toBe('2026-w53')
    expect(isoWeekKey('2027-01-04')).toBe('2027-w01')
    expect(isoWeekKey('2025-12-29')).toBe('2026-w01')
    expect(isoWeekKey('2024-12-30')).toBe('2025-w01')
    expect(isoWeekKey('2026-03-02')).toBe('2026-w10')
  })

  it('a retire with no row left (a forgotten learned rule) round-trips as the page alone', () => {
    const rec = retiredRecord('learned_rule', 'the deck', TS, BY)
    const { page, back, warns } = roundTrip(rec)
    expect(warns).toEqual([])
    expect(back).toStrictEqual(rec)
    expect(page.slug).toBe(ruleSlug('the deck'))
    expect(page.body).toContain('the deck — let go of this rule; MEW plans without it now.')
    const pref = retiredRecord('preference', 'time-default:gym', TS, BY)
    expect(roundTrip(pref).back).toStrictEqual(pref)
    expect(renderRecord(pref).slug).toBe('pref/time-default-gym')
  })

  it('chat digests and the meta page round-trip', () => {
    const digest: MemRecord = {
      rec: 'chat_digest',
      day: '2026-12-28',
      lines: ['you: move gym to 7:00', 'mew: moved gym to 7:00'],
      ts: TS,
      by: BY,
    }
    const d = roundTrip(digest)
    expect(d.back).toStrictEqual(digest)
    expect(d.page.slug).toBe('week/2026-12-28-chat')
    expect(d.page.body).toContain('- you: move gym to 7:00')
    const meta: MemRecord = { rec: 'meta', format: 1, brainId: 'b-0001', migratedAt: TS }
    const m = roundTrip(meta)
    expect(m.back).toStrictEqual(meta)
    expect(m.page.slug).toBe(META_SLUG)
    expect(m.page.body).toContain('MEW reads only that block')
  })

  it('a row that carries more than the record names keeps it', () => {
    const row = { ...EVENT_CASES.preference, tag: 'health' as const, title: 'Gym' }
    const { back } = roundTrip(stateRecord(row, BY)!)
    expect(eventsOf(back!)).toStrictEqual([row])
  })
})

describe('records: rc1 compatibility', () => {
  it('an rc1 parser still reads an active v1 pref', () => {
    for (const p of Object.values(PREF_CASES)) {
      const page = renderRecord(stateRecord(ev('e1', 'preference', { pref: p }), BY)!)
      /* rc1 lists pref pages by the 'preference' tag, then parses each body */
      expect(page.tags).toContain('preference')
      const got = rc1ParsePrefBody(throughGbrain(recordMarkdown(page)))
      expect(got, p.kind).not.toBeNull()
      const { _mew, ...payload } = got as PrefPayload & { _mew?: unknown }
      expect(_mew).toBeDefined()
      expect(payload).toStrictEqual(p)
    }
  })

  it('a retired record is skipped by rc1', () => {
    const forgot = renderRecord(stateRecord(EVENT_CASES.forgotten_pref, BY)!)
    const bare = renderRecord(retiredRecord('preference', 'time-default:gym', TS, BY))
    for (const page of [forgot, bare]) {
      /* still tagged preference (tags are add-only), so rc1 lists it… */
      expect(page.tags).toContain('preference')
      /* …and skips it, because nothing sits at the top level but _mew */
      expect(rc1ParsePrefBody(page.body)).toBeNull()
      expect(Object.keys(JSON.parse(fenceOf(page.body)))).toEqual(['_mew'])
      /* this build reads it as retired, not as a pref */
      expect(parsePrefBody(page.body)).toBeNull()
    }
    /* the forget keeps its row's payload, tucked inside _mew */
    expect(eventsOf(parseRecord(forgot.body)!)).toStrictEqual([EVENT_CASES.forgotten_pref])
    /* a dismissal is the same shape */
    const dismissed = renderRecord(stateRecord(EVENT_CASES.dismissed_rule, BY)!)
    expect(Object.keys(JSON.parse(fenceOf(dismissed.body)))).toEqual(['_mew'])
  })

  it('this build still reads an rc1 pref page', () => {
    const p = PREF_CASES.ordering
    expect(parsePrefBody(prefPage(p).body!)).toStrictEqual(p)
    const { out, warns } = warnsOf(prefPage(p).body!)
    expect(out).toBeNull()
    expect(warns.map(([c]) => c)).toEqual(['record/no-envelope'])
  })

  it('senses pages stay byte-for-byte what rc1 wrote while the switch is off', () => {
    const p: PrefPayload = {
      kind: 'time-default',
      match: 'gym',
      value: 'starts 07:00',
      stated: ' gym is always 7am ',
    }
    expect(prefPage(p)).toStrictEqual({
      slug: 'pref/time-default-gym',
      type: 'pref',
      tags: ['mew', 'preference', 'time-default'],
      body:
        'gym → starts 07:00\n\nstated: "gym is always 7am"\n\n```json\n' +
        '{"kind":"time-default","match":"gym","value":"starts 07:00","stated":" gym is always 7am "}' +
        '\n```\n',
    })
    expect(forgottenPrefPage(p)).toStrictEqual({
      slug: 'pref/time-default-gym',
      type: 'pref',
      tags: ['mew', 'forgotten-preference', 'time-default'],
      body: 'gym — let go of this rule; MEW no longer applies it.\n',
    })
    expect(
      learnedRulePage({ match: 'The deck!', durationMin: 90, attention: 'background' })
    ).toStrictEqual({
      slug: 'rule/the-deck',
      type: 'pref',
      tags: ['mew', 'learned', 'rule'],
      body:
        'The deck! → 90m · background\n\nlearned from what you repeatedly do, confirmed by you\n\n```json\n' +
        '{"match":"The deck!","durationMin":90,"attention":"background"}\n```\n',
    })
  })
})

describe('records: the hash', () => {
  it('whitespace edits keep the hash', () => {
    for (const row of [EVENT_CASES.preference, EVENT_CASES.learned_rule, EVENT_CASES.completed]) {
      const page = renderRecord(recordOf(row, BY)!)
      const fence = fenceOf(page.body)
      expect(recordHash(page.body)).toBe(page.hash)
      const swap = (next: string) => page.body.replace(fence, () => next)
      /* compacted, re-indented, CRLF line ends, keys reordered */
      const compact = swap(JSON.stringify(JSON.parse(fence)))
      const wide = swap(JSON.stringify(JSON.parse(fence), null, 4)).replace(/\n/g, '\r\n')
      const reordered = swap(
        JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(fence)).reverse()), null, 1)
      )
      /* the readable lines reworded by a person */
      const reworded = `${page.body.split('\n')[0]} (edited by hand)\n\nmore notes\n${page.body}`
      for (const body of [compact, wide, reordered, reworded])
        expect(recordHash(body)).toBe(page.hash)
      expect(parseRecord(wide)).toStrictEqual(parseRecord(page.body))
    }
  })

  it('a changed value changes the hash', () => {
    const page = renderRecord(recordOf(EVENT_CASES.preference, BY)!)
    const edited = page.body.replace('"value": "7:00"', '"value": "7:30"')
    expect(edited).not.toBe(page.body)
    expect(recordHash(edited)).not.toBe(page.hash)
    expect(recordHash('no fence')).toBeNull()
  })

  it('the hash is over canonical JSON', () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: null }], u: undefined })).toBe(
      '{"a":[{"c":null,"d":2}],"b":1}'
    )
  })
})

describe('records: broken pages', () => {
  const good = renderRecord(recordOf(EVENT_CASES.preference, BY)!).body
  const fence = fenceOf(good)

  it('a broken fence returns null with a named warning', () => {
    const cases: [string, RecordWarning][] = [
      [good.replace(fence, '{"kind": "time-default", "match": '), 'record/broken-fence'],
      [good.replace(/\n```\n$/, '\n'), 'record/broken-fence'],
      ['gym → 7:00, written by hand', 'record/no-fence'],
      [good.replace('"v": 1', '"v": 2'), 'record/newer-version'],
      [good.replace('"status": "active"', '"status": "paused"'), 'record/bad-shape'],
      [good.replace('"match": "gym"', '"match": 7'), 'record/bad-shape'],
      [good.replace(fence, '[1, 2]'), 'record/bad-shape'],
      [good.replace(fence, '{"_mew": {"v": 1, "rec": "mood"}}'), 'record/bad-shape'],
      [
        renderRecord(recordOf(EVENT_CASES.completed, BY)!).body.replace('"id":"e-completed",', ''),
        'record/bad-shape',
      ],
    ]
    for (const [body, code] of cases) {
      const { out, warns } = warnsOf(body)
      expect(out, code).toBeNull()
      expect(
        warns.map(([c]) => c),
        code
      ).toEqual([code])
      expect(warns[0][1].length, code).toBeGreaterThan(0)
    }
  })

  it('backticks, timeline markers and line breaks in a payload cannot break the page', () => {
    const p: PrefPayload = {
      kind: 'fact',
      match: 'notes ```json',
      value: '<!-- timeline -->',
      stated: 'one\n```\n---\n## Timeline\n<!-- timeline -->\n"quoted" \\ back',
    }
    const row = ev('e-hostile', 'preference', { pref: p })
    const { page, back, warns } = roundTrip(stateRecord(row, BY)!)
    expect(warns).toEqual([])
    expect(eventsOf(back!)).toStrictEqual([row])
    const lines = page.body.split('\n')
    /* exactly one fence opener, and no line gbrain would split the page at */
    expect(lines.filter((l) => l.trim() === '```json')).toHaveLength(1)
    for (const l of lines) {
      expect(l.trim()).not.toMatch(/^(<!--\s*timeline\s*-->|---(\s+timeline\s+---)?)$/i)
    }
    expect(rc1ParsePrefBody(page.body)).toMatchObject(p)
  })
})

describe('records: slugs', () => {
  it('match strings that slugify the same get distinct slugs', () => {
    const a = pref({ kind: 'time-default', match: 'Gym!', value: '7:00', stated: 'gym at 7' })
    const b = pref({ kind: 'time-default', match: 'gym?', value: '8:00', stated: 'gym at 8' })
    const c = pref({ kind: 'time-default', match: 'GYM.', value: '9:00', stated: 'gym at 9' })
    expect(prefSlug(a)).toBe(prefSlug(b))

    const held = new Map<string, string>()
    const place = (p: PrefPayload) => {
      const key = stateKey(ev('x', 'preference', { pref: p }))!
      const slug = resolveSlug(prefSlug(p), key, (s) => held.get(s))
      held.set(slug, key)
      return slug
    }
    const sa = place(a)
    const sb = place(b)
    const sc = place(c)
    expect(sa).toBe('pref/time-default-gym')
    expect(sb).toMatch(/^pref\/time-default-gym-[0-9a-f]{6}$/)
    expect(sc).toMatch(/^pref\/time-default-gym-[0-9a-f]{6}$/)
    expect(new Set([sa, sb, sc]).size).toBe(3)
    /* the same rule again keeps its slug, and every device derives the same one */
    expect(place(b)).toBe(sb)
    expect(resolveSlug(prefSlug(b), 'time-default:gym?', (s) => held.get(s))).toBe(sb)
    /* the same rule in another case is the same key, so the same page */
    expect(stateKey(ev('x', 'preference', { pref: { ...a, match: 'GYM!' } }))).toBe(
      'time-default:gym!'
    )

    /* matches with nothing sluggable, and long matches cut at 64, collide too */
    const emojiA = resolveSlug('pref/fact-', 'fact:☕', () => undefined)
    const emojiB = resolveSlug('pref/fact-', 'fact:🍵', (s) =>
      s === emojiA ? 'fact:☕' : undefined
    )
    expect(emojiB).not.toBe(emojiA)
    const long = 'x'.repeat(64)
    expect(ruleSlug(`${long} one`)).toBe(ruleSlug(`${long} two`))
    const r1 = resolveSlug(ruleSlug(`${long} one`), `${long} one`, () => undefined)
    const r2 = resolveSlug(ruleSlug(`${long} two`), `${long} two`, (s) =>
      s === r1 ? `${long} one` : undefined
    )
    expect(r2).not.toBe(r1)

    /* a suffix that is itself taken moves on to another */
    const base = 'pref/time-default-gym'
    const first = resolveSlug(base, 'time-default:gym?', (s) => (s === base ? 'k0' : undefined))
    const second = resolveSlug(base, 'time-default:gym?', (s) =>
      s === base || s === first ? 'k0' : undefined
    )
    expect(second).not.toBe(first)
    expect(second).toMatch(/^pref\/time-default-gym-[0-9a-f]{6}$/)
  })

  it('a suffixed slug renders where it is told to', () => {
    const page = renderRecord(recordOf(EVENT_CASES.preference, BY)!, 'pref/time-default-gym-a1b2c3')
    expect(page.slug).toBe('pref/time-default-gym-a1b2c3')
  })
})

describe('records: values YAML would bend', () => {
  it('date-like and time-like strings (2026-12-29, 7:00) survive unchanged', () => {
    const p = pref({
      kind: 'fact',
      match: '2026-12-29',
      value: '7:00',
      stated: '7:00 on 2026-12-29, yes, on, no, null, 0x1F, 1e3, ~',
      spec: { t: 'anchor', atMin: 420, toleranceMin: 0, until: '2027-01-01', at: '07:00' },
    })
    const row = ev('e-dates', 'preference', { pref: p })
    const { page, back } = roundTrip(stateRecord(row, BY)!)
    expect(eventsOf(back!)).toStrictEqual([row])
    expect(rc1ParsePrefBody(page.body)).toMatchObject(p)
    /* the frontmatter quotes every value, so YAML reads strings */
    const md = recordMarkdown(page)
    expect(md).toContain('title: "2026-12-29 → 7:00"')
    expect(md).toContain('type: "pref"')
    expect(md).toContain('tags: ["mew", "mew-record", "preference", "fact"]')
    expect(page.title).toBe('2026-12-29 → 7:00')

    const rule = ev('e-rule-time', 'learned_rule', { rule: { match: '7:00', durationMin: 30 } })
    expect(eventsOf(roundTrip(stateRecord(rule, BY)!).back!)).toStrictEqual([rule])
    const day = ev('e-day', 'completed', { title: '2026-12-29', startMin: 420, plannedMin: 30 })
    expect(eventsOf(roundTrip(recordOf(day, BY)!).back!)).toStrictEqual([day])
  })
})
