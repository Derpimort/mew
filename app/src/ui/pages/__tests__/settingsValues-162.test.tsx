/* task 162: two of Settings' values read as the rest do.
   (2) The Model picker showed "Claude Sonnet 5 · cheap & capal": a 240 px cap
       cut its label. Settings' own picker takes its longest label's width; its
       row puts it on a line of its own when the card is narrower.
   (4) The Serve key value, "no key (local serve)", read in the row's larger
       plain font: it is a key field drawn as a <button>, and the app's
       `.stl button` reset outranks a lone .keyfield.
   The look itself, at 1280x720 and 1440x900 in both themes, is shot by
   shoot-desktop.mjs (its task 162 step), which also measures both in the
   browser, with the two "reload MEW" buttons of the Privacy & model card. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../../domain/types'
import { useMew } from '../../../state/store'
import { SettingsPage } from '../SettingsPage'

/* as settingsSwitchNames.test.tsx: the server render takes the client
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
vi.mock('../../../adapters/desktop', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../adapters/desktop')>()
  return { ...real, isTauri: () => true }
})

const UI = fileURLToPath(new URL('../..', import.meta.url))
const PRIMITIVES = readFileSync(`${UI}/primitives/primitives.css`, 'utf8')
const TOKENS = readFileSync(`${UI}/tokens.css`, 'utf8')

/** The declarations of the rule whose selector is exactly `selector`, at a line's start. */
function rule(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const body = new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(css)?.[1]
  expect(body, `a rule for ${selector}`).toBeDefined()
  const out: Record<string, string> = {}
  for (const line of (body ?? '').split(';')) {
    const at = line.indexOf(':')
    if (at < 0) continue
    const prop = line
      .slice(0, at)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim()
    if (prop) out[prop] = line.slice(at + 1).trim()
  }
  return out
}

/** The opening tag of the element whose text comes right after it. */
function tagBefore(html: string, text: string): string {
  const at = html.indexOf(text)
  expect(at, `(precondition) "${text}" is on the page`).toBeGreaterThan(-1)
  return html.slice(html.lastIndexOf('<', at), at)
}

afterEach(() => {
  useMew.setState({ settings: { ...DEFAULT_SETTINGS } })
})

describe("task 162: Settings' values read as the rest do", () => {
  it("(2) the Model picker takes its longest label's width, never past its row", () => {
    useMew.setState({ settings: { ...DEFAULT_SETTINGS } })
    const html = renderToStaticMarkup(<SettingsPage />)
    const at = html.indexOf('Claude Sonnet 5 · cheap &amp; capable')
    expect(at, '(precondition) the Model row offers Claude Sonnet 5').toBeGreaterThan(-1)
    const select = html.slice(html.lastIndexOf('<select', at), at)
    expect(select, "Settings' picker carries the whole-label modifier").toMatch(
      /class="modelsel modelsel-whole"/
    )
    expect(rule(PRIMITIVES, '.modelsel.modelsel-whole')['max-width'], 'never past its row').toBe(
      '100%'
    )
    /* the plan cards' pickers are a lone .modelsel: they keep the cap */
    expect(rule(PRIMITIVES, '.modelsel')['max-width']).toBe('240px')
  })

  it("(4) a key field drawn as a button keeps the field's own font, colour, box and padding", () => {
    useMew.setState({
      settings: { ...DEFAULT_SETTINGS, brainEnabled: true, brainMode: 'endpoint', brainToken: '' },
    })
    const html = renderToStaticMarkup(<SettingsPage />)
    expect(
      tagBefore(html, 'no key (local serve)'),
      '(precondition) the Serve key value is a key field drawn as a button'
    ).toMatch(/^<button type="button" class="keyfield">$/)

    /* what the reset takes from every button in the app */
    const reset = rule(TOKENS, '.stl button')
    expect(Object.keys(reset), '(precondition) the reset as this row reads it').toEqual(
      expect.arrayContaining(['font', 'color', 'background', 'border', 'padding'])
    )
    const field = rule(PRIMITIVES, '.keyfield')
    const asButton = rule(PRIMITIVES, '.stl button.keyfield')
    for (const prop of ['font-family', 'font-size', 'color', 'background', 'border', 'padding'])
      expect(asButton[prop], `${prop} as .keyfield has it`).toBe(field[prop])
  })
})
