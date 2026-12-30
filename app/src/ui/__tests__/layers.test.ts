/* The layer rules (task 91), without a browser: which layer Escape closes, where
   Tab goes at a dialog's edges, and where focus goes after an act takes an item
   away. The browser side (inert, the focus moves themselves) is proven by keys
   only in e2e/keys-focus.spec.ts. */

import { describe, expect, it } from 'vitest'
import { escapeTarget, neighbourOf, openAt, trapStep, type LayerLike } from '../layers'

const el = (name: string) => ({ name }) as unknown as Element
const inDock = el('dock button')
const onBlock = el('week block')
const inChat = el('chat input')
const inEditor = el('editor input')

const layer = (
  name: string,
  modal: boolean,
  holds: Element[] = []
): LayerLike & { name: string } => ({
  name,
  modal,
  holds: (e) => holds.includes(e),
})

describe('escapeTarget: Escape closes the top layer only', () => {
  const settings = layer('settings', false, [inEditor, inChat, inDock, onBlock])
  const editor = layer('editor', false, [inEditor])
  const dock = layer('dock', false, [inDock, onBlock])
  const dialog = layer('dialog', true)

  it('with nothing open it closes nothing, so the key goes on to the page', () => {
    expect(escapeTarget([], inChat)).toBeNull()
  })

  it('a dialog on top answers wherever focus is', () => {
    expect(escapeTarget([dock, dialog], inDock)?.name).toBe('dialog')
    expect(escapeTarget([dock, dialog], inChat)?.name).toBe('dialog')
  })

  it('an editor over Settings: the editor closes first, then Settings', () => {
    expect(escapeTarget([settings, editor], inEditor)?.name).toBe('editor')
    expect(escapeTarget([settings], inEditor)?.name).toBe('settings')
  })

  it('a pinned layer answers when focus is inside it or on what it belongs to', () => {
    expect(escapeTarget([dock], inDock)?.name).toBe('dock')
    expect(escapeTarget([dock], onBlock)?.name).toBe('dock')
  })

  it('a pinned layer leaves the key alone when focus is elsewhere (the chat stops its turn)', () => {
    expect(escapeTarget([dock], inChat)).toBeNull()
  })

  it('a lower layer that holds focus answers when the one above it does not', () => {
    expect(escapeTarget([dock, editor], onBlock)?.name).toBe('dock')
  })

  it('with focus nowhere, the top layer closes', () => {
    expect(escapeTarget([dock, editor], null)?.name).toBe('editor')
  })
})

describe('trapStep: Tab wraps inside a dialog', () => {
  const stops = ['skip', 'back', 'next']

  it('Tab on the last stop wraps to the first, Shift+Tab on the first to the last', () => {
    expect(trapStep(stops, 'next', false)).toBe('skip')
    expect(trapStep(stops, 'skip', true)).toBe('next')
  })

  it('between the ends the browser moves on its own', () => {
    expect(trapStep(stops, 'back', false)).toBeNull()
    expect(trapStep(stops, 'back', true)).toBeNull()
  })

  it('from outside the dialog, Tab comes in at the first stop and Shift+Tab at the last', () => {
    expect(trapStep(stops, null, false)).toBe('skip')
    expect(trapStep(stops, null, true)).toBe('next')
    expect(trapStep(stops, 'behind', false)).toBe('skip')
  })

  it('a dialog with no stop gives nothing to move to', () => {
    expect(trapStep([], null, false)).toBeNull()
  })
})

describe('neighbourOf: after an act, focus goes to a place that still exists', () => {
  it('the item itself while it is still there (held, moved, done)', () => {
    expect(neighbourOf(['a', 'b', 'c'], 'b', ['a', 'c', 'b'])).toBe('b')
  })

  it('removed: the next one after it', () => {
    expect(neighbourOf(['a', 'b', 'c'], 'b', ['a', 'c'])).toBe('c')
  })

  it('removed last: the one before it', () => {
    expect(neighbourOf(['a', 'b', 'c'], 'c', ['a', 'b'])).toBe('b')
  })

  it('its neighbours went too: the nearest that is left', () => {
    expect(neighbourOf(['a', 'b', 'c', 'd'], 'b', ['a', 'd'])).toBe('d')
    expect(neighbourOf(['a', 'b', 'c', 'd'], 'd', ['a'])).toBe('a')
  })

  it('never seen before: the first that is left; nothing left: null', () => {
    expect(neighbourOf(['a'], 'x', ['b', 'c'])).toBe('b')
    expect(neighbourOf(['a'], 'a', [])).toBeNull()
  })
})

/* a child's effects run before its parent's: Settings opens after the key
   offer's field (or its key setup dialog) it mounts with */
describe('openAt: a layer that opens around open ones goes under them', () => {
  const field = layer('key offer field', false)
  const setup = layer('key setup', true)
  const dock = layer('dock', false)

  it('a layer opens on top of what it does not hold', () => {
    expect(openAt([dock], () => false)).toBe(1)
    expect(openAt([], () => true)).toBe(0)
  })

  it('it goes under the open layers at the top that sit inside it or are dialogs, so Escape reaches them first', () => {
    const stack = [dock, field, setup]
    const at = openAt(stack, (l) => l === field || l === setup)
    expect(at).toBe(1)
    const settings = layer('settings', false, [el('serve key field')])
    const after = [...stack]
    after.splice(at, 0, settings)
    expect(after.map((l) => l.name)).toEqual(['dock', 'settings', 'key offer field', 'key setup'])
  })

  it('only the run at the top: a layer under one it does not hold stays where it is', () => {
    expect(openAt([field, dock], (l) => l === field)).toBe(2)
  })
})
