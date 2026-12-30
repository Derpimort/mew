import { describe, expect, it } from 'vitest'
import {
  calloutId,
  createRevealSheet,
  cssIdent,
  ownCalloutRule,
  revealOwnClass,
  type SheetDocument,
} from '../revealSheet'

class FakeConstructed {
  text = ''
  replaceSync(text: string) {
    this.text = text
  }
}

class FakeRuleSheet {
  cssRules: string[] = []
  readonly crossOrigin: boolean
  constructor(crossOrigin = false) {
    this.crossOrigin = crossOrigin
  }
  insertRule(rule: string, index: number) {
    if (this.crossOrigin) throw new DOMException('cross-origin', 'SecurityError')
    this.cssRules.splice(index, 0, rule)
    return index
  }
  deleteRule(index: number) {
    this.cssRules.splice(index, 1)
  }
}

describe('reveal sheet: the own-callout rules without a <style> element', () => {
  it('keys each rule on a stage class and the callout’s own id, both escaped', () => {
    expect(calloutId('blk-1')).toBe('pri-lbl-blk-1')
    expect(cssIdent('pri-lbl-a"b\\c d.e:f')).toBe('pri-lbl-a\\22 b\\5c c\\20 d\\2e e\\3a f')
    expect(cssIdent('pri-lbl-日')).toBe('pri-lbl-\\65e5 ')
    // a class token holds no space or dot: one block, one safe class
    expect(revealOwnClass('gcal:a b.c')).toBe('reveal-own-gcal_3a_a_20_b_2e_c')
    expect(revealOwnClass('blk-1')).not.toBe(revealOwnClass('blk_1'))
    expect(ownCalloutRule('blk-1')).toBe(
      '.nx-stage.nx-stage.reveal-own-blk-1 #pri-lbl-blk-1{opacity:0!important}'
    )
  })

  it('writes the whole set into one constructed sheet when the webview adopts them', () => {
    const doc: SheetDocument = { styleSheets: [], adoptedStyleSheets: [] }
    const set = createRevealSheet(doc, FakeConstructed)
    expect(doc.adoptedStyleSheets).toHaveLength(1)
    const sheet = doc.adoptedStyleSheets![0] as FakeConstructed
    set([ownCalloutRule('a'), ownCalloutRule('b')])
    expect(sheet.text.split('\n')).toEqual([ownCalloutRule('a'), ownCalloutRule('b')])
    set([ownCalloutRule('c')])
    expect(sheet.text).toBe(ownCalloutRule('c'))
    set([])
    expect(sheet.text).toBe('')
  })

  it('falls back to rules at the end of the last writable sheet, and removes its own', () => {
    const own = new FakeRuleSheet()
    own.cssRules.push('.x{}', '.y{}')
    const google = new FakeRuleSheet(true)
    const doc: SheetDocument = { styleSheets: [own, google] }
    const set = createRevealSheet(doc, undefined)
    set([ownCalloutRule('a'), ownCalloutRule('b')])
    expect(own.cssRules).toEqual(['.x{}', '.y{}', ownCalloutRule('a'), ownCalloutRule('b')])
    // a rule the app added later does not shift which ones are removed
    own.cssRules.push('.z{}')
    set([ownCalloutRule('c')])
    expect(own.cssRules).toEqual(['.x{}', '.y{}', '.z{}', ownCalloutRule('c')])
    set([])
    expect(own.cssRules).toEqual(['.x{}', '.y{}', '.z{}'])
  })

  it('falls back when the sheet class cannot replace its text', () => {
    class Plain {}
    const own = new FakeRuleSheet()
    const doc: SheetDocument = { styleSheets: [own], adoptedStyleSheets: [] }
    const set = createRevealSheet(doc, Plain as unknown as typeof FakeConstructed)
    set([ownCalloutRule('a')])
    expect(doc.adoptedStyleSheets).toHaveLength(0)
    expect(own.cssRules).toEqual([ownCalloutRule('a')])
  })
})
