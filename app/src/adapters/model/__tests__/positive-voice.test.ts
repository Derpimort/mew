/* PLANNER slice 0: the positive-voice ratchet, at zero since slice 7.

   The owner's rule for every string the model reads: say what to do and why.
   A prompt full of "never" and "don't" teaches by fence posts; the model does
   better with the path itself. Slice 7 brought every count to zero, so a new
   negation in what the model reads fails here, naming the group, the count
   and the words.

   THE ONE ALLOWANCE: quoted user speech. MEW_VOICE and the tool descriptions
   quote what a user says ("no, put it back") so the model recognises it; the
   user's words stay the user's. Each allowed phrase is listed below, quotes
   included, and must still appear where it is quoted, so the list cannot
   outlive its text.

   WHAT IS COUNTED, and only what the model reads:
   - MEW_VOICE, the system prompt, as the string it is at runtime.
   - Every `description` in the advertised tool registry, tool-level and
     parameter-level, as the strings a provider is handed (mewTools), under
     every planMode gear.
   - The context notes: the string and template text inside contextBlock, read
     from the source with the TypeScript AST, so the comments beside them (which
     the model never sees) stay out of the count. The lane design measured this
     row as 8 by reading the source range; 2 of those 8 sit in a comment, so the
     model-facing number, and the ceiling, is 6.

   LOWERING A CEILING: when a slice rewrites lines and a count drops, set the
   ceiling to the new count in the same PR, so the floor follows the work. */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { MEW_VOICE } from '../types'
import { mewTools } from '../tools'

/** The lane design's regex (section 1.9), case-insensitive. */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/gi
const negations = (text: string) => (text.match(NEGATION) ?? []).length

/** Every count is zero (PLANNER slice 7). */
const CEILING = { voice: 0, tools: 0, contextNotes: 0 } as const

/** Quoted user speech, the only allowed source of negation: each phrase is
    the user's own words, quotes included. */
const USER_SPEECH = [
  '"no, put it back"',
  '"order lunch is an errand, not the meal"',
  /* task 298: the words that ask to open a finished block again */
  '"it\'s not done"',
] as const
const withoutUserSpeech = (text: string) =>
  USER_SPEECH.reduce((t, phrase) => t.split(phrase).join('"…"'), text)

/** every `description` string in a tool registry, at any depth */
function descriptions(o: unknown, out: string[] = []): string[] {
  if (Array.isArray(o)) o.forEach((x) => descriptions(x, out))
  else if (o && typeof o === 'object')
    for (const [k, v] of Object.entries(o)) {
      if (k === 'description' && typeof v === 'string') out.push(v)
      else descriptions(v, out)
    }
  return out
}

/** the text of every string and template piece inside contextBlock */
function contextNoteTexts(): string[] {
  const path = fileURLToPath(new URL('../types.ts', import.meta.url))
  const sf = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const texts: string[] = []
  const walk = (n: ts.Node, inside: boolean): void => {
    const here = inside || (ts.isFunctionDeclaration(n) && n.name?.text === 'contextBlock')
    if (
      here &&
      (ts.isStringLiteral(n) ||
        ts.isNoSubstitutionTemplateLiteral(n) ||
        ts.isTemplateHead(n) ||
        ts.isTemplateMiddle(n) ||
        ts.isTemplateTail(n))
    )
      texts.push(n.text)
    n.forEachChild((c) => walk(c, here))
  }
  walk(sf, false)
  return texts
}

describe('PLANNER slice 0 — the positive-voice ratchet', () => {
  const toolText = (['auto', 'always', 'off'] as const).map((mode) =>
    withoutUserSpeech(descriptions(mewTools(mode)).join('\n'))
  )
  const texts = {
    voice: withoutUserSpeech(MEW_VOICE),
    tools: toolText.reduce((a, b) => (negations(b) > negations(a) ? b : a)),
    contextNotes: withoutUserSpeech(contextNoteTexts().join('\n')),
  }
  const counts = {
    voice: negations(texts.voice),
    tools: negations(texts.tools),
    contextNotes: negations(texts.contextNotes),
  }

  it('reads what the model reads (the readers found their text)', () => {
    /* anti-vacuous: an empty read would count zero and pass every ceiling */
    expect(MEW_VOICE.split('\n').length).toBeGreaterThan(50)
    expect(descriptions(mewTools('auto')).length).toBeGreaterThan(100)
    expect(contextNoteTexts().length).toBeGreaterThan(20)
  })

  it('no count rises above its ceiling', () => {
    // the three numbers, printed on every run so a drop is easy to bank
    console.info(
      `positive-voice: MEW_VOICE ${counts.voice}/${CEILING.voice} · tool descriptions ${counts.tools}/${CEILING.tools} · context notes ${counts.contextNotes}/${CEILING.contextNotes}`
    )
    const over = (Object.keys(CEILING) as (keyof typeof CEILING)[])
      .filter((k) => counts[k] > CEILING[k])
      .map(
        (k) =>
          `${k}: ${counts[k]} negations, ceiling ${CEILING[k]} (+${counts[k] - CEILING[k]}): ${(texts[k].match(NEGATION) ?? []).join(', ')}`
      )
    expect(over).toEqual([])
  })

  it('each allowed phrase is quoted user speech that still appears', () => {
    const everything = [MEW_VOICE, ...descriptions(mewTools('auto'))].join('\n')
    for (const phrase of USER_SPEECH) {
      expect(phrase.startsWith('"') && phrase.endsWith('"')).toBe(true)
      expect(everything.includes(phrase), phrase).toBe(true)
    }
    /* and the allowance is what keeps them: the raw text still counts them */
    expect(negations(MEW_VOICE)).toBeGreaterThan(0)
  })
})
