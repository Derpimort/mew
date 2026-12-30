/* Task 194 (SEC, the keys law): "use it as my key" on a held line opens
   Settings with the key filled in where it belongs, for the provider its shape
   names: the key setup's "Paste & test" step for Anthropic or OpenAI, and the
   serve key row for a brain. The owner tests and saves it there; nothing is
   saved by the tap. Where the serve key row is not shown (the brain off, or
   the built-in one), the brain row says where the key goes and that it waits
   until a reload. The store's side is state/__tests__/keys-held-194.test.ts.
   Keys are built at run time from parts, so no literal key shape sits in the
   repo for a secret scanner to stop a push. */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../../../domain/types'
import { useMew } from '../../../state/store'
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
const WAITS =
  "Your brain's serve key goes here once serve mode is on; the key waits here until you reload."

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')

function settingsWith(
  keyOffer: { provider: 'anthropic' | 'openai' | 'brain'; key: string } | null,
  settings: Partial<Settings> = {}
) {
  useMew.setState({ keyOffer, settings: { ...DEFAULT_SETTINGS, ...settings } })
  return renderToStaticMarkup(<SettingsPage />)
}

afterEach(() => {
  useMew.setState({ keyOffer: null, settings: DEFAULT_SETTINGS })
})

describe('task 194: "use it as my key" opens Settings with the key filled in', () => {
  it.each([
    ['anthropic', ANTHROPIC, 'Anthropic API key'],
    ['openai', OPENAI, 'OpenAI API key'],
  ] as const)(
    'for %s: the key setup opens at "Paste & test" with the key in its field, for the owner to test',
    (provider, key, field) => {
      const html = settingsWith({ provider, key })
      expect(text(html)).toContain('Paste & test')
      const input = html.match(new RegExp(`<input[^>]*aria-label="${field}"[^>]*>`))?.[0]
      expect(input).toBeDefined()
      expect(input).toContain(`value="${key}"`)
    }
  )

  it('for a brain with serve mode on: the serve key row opens with the key in its field', () => {
    const html = settingsWith(
      { provider: 'brain', key: BRAIN },
      { brainEnabled: true, brainMode: 'endpoint' }
    )
    const input = html.match(/<input[^>]*placeholder="serve API key"[^>]*>/)?.[0]
    expect(input).toBeDefined()
    expect(input).toContain(`value="${BRAIN}"`)
    expect(text(html)).not.toContain(WAITS)
  })

  it('for a brain with serve mode off: the brain row says where the key goes, and that it waits', () => {
    const html = settingsWith({ provider: 'brain', key: BRAIN })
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
