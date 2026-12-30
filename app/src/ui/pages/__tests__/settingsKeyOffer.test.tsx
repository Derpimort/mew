/* Task 194 (SEC, the keys law): "use it as my key" on a held line opens
   Settings with the key filled in where it belongs, for the provider its shape
   names: the key setup's "Paste & test" step for Anthropic or OpenAI, and the
   serve key row for a brain. The owner tests and saves it there; nothing is
   saved by the tap. Where the serve key row is not shown (the brain off, or
   the built-in one), the brain row says where the key goes and that it waits
   until a reload. The store's side is state/__tests__/keys-held-194.test.ts.

   Review Y1-Y3 (headless: the fields are plain functions of their props, so
   a row calls one and drives its handlers, as OpenFailed.test.tsx does): the
   waiting line names what Settings shows; an offered key is a draft until
   its field's own save act (Enter or "save" for the serve key, a passing
   test in the key setup); Escape, leaving the field and closing the setup
   keep the key that is stored, and a decline writes no blank.
   Keys are built at run time from parts, so no literal key shape sits in the
   repo for a secret scanner to stop a push. */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../../../domain/types'
import { useMew } from '../../../state/store'
import { OfferedKeySetup, OfferedServeKey } from '../../components/KeyOfferFields'
import { BRAIN_KEY_WAITS, saveOfferedServeKey } from '../../components/keyOffer'
import { SettingsPage } from '../SettingsPage'

/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

/* as settingsRestoreWait.test.tsx: the server render takes the client
   snapshot, and the store's hook reads the live state */
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useSyncExternalStore: <T,>(
      subscribe: Parameters<typeof react.useSyncExternalStore<T>>[0],
      getSnapshot: () => T
    ) => react.useSyncExternalStore(subscribe, getSnapshot, getSnapshot),
  }
})
vi.mock('../../../state/store', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../state/store')>()
  const live = <T,>(selector: (state: ReturnType<typeof real.useMew.getState>) => T) =>
    selector(real.useMew.getState())
  return { ...real, useMew: Object.assign(live, real.useMew) }
})

const ANTHROPIC = ['sk', 'ant', 'api03', 'Q7xr2Lm9'.repeat(6)].join('-')
const OPENAI = ['sk', 'proj', 'a1B2c3D4'.repeat(5)].join('-')
const BRAIN = ['gbrain', '9f3c1e7a'.repeat(4)].join('_')
const WAITS = BRAIN_KEY_WAITS

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')

function settingsWith(keyOffer: string | null, settings: Partial<Settings> = {}) {
  useMew.setState({ keyOffer, settings: { ...DEFAULT_SETTINGS, ...settings } })
  return renderToStaticMarkup(<SettingsPage />)
}

const realUpdate = useMew.getState().updateSettings
afterEach(() => {
  useMew.setState({ keyOffer: null, settings: DEFAULT_SETTINGS, updateSettings: realUpdate })
})

/* a React element's tree, walked without rendering: the field's own elements */
type El = { type: unknown; props: Record<string, unknown> }
const isEl = (x: unknown): x is El => !!x && typeof x === 'object' && 'props' in x
const walk = (x: unknown): El[] => (isEl(x) ? [x, ...[x.props.children].flat().flatMap(walk)] : [])
const call = (el: El | undefined, handler: string, ...args: unknown[]) =>
  (el?.props[handler] as ((...a: unknown[]) => void) | undefined)?.(...args)
/* a submit event whose form holds the field's draft */
const submitOf = (draft: string) => ({
  preventDefault: () => {},
  currentTarget: { elements: { namedItem: () => ({ value: draft }) } },
})

describe('task 194: "use it as my key" opens Settings with the key filled in', () => {
  it.each([
    ['anthropic', ANTHROPIC, 'Anthropic API key'],
    ['openai', OPENAI, 'OpenAI API key'],
  ] as const)(
    'for %s: the key setup opens at "Paste & test" with the key in its field, for the owner to test',
    (_provider, key, field) => {
      const html = settingsWith(key)
      expect(text(html)).toContain('Paste & test')
      const input = html.match(new RegExp(`<input[^>]*aria-label="${field}"[^>]*>`))?.[0]
      expect(input).toBeDefined()
      expect(input).toContain(`value="${key}"`)
    }
  )

  it('for a brain with serve mode on: the serve key row opens with the key in its field', () => {
    const html = settingsWith(BRAIN, { brainEnabled: true, brainMode: 'endpoint' })
    const input = html.match(/<input[^>]*placeholder="serve API key"[^>]*>/)?.[0]
    expect(input).toBeDefined()
    expect(input).toContain(`value="${BRAIN}"`)
    expect(text(html)).not.toContain(WAITS)
  })

  it('for a brain with serve mode off: the brain row says where the key goes, and that it waits', () => {
    const html = settingsWith(BRAIN)
    expect(text(html)).toContain(WAITS)
    expect(WAITS).not.toMatch(NEGATION)
    expect(html).not.toContain(BRAIN)
  })

  it('with no key offered: none of these', () => {
    const html = settingsWith(null)
    expect(text(html)).not.toContain('Paste & test')
    expect(text(html)).not.toContain(WAITS)
  })
})

describe('task 194 review Y1: the waiting line names what Settings shows', () => {
  it('names the Serve key row and the Brain row with its My gbrain and Supabase modes, each on screen', () => {
    for (const name of ['Serve key', 'Brain', 'My gbrain', 'Supabase'])
      expect(BRAIN_KEY_WAITS, name).toContain(name)
    expect(BRAIN_KEY_WAITS).not.toMatch(/serve mode/i)
    expect(BRAIN_KEY_WAITS).not.toMatch(NEGATION)
    /* each name is one Settings shows */
    const html = text(settingsWith(null, { brainEnabled: true, brainMode: 'endpoint' }))
    for (const name of ['Serve key', 'Brain', 'My gbrain', 'Supabase'])
      expect(html, name).toContain(name)
  })
})

describe('task 194 review Y2: an offered serve key is a draft until its field saves it', () => {
  const updateSettings = vi.fn()
  beforeEach(() => {
    updateSettings.mockClear()
    useMew.setState({ keyOffer: BRAIN, updateSettings })
  })
  const field = () => OfferedServeKey({ offered: BRAIN }) as unknown as El
  const input = () => walk(field()).find((e) => e.type === 'input')

  it('the field opens with the offered key as its draft', () => {
    expect(input()?.props.defaultValue).toBe(BRAIN)
  })

  it('Escape keeps the stored key, and the offer settles', () => {
    call(input(), 'onKeyDown', { key: 'Escape', preventDefault: () => {} })
    expect(updateSettings).not.toHaveBeenCalled()
    expect(useMew.getState().keyOffer).toBeNull()
  })

  it('leaving the field (a blur, as closing Settings or leaving the page brings) writes nothing, and the draft waits', () => {
    call(input(), 'onBlur', { target: { value: BRAIN }, currentTarget: { value: BRAIN } })
    expect(updateSettings).not.toHaveBeenCalled()
    expect(useMew.getState().keyOffer).toBe(BRAIN)
  })

  it('the field’s own save act (Enter, or its save button) saves the draft, and the offer settles', () => {
    const form = field()
    expect(form.type).toBe('form')
    expect(walk(form).some((e) => e.props.type === 'submit')).toBe(true)
    call(form, 'onSubmit', submitOf(BRAIN))
    expect(updateSettings).toHaveBeenCalledTimes(1)
    expect(updateSettings).toHaveBeenCalledWith({ brainToken: BRAIN })
    expect(useMew.getState().keyOffer).toBeNull()
  })

  it('a blank draft saved is a decline: the stored key stays, and the offer settles', () => {
    saveOfferedServeKey('   ')
    expect(updateSettings).not.toHaveBeenCalled()
    expect(useMew.getState().keyOffer).toBeNull()
  })
})

describe('task 194 review Y3: the key setup offer’s onDone and onClose', () => {
  const updateSettings = vi.fn()
  beforeEach(() => updateSettings.mockClear())
  const setupFor = (key: string) => {
    useMew.setState({ keyOffer: key, updateSettings })
    return OfferedKeySetup({ offer: key, settings: DEFAULT_SETTINGS }) as unknown as El | null
  }

  it.each([
    ['anthropic', ANTHROPIC, { anthropicKey: ANTHROPIC }],
    ['openai', OPENAI, { openaiKey: OPENAI }],
  ] as const)(
    '%s: onDone (a passing test) saves the tested key in its own field, and the offer settles',
    (provider, key, saved) => {
      const setup = setupFor(key)!
      expect(setup.props).toMatchObject({ provider, initialStep: 2, initialKey: key })
      call(setup, 'onDone', key)
      expect(updateSettings).toHaveBeenCalledTimes(1)
      expect(updateSettings).toHaveBeenCalledWith(saved)
      expect(useMew.getState().keyOffer).toBeNull()
    }
  )

  it.each([
    ['anthropic', ANTHROPIC],
    ['openai', OPENAI],
  ] as const)(
    '%s: onClose (Escape, the close button, a tap outside) keeps the stored key, and the offer settles',
    (_provider, key) => {
      call(setupFor(key)!, 'onClose')
      expect(updateSettings).not.toHaveBeenCalled()
      expect(useMew.getState().keyOffer).toBeNull()
    }
  )

  it('a brain key opens no key setup: it goes to the serve key row', () => {
    expect(setupFor(BRAIN)).toBeNull()
  })
})
