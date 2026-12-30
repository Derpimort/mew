import { describe, expect, it } from 'vitest'
import { focusModeOverride, focusScaleOverride, resolveFocusLayout } from '../focusLayout'

describe('Focus view layout', () => {
  it.each([
    [1468, 1080, 'dial', 'side', 0.8, 'comfortable'],
    [988, 900, 'dial', 'stack', 0.62, 'comfortable'],
    [828, 840, 'dial', 'stack', 0.62, 'compact'],
    [648, 740, 'dial', 'stack', 0.5, 'compact'],
    [508, 1080, 'list', 'stack', 0.5, 'compact'],
    [520, 360, 'panel', 'stack', 0.5, 'compact'],
  ] as const)('%dx%d chooses %s', (width, height, mode, arrangement, dialScale, density) => {
    expect(resolveFocusLayout(width, height, 'auto')).toEqual({
      mode,
      arrangement,
      dialScale,
      density,
      chat: 'column',
    })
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

  it('honours explicit modes and dial/list responsive choices', () => {
    expect(resolveFocusLayout(508, 1080, 'dial').mode).toBe('dial')
    expect(resolveFocusLayout(1468, 1080, 'list')).toMatchObject({
      mode: 'list',
      arrangement: 'stack',
    })
    expect(resolveFocusLayout(1468, 1080, 'panel').mode).toBe('panel')
    expect(resolveFocusLayout(380, 900, 'auto').chat).toBe('toggle')
  })

  it('reads safe URL tuning overrides', () => {
    expect(focusModeOverride('?mode=list')).toBe('list')
    expect(focusModeOverride('?mode=other')).toBe('auto')
    expect(focusScaleOverride('?dial=0.7')).toBe(0.7)
    expect(focusScaleOverride('?dial=4')).toBe(1)
    expect(focusScaleOverride('?dial=0')).toBe(0.4)
    expect(focusScaleOverride('?dial=nope')).toBeNull()
  })
})
