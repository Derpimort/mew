/* Task 79 round 2 (R3): a nudge card reads in lower case, the terminal look,
   apart from what names something exactly. A path keeps its case (on a
   case-sensitive disk documents/mew is not the folder), and so does the
   product's name. */

import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { cardCase } from '../cardCase'
import { LogLine } from '../SessionLog'
import type { ChatMessage } from '../../../domain/types'

describe('cardCase', () => {
  it('lowers the words and keeps a path and the product name as written', () => {
    expect(
      cardCase(
        'Your latest changes are held in this window. Everything from this window is safe in Documents/MEW/mew-backup-2026-07-22-3.json, written just now.'
      )
    ).toBe(
      'your latest changes are held in this window. everything from this window is safe in Documents/MEW/mew-backup-2026-07-22-3.json, written just now.'
    )
    expect(cardCase('Keep MEW open, or download a copy now.')).toBe(
      'keep MEW open, or download a copy now.'
    )
    expect(cardCase('Older chat stays in your dated backups in Documents/MEW.')).toBe(
      'older chat stays in your dated backups in Documents/MEW.'
    )
  })

  it('lowers everything else as before: a word holding MEW, a fraction, a dash', () => {
    expect(cardCase("That's a mew — Two today. MEWS and Mewing")).toBe(
      "that's a mew — two today. mews and mewing"
    )
    expect(cardCase('Spec Review 1/2 at 9:30')).toBe('spec review 1/2 at 9:30')
  })
})

describe('a nudge card keeps the case of a path and the product name', () => {
  const STORAGE: ChatMessage = {
    id: 's1',
    role: 'nudge',
    body: 'Your latest changes are held in this window, and I keep writing them to this device every half minute. Everything from this window is safe in Documents/MEW/mew-backup.json, written just now.',
    ts: new Date(2026, 6, 22, 9, 40).getTime(),
    nudgeType: 'storage',
    nudgeLabel: 'saving',
    actions: [{ id: 'reload', label: 'reload MEW', kind: 'primary' }],
  }

  it('the body and the tap', () => {
    const html = renderToStaticMarkup(<LogLine msg={STORAGE} />)
    expect(html).toContain('safe in Documents/MEW/mew-backup.json, written just now.')
    expect(html).toContain('your latest changes are held in this window')
    expect(html).toContain('>reload MEW<')
    expect(html).not.toContain('documents/mew')
  })

  it('the line once it is resolved', () => {
    const html = renderToStaticMarkup(
      <LogLine msg={{ ...STORAGE, resolved: 'Keep MEW open' } as ChatMessage} />
    )
    expect(html).toContain('✓ keep MEW open')
  })
})
