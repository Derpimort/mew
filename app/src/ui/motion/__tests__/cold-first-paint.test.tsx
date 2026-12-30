/* PERF 5: Motion's animation features load after the first paint, so what
   mounts before they land renders its final state: a fresh chat row renders
   plain, and staggered text shows its last keyframe. What mounts after keeps
   its entrance. The suite is headless (server markup, as sessionWindow.test
   reads it), so each render here is a mount. */

import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionWindow } from '../../components/SessionLog'
import StaggeredText from '../../react-bits/staggered-text'
import type { ChatMessage } from '../../../domain/types'

const MOUNT = new Date(2026, 5, 19, 12, 0).getTime()
const fresh = (i: number): ChatMessage => ({
  id: `f${i}`,
  role: i % 2 ? 'mew' : 'user',
  body: `fresh line ${i}`,
  ts: MOUNT + 1000 * (i + 1),
})
const count = (html: string, needle: string) => html.split(needle).length - 1

const chatRows = () =>
  renderToStaticMarkup(
    <SessionWindow chat={[fresh(1), fresh(2)]} pages={1} mountedAt={MOUNT} thinking={false} />
  )
const headline = () =>
  renderToStaticMarkup(<StaggeredText text="Q3 deck review" as="span" segmentBy="words" />)

afterEach(() => {
  vi.doUnmock('../motionFeatures')
  vi.resetModules()
})

describe('PERF 5: what mounts before the features land renders its final state', () => {
  it('before: fresh rows render plain and the headline sits on its last keyframe; after: both enter', async () => {
    const { loadMotionFeatures } = await import('../lazyFeatures')

    const coldRows = chatRows()
    expect(count(coldRows, 'role="article"')).toBe(2)
    expect(coldRows).not.toContain('opacity:0')
    expect(coldRows).not.toContain('blur(3px)')
    const coldWords = headline()
    expect(count(coldWords, 'opacity:1')).toBe(5) // three words and two spaces
    expect(coldWords).not.toContain('opacity:0')
    expect(coldWords).toContain('blur(0px)')

    await loadMotionFeatures()

    const warmRows = chatRows()
    expect(count(warmRows, 'opacity:0')).toBe(2)
    expect(count(warmRows, 'blur(3px)')).toBe(2)
    const warmWords = headline()
    expect(count(warmWords, 'opacity:0')).toBe(5)
    expect(warmWords).toContain('blur(10px)')
  })

  it('a load that fails is tried again on the next call, and mounts stay cold until one lands', async () => {
    vi.resetModules()
    vi.doMock('../motionFeatures', () => {
      throw new Error('the features chunk did not load')
    })
    const lazy = await import('../lazyFeatures')
    const Probe = () => <>{String(lazy.useMotionCold())}</>
    const cold = () => renderToStaticMarkup(<Probe />)

    await expect(lazy.loadMotionFeatures()).rejects.toThrow()
    expect(cold()).toBe('true')

    vi.doUnmock('../motionFeatures')
    const features = await lazy.loadMotionFeatures()
    expect(features).toHaveProperty('renderer')
    expect(cold()).toBe('false')
  })
})

/* PERF 26: the app's LazyMotion asks for its features at its mount, during
   the boot. The boot curtain moves in CSS, so the request waits for it to
   lift (App.tsx), and it starts after the first screen has painted. */
describe('PERF 26: the app’s features load once the boot curtain has lifted', () => {
  it('nothing is asked for while the curtain is up; once it lifts, the features load once', async () => {
    let asked = 0
    vi.doMock('../motionFeatures', async (importOriginal) => {
      asked += 1
      return importOriginal()
    })
    const lazy = await import('../lazyFeatures')
    const features = lazy.loadMotionFeaturesAfterCurtain()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(asked).toBe(0)

    lazy.curtainLifted()
    await expect(features).resolves.toHaveProperty('renderer')
    expect(asked).toBe(1)

    lazy.curtainLifted()
    await expect(lazy.loadMotionFeaturesAfterCurtain()).resolves.toHaveProperty('renderer')
    expect(asked).toBe(1)
  })

  it('a load that fails leaves LazyMotion waiting, and raises nothing (it keeps no catch)', async () => {
    vi.doMock('../motionFeatures', () => {
      throw new Error('the features chunk did not load')
    })
    const lazy = await import('../lazyFeatures')
    lazy.curtainLifted()
    const outcome = await Promise.race([
      lazy.loadMotionFeaturesAfterCurtain().then(
        () => 'landed',
        () => 'raised'
      ),
      new Promise((resolve) => setTimeout(() => resolve('waiting'), 50)),
    ])
    expect(outcome).toBe('waiting')
  })
})
