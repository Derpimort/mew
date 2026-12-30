/* VIEW 4: with the dial hidden the panel carries the dial centre's actions:
   its title opens the block it names, a running block can be let run in the
   background, and one running in the background can be brought back to focus.
   Without them, the panel shows none. */

import { describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { NowPanel } from '../NowPanel'
import type { NowPanelModel } from '../nowPanelModel'

const model: NowPanelModel = {
  kind: 'running',
  blockId: 'work',
  eyebrow: 'NOW · 12:12',
  title: 'Feature work',
  range: '8:20 – 16:45',
  timeLeft: '4h 33m left',
  nextLine: 'Next: Personal time at 16:45',
}

type Props = {
  className?: string
  onClick?: () => void
  'aria-label'?: string
  children?: ReactNode
}

/** Every button in a rendered tree (NowPanel is hook-free, so its element
    tree is its output). */
function buttons(node: ReactNode): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(buttons)
  if (!isValidElement<Props>(node)) return []
  const own = node.type === 'button' ? [node] : []
  return [...own, ...buttons(node.props.children)]
}

describe('the now panel', () => {
  it('the title opens the block it names, and the demote chip lets it run in the background', () => {
    const onOpen = vi.fn()
    const onDemote = vi.fn()
    const found = buttons(NowPanel({ model, onOpen, onDemote }))
    expect(found.map((b) => b.props.className)).toEqual(['focus-now-open', 'focus-now-demote'])
    found[0].props.onClick!()
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onDemote).not.toHaveBeenCalled()
    found[1].props.onClick!()
    expect(onDemote).toHaveBeenCalledTimes(1)
  })

  it('a block let run in the background is offered back to focus by name', () => {
    const onPromote = vi.fn()
    const found = buttons(NowPanel({ model, resume: { title: 'Q3 deck', onPromote } }))
    expect(found.map((b) => b.props.className)).toEqual(['focus-now-resume'])
    expect(found[0].props['aria-label']).toBe('bring Q3 deck back to focus')
    found[0].props.onClick!()
    expect(onPromote).toHaveBeenCalledTimes(1)
  })

  it('without the actions, the panel shows neither button', () => {
    expect(buttons(NowPanel({ model }))).toEqual([])
  })
})
