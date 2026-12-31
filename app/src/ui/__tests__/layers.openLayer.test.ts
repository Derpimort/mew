// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { openLayer } from '../layers'

const closers: (() => void)[] = []

afterEach(() => {
  while (closers.length) closers.pop()?.()
  document.body.innerHTML = ''
})

function open(root: () => Element | null, modal: boolean, close: () => void) {
  closers.push(openLayer(() => ({ root, modal, close })))
}

function escape() {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
}

describe('openLayer: a dialog and a layer opening around it', () => {
  it('a non-modal page opens under an existing dialog, so Escape closes the dialog first', () => {
    document.body.innerHTML = '<div id="settings"></div><div id="setup"></div>'
    const settingsClosed = vi.fn()
    const setupClosed = vi.fn()
    open(() => document.querySelector('#setup'), true, setupClosed)
    open(() => document.querySelector('#settings'), false, settingsClosed)

    escape()
    expect(setupClosed).toHaveBeenCalledOnce()
    expect(settingsClosed).not.toHaveBeenCalled()
  })

  it('a popover inside a dialog stays above it, so Escape closes the popover alone', () => {
    document.body.innerHTML = '<div id="setup"><div id="popover"></div></div>'
    const setupClosed = vi.fn()
    const popoverClosed = vi.fn()
    open(() => document.querySelector('#setup'), true, setupClosed)
    open(() => document.querySelector('#popover'), false, popoverClosed)

    escape()
    expect(popoverClosed, 'the inner popover owns the first Escape').toHaveBeenCalledOnce()
    expect(setupClosed, 'the dialog around it stays open').not.toHaveBeenCalled()
  })
})
