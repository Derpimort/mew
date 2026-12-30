/* VIEW 5: an option shows the day it would make while the pointer is over it
   or keyboard focus is on it. These suites run with no DOM (the other
   SessionLog suites render to static markup), so the test renders the row
   once and walks its element tree: LogLine and the option components expand
   in place, and the test fires the very handlers a DOM would (pointerenter,
   pointerleave, focus, blur) on the elements they sit on. */

import { afterEach, describe, expect, it } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { LogLine } from '../SessionLog'
import { ScenarioCards } from '../ScenarioPicker'
import { addGhost, previewOf, scenarioPreview, type OptionPreview } from '../../../domain/preview'
import type { ChatMessage, StoredScenario } from '../../../domain/types'
import { clearOptionPreview, getShownPreview } from '../../focus/optionPreview'

const DAY = '2026-06-19'
const at = (h: number, m: number) => new Date(2026, 5, 19, h, m).getTime()
const preview = (title: string, startMin: number): OptionPreview =>
  previewOf(DAY, [addGhost(title, 'work', { dayKey: DAY, startMin, endMin: startMin + 60 })])

/* the components a row is made of that carry an option's handlers; the rest
   (markdown, primitives) stay as elements */
const EXPAND = new Set(['LogLine', 'ChoiceChips', 'NudgeActions', 'ScenarioCards', 'ScenarioCard'])

type Props = Record<string, unknown> & { children?: ReactNode }
type FunctionType = (props: Props) => ReactNode
type MemoType = { $$typeof: symbol; type: FunctionType }

function expand(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(expand)
  if (!isValidElement(node)) return node
  const element = node as ReactElement<Props>
  const type = element.type as unknown
  const inner =
    typeof type === 'function'
      ? (type as FunctionType)
      : typeof type === 'object' && type && (type as MemoType).$$typeof === Symbol.for('react.memo')
        ? (type as MemoType).type
        : null
  if (inner && EXPAND.has(inner.name)) return expand(inner(element.props))
  return { ...element, props: { ...element.props, children: expand(element.props.children) } }
}

/** The row's element tree, rendered once (hooks attach to the probe). */
function tree(node: ReactElement): ReactNode {
  let out: ReactNode = null
  function Probe() {
    out = expand(node)
    return null
  }
  renderToStaticMarkup(<Probe />)
  return out
}

/** Every element in the tree whose props hold `handler`, with its props. */
function withHandler(node: ReactNode, handler: string): Props[] {
  if (Array.isArray(node)) return node.flatMap((child) => withHandler(child, handler))
  if (!isValidElement(node)) return []
  const props = (node as ReactElement<Props>).props
  const own = typeof props[handler] === 'function' ? [props] : []
  return [...own, ...withHandler(props.children, handler)]
}

const fire = (props: Props, handler: string, event: object = {}) =>
  (props[handler] as (event: object) => void)(event)
const mouse = { pointerType: 'mouse' }
const shown = () => getShownPreview()?.preview ?? null

afterEach(() => clearOptionPreview())

const LUNCH = preview('lunch', 12 * 60)
const WALK = preview('walk', 17 * 60)
const OFFER: ChatMessage = {
  id: 'o1',
  role: 'mew',
  body: 'which one?',
  ts: at(9, 5),
  choices: [
    { id: 'c1', label: 'lunch at noon', reply: 'block lunch 12:00', preview: LUNCH },
    { id: 'c2', label: 'a walk at five', reply: 'block walk 17:00', preview: WALK },
  ],
}

describe('VIEW 5: a choice chip shows the day its pick would make', () => {
  it('pointerenter and focus publish the choice preview; pointerleave and blur clear it', () => {
    const [lunch, walk] = withHandler(tree(<LogLine msg={OFFER} />), 'onPointerEnter')
    expect(lunch['aria-label']).toBe('choose lunch at noon')
    expect(walk['aria-label']).toBe('choose a walk at five')

    fire(lunch, 'onPointerEnter', mouse)
    expect(shown()).toBe(LUNCH)
    fire(lunch, 'onPointerLeave')
    expect(shown()).toBeNull()

    fire(walk, 'onFocus')
    expect(shown()).toBe(WALK)
    /* a hover wins while it lasts, and leaving falls back to the focused chip */
    fire(lunch, 'onPointerEnter', mouse)
    expect(shown()).toBe(LUNCH)
    fire(lunch, 'onPointerLeave')
    expect(shown()).toBe(WALK)
    fire(walk, 'onBlur')
    expect(shown()).toBeNull()
  })

  it('a touch acts on its first tap and shows nothing; a tap clears what shows', () => {
    const [lunch] = withHandler(tree(<LogLine msg={OFFER} />), 'onPointerEnter')
    fire(lunch, 'onPointerEnter', { pointerType: 'touch' })
    expect(shown()).toBeNull()
    fire(lunch, 'onFocus')
    expect(shown()).toBe(LUNCH)
    expect(getShownPreview()?.key).toBe('o1:c1')
  })

  it('a spent chip publishes nothing: after a pick, under a newer message, while a turn runs', () => {
    const picked: ChatMessage = {
      ...OFFER,
      choices: OFFER.choices!.map((c) => (c.id === 'c1' ? { ...c, picked: true } : c)),
    }
    for (const row of [
      <LogLine key="picked" msg={picked} />,
      <LogLine key="superseded" msg={OFFER} superseded />,
      <LogLine key="thinking" msg={OFFER} thinking />,
    ]) {
      const rendered = tree(row)
      expect(withHandler(rendered, 'onPointerEnter')).toEqual([])
      expect(withHandler(rendered, 'onFocus')).toEqual([])
    }
    expect(shown()).toBeNull()
  })
})

describe('VIEW 5: a nudge action shows the day its tap would make', () => {
  const NUDGE: ChatMessage = {
    id: 'n1',
    role: 'nudge',
    body: 'a plan for the day',
    ts: at(7, 30),
    nudgeType: 'drift',
    actions: [
      { id: 'use', label: 'Use this day', kind: 'primary', preview: LUNCH },
      { id: 'later', label: 'Later', kind: 'secondary' },
    ],
  }

  it('pointerenter and focus publish the action preview; pointerleave and blur clear it', () => {
    const rendered = tree(<LogLine msg={NUDGE} />)
    /* the action with no preview carries no handlers */
    const [use] = withHandler(rendered, 'onPointerEnter')
    expect(withHandler(rendered, 'onPointerEnter')).toHaveLength(1)
    fire(use, 'onPointerEnter', mouse)
    expect(shown()).toBe(LUNCH)
    fire(use, 'onPointerLeave')
    expect(shown()).toBeNull()
    fire(use, 'onFocus')
    expect(shown()).toBe(LUNCH)
    fire(use, 'onBlur')
    expect(shown()).toBeNull()
  })

  it('a resolved nudge renders no actions, so nothing publishes', () => {
    const rendered = tree(<LogLine msg={{ ...NUDGE, resolved: 'used' }} />)
    expect(withHandler(rendered, 'onPointerEnter')).toEqual([])
    expect(withHandler(rendered, 'onFocus')).toEqual([])
  })
})

describe('VIEW 5: a scenario card shows the week it would make', () => {
  const SCN = (over: Partial<StoredScenario> = {}): StoredScenario => ({
    id: 's1',
    name: 'protected mornings',
    line: 'deep work lands in the morning',
    todayKey: DAY,
    places: [
      { title: 'deck', tag: 'work', dayOffset: 0, startMin: 540, durationMin: 120 },
      { title: 'gym', tag: 'private', dayOffset: 1, startMin: 1080, durationMin: 60 },
    ],
    dayLoad: {},
    ...over,
  })
  const PICKER = (scenarios: StoredScenario[]): ChatMessage => ({
    id: 'p1',
    role: 'mew',
    body: 'two ways',
    ts: at(9, 5),
    scenarios,
  })

  it('the card publishes on pointerenter and its pick on focus; leaving and blur clear it', () => {
    const own = previewOf(DAY, [
      addGhost('deck', 'work', { dayKey: DAY, startMin: 540, endMin: 660 }),
    ])
    const msg = PICKER([SCN({ preview: own }), SCN({ id: 's2', name: 'late starts' })])
    const rendered = tree(<ScenarioCards msg={msg} />)
    const [first, second] = withHandler(rendered, 'onPointerEnter')
    expect(first['aria-label']).toBe('plan option — protected mornings')

    fire(first, 'onPointerEnter', mouse)
    expect(shown()).toBe(own)
    fire(first, 'onPointerLeave')
    expect(shown()).toBeNull()

    /* a card with no preview of its own shows its places as ghosts */
    fire(second, 'onPointerEnter', mouse)
    expect(shown()).toEqual(scenarioPreview(SCN({ id: 's2', name: 'late starts' })))
    fire(second, 'onPointerLeave')

    const [pick] = withHandler(rendered, 'onFocus')
    expect(pick['aria-label']).toBe('pick protected mornings')
    fire(pick, 'onFocus')
    expect(shown()).toBe(own)
    fire(pick, 'onBlur')
    expect(shown()).toBeNull()
  })

  it('a spent picker publishes nothing: after a pick, under a newer message, while a turn runs', () => {
    for (const row of [
      <ScenarioCards key="picked" msg={PICKER([SCN({ picked: true }), SCN({ id: 's2' })])} />,
      <ScenarioCards key="superseded" msg={PICKER([SCN()])} superseded />,
      <ScenarioCards key="thinking" msg={PICKER([SCN()])} thinking />,
    ]) {
      const rendered = tree(row)
      expect(withHandler(rendered, 'onPointerEnter')).toEqual([])
      expect(withHandler(rendered, 'onFocus')).toEqual([])
    }
  })
})
