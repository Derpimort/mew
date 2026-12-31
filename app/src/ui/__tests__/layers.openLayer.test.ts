import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let openLayerNow: typeof import('../layers').openLayer

class TestElement {
  children: TestElement[] = []
  parentElement: TestElement | null = null
  isConnected = true
  tagName = 'DIV'
  private attributes = new Set<string>()

  append(...children: TestElement[]) {
    for (const child of children) {
      child.parentElement = this
      this.children.push(child)
    }
  }
  contains(other: TestElement | null): boolean {
    return this === other || this.children.some((child) => child.contains(other))
  }
  hasAttribute(name: string) {
    return this.attributes.has(name)
  }
  setAttribute(name: string) {
    this.attributes.add(name)
  }
  removeAttribute(name: string) {
    this.attributes.delete(name)
  }
  closest(selector?: string): TestElement | null {
    if (selector !== '[inert]') return null
    if (this.hasAttribute('inert')) return this
    return this.parentElement?.closest(selector) ?? null
  }
  querySelectorAll() {
    return []
  }
  focus() {
    ;(document as unknown as { activeElement: TestElement | null }).activeElement = this
  }
}

const closers: (() => void)[] = []
let keydown: ((e: object) => void) | null = null

beforeEach(async () => {
  vi.resetModules()
  openLayerNow = (await import('../layers')).openLayer
  const body = new TestElement()
  vi.stubGlobal('document', {
    body,
    activeElement: null,
    addEventListener() {},
    querySelector: () => null,
  })
  vi.stubGlobal('window', {
    addEventListener(type: string, fn: (e: object) => void) {
      if (type === 'keydown') keydown = fn
    },
    removeEventListener() {},
  })
  vi.stubGlobal('HTMLElement', TestElement)
  vi.stubGlobal('requestAnimationFrame', () => 0)
})

afterEach(() => {
  while (closers.length) closers.pop()?.()
  keydown = null
  vi.unstubAllGlobals()
})

function open(root: TestElement, modal: boolean, close: () => void, scope?: 'page') {
  closers.push(
    openLayerNow(() => ({
      root: () => root as unknown as Element,
      initial: () => root as unknown as Element,
      modal,
      close,
      ...(scope ? { scope } : {}),
    }))
  )
}

function escape() {
  keydown?.({ key: 'Escape', preventDefault() {}, stopImmediatePropagation() {} })
}

describe('openLayer: a dialog and a layer opening around it', () => {
  it('a non-modal page opens under an existing dialog, so Escape closes the dialog first', () => {
    const body = document.body as unknown as TestElement
    const settings = new TestElement()
    const setup = new TestElement()
    body.append(settings, setup)
    const settingsClosed = vi.fn()
    const setupClosed = vi.fn()
    open(setup, true, setupClosed)
    open(settings, false, settingsClosed, 'page')

    escape()
    expect(setupClosed).toHaveBeenCalledOnce()
    expect(settingsClosed).not.toHaveBeenCalled()
  })

  it('a popover inside a dialog stays above it, so Escape closes the popover alone', () => {
    const body = document.body as unknown as TestElement
    const setup = new TestElement()
    const popover = new TestElement()
    body.append(setup)
    setup.append(popover)
    const setupClosed = vi.fn()
    const popoverClosed = vi.fn()
    open(setup, true, setupClosed)
    open(popover, false, popoverClosed)

    escape()
    expect(popoverClosed, 'the inner popover owns the first Escape').toHaveBeenCalledOnce()
    expect(setupClosed, 'the dialog around it stays open').not.toHaveBeenCalled()
  })
})
