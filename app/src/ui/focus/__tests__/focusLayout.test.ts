import { describe, expect, it } from 'vitest'
import { focusModeOverride, focusScaleOverride, resolveFocusLayout } from '../focusLayout'

type Shows = 'dial + panel + list' | 'panel + list' | 'panel' | 'panel strip'
const shows = (layout: ReturnType<typeof resolveFocusLayout>): Shows =>
  layout.mode === 'dial'
    ? 'dial + panel + list'
    : layout.mode === 'list'
      ? 'panel + list'
      : layout.minimised
        ? 'panel strip'
        : 'panel'

describe('Focus view layout', () => {
  /* stage width x height (the window minus the chat column) x the owner's choice */
  it.each([
    // the five proof viewports, on auto
    [1468, 1080, 'auto', 'dial + panel + list', 'side'], // wide 1920x1080
    [988, 900, 'auto', 'dial + panel + list', 'stack'], // laptop 1440x900
    [508, 1080, 'auto', 'panel + list', 'stack'], // half screen 960x1080
    [800, 600, 'auto', 'panel + list', 'stack'], // narrow 800x600, chat folded
    [520, 360, 'auto', 'panel strip', 'stack'], // minimised
    // auto thresholds, both sides of each
    [1200, 900, 'auto', 'dial + panel + list', 'side'],
    [1199, 900, 'auto', 'dial + panel + list', 'stack'],
    [600, 680, 'auto', 'dial + panel + list', 'stack'],
    [599, 680, 'auto', 'panel + list', 'stack'],
    [600, 679, 'auto', 'panel + list', 'stack'],
    [988, 421, 'auto', 'panel + list', 'stack'],
    [988, 420, 'auto', 'panel strip', 'stack'],
    [520, 520, 'auto', 'panel strip', 'stack'],
    [521, 520, 'auto', 'panel + list', 'stack'],
    [520, 521, 'auto', 'panel + list', 'stack'],
    // an explicit choice wins over auto at any size
    [1468, 1080, 'list', 'panel + list', 'stack'],
    [1468, 1080, 'panel', 'panel', 'stack'],
    [1468, 400, 'panel', 'panel strip', 'stack'],
    [520, 360, 'list', 'panel + list', 'stack'],
    [1468, 1080, 'dial', 'dial + panel + list', 'side'],
    // an explicit dial holds while it fits: 600 px of stage, and a scale of 0.5
    // (labels at 10 px, the panel and three rows on screen)
    [600, 900, 'dial', 'dial + panel + list', 'stack'],
    [988, 648, 'dial', 'dial + panel + list', 'stack'], // auto shows the list here
    [1468, 600, 'dial', 'dial + panel + list', 'side'], // the side dial shrinks to fit
    [1468, 450, 'dial', 'panel + list', 'stack'],
    // where it cannot, MEW draws what auto would (the choice stays stored)
    [599, 900, 'dial', 'panel + list', 'stack'],
    [988, 647, 'dial', 'panel + list', 'stack'],
    [508, 1080, 'dial', 'panel + list', 'stack'], // half screen 960x1080
    [520, 360, 'dial', 'panel strip', 'stack'], // minimised
  ] as const)('%dx%d on %s shows %s (%s)', (width, height, choice, expected, arrangement) => {
    const layout = resolveFocusLayout(width, height, choice)
    expect(shows(layout)).toBe(expected)
    expect(layout.arrangement).toBe(arrangement)
  })

  it.each([
    [1468, 1080, 0.8, 'comfortable'],
    [988, 900, 0.62, 'comfortable'],
    [828, 840, 0.62, 'compact'],
    [648, 740, 0.5, 'compact'],
    [508, 1080, 0.5, 'compact'],
  ] as const)('%dx%d sizes the dial %d, %s rows', (width, height, dialScale, density) => {
    expect(resolveFocusLayout(width, height, 'auto')).toMatchObject({ dialScale, density })
  })

  it('gives short windows a usable list or panel instead of squeezing them away', () => {
    expect(resolveFocusLayout(988, 600, 'auto').mode).toBe('list')
    expect(resolveFocusLayout(648, 500, 'auto').mode).toBe('list')
    expect(resolveFocusLayout(988, 420, 'auto').mode).toBe('panel')
    expect(resolveFocusLayout(828, 720, 'auto')).toMatchObject({
      mode: 'dial',
      dialScale: 0.6,
    })
  })

  it('says when an explicit dial waits for room, and only then', () => {
    expect(resolveFocusLayout(508, 1080, 'dial')).toMatchObject({
      mode: 'list',
      dialDeferred: true,
    })
    expect(resolveFocusLayout(520, 360, 'dial')).toMatchObject({
      mode: 'panel',
      dialDeferred: true,
    })
    expect(resolveFocusLayout(988, 900, 'dial')).toMatchObject({
      mode: 'dial',
      dialDeferred: false,
    })
    expect(resolveFocusLayout(1468, 600, 'dial')).toMatchObject({
      dialScale: 0.71,
      dialDeferred: false,
    })
    expect(resolveFocusLayout(1468, 680, 'auto')).toMatchObject({
      arrangement: 'side',
      dialScale: 0.8,
    })
    expect(resolveFocusLayout(508, 1080, 'auto').dialDeferred).toBe(false)
    expect(resolveFocusLayout(508, 1080, 'list').dialDeferred).toBe(false)
  })

  it('honours explicit modes and dial/list responsive choices', () => {
    expect(resolveFocusLayout(1468, 1080, 'list')).toMatchObject({
      mode: 'list',
      arrangement: 'stack',
    })
    expect(resolveFocusLayout(1468, 1080, 'panel')).toMatchObject({
      mode: 'panel',
      minimised: false,
    })
    expect(resolveFocusLayout(520, 360, 'auto')).toMatchObject({
      mode: 'panel',
      minimised: true,
    })
  })

  it('reads safe URL tuning overrides', () => {
    expect(focusModeOverride('?mode=list')).toBe('list')
    expect(focusModeOverride('', 'list')).toBe('list')
    expect(focusModeOverride('?mode=dial', 'list')).toBe('dial')
    expect(focusModeOverride('?mode=other')).toBe('auto')
    expect(focusScaleOverride('?dial=0.7')).toBe(0.7)
    expect(focusScaleOverride('?dial=4')).toBe(1)
    expect(focusScaleOverride('?dial=0')).toBe(0.4)
    expect(focusScaleOverride('?dial=nope')).toBeNull()
  })
})
