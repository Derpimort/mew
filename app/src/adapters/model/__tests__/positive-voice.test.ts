/* PLANNER slice 0: the positive-voice ratchet.

   The owner's rule for every string the model reads: say what to do and why.
   A prompt full of "never" and "don't" teaches by fence posts; the model does
   better with the path itself. Slice 7 brings these counts to zero. Until then
   each PLANNER slice rewrites the lines it touches, and this test makes the
   counts a ratchet: they can fall, and a change that raises one fails here,
   naming which and by how much.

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

/** Today's counts. They only come down. */
const CEILING = { voice: 70, tools: 47, contextNotes: 6 } as const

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
  const tools = Math.max(
    ...(['auto', 'always', 'off'] as const).map((mode) =>
      negations(descriptions(mewTools(mode)).join('\n'))
    )
  )
  const counts = {
    voice: negations(MEW_VOICE),
    tools,
    contextNotes: negations(contextNoteTexts().join('\n')),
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
        (k) => `${k}: ${counts[k]} negations, ceiling ${CEILING[k]} (+${counts[k] - CEILING[k]})`
      )
    expect(over).toEqual([])
  })
})
