/* The rules that hide the lit block's own resting callout while its chip shows.
   The shipped CSP (style-src 'self', no 'unsafe-inline'; csp.test.ts) refuses
   every <style> element, so the rules go in through the CSSOM, which style-src
   does not govern: a constructed sheet where the webview has them (Chromium,
   WebView2, Safari 16.4+), else inserted at the end of the app's own stylesheet
   (older macOS and Linux webviews).

   One rule per block on the dial, written when the day's blocks change, never
   on a hover: changing a stylesheet makes the engine rebuild its rule features,
   which doubled the style time of a hover sweep. Each rule keys on a class of
   the stage and the callout's own id, so a hover swaps one class on the stage
   and the engine restyles exactly the two callouts it names. Nothing is written
   into the dial's svg. The other callouts' step-back is a static rule in
   focus.css keyed on the stage's data-reveal-lit. */

/** The resting callout's element id (FocusOrbit renders it on each .pri-lbl). */
export const calloutId = (blockId: string) => `pri-lbl-${blockId}`

/** An element id as a CSS identifier: anything outside [A-Za-z0-9_-] escaped. */
export const cssIdent = (value: string) =>
  value.replace(/[^A-Za-z0-9_-]/gu, (char) => `\\${char.codePointAt(0)!.toString(16)} `)

/** The stage class that hides one block's callout: a class token can hold no
    space, so anything outside [A-Za-z0-9-] is spelled as _<hex>_. */
export const revealOwnClass = (blockId: string) =>
  `reveal-own-${blockId.replace(/[^A-Za-z0-9-]/gu, (char) => `_${char.codePointAt(0)!.toString(16)}_`)}`

/** (1,3,0): outranks focus.css's step-back (0,4,0) whatever the sheet order. */
export const ownCalloutRule = (blockId: string) =>
  `.nx-stage.nx-stage.${revealOwnClass(blockId)} #${cssIdent(calloutId(blockId))}` +
  '{opacity:0!important}'

interface RuleSheet {
  readonly cssRules: ArrayLike<unknown>
  insertRule(rule: string, index: number): number
  deleteRule(index: number): void
}
interface ConstructedSheet {
  replaceSync(text: string): void
}
export interface SheetDocument {
  readonly styleSheets: ArrayLike<RuleSheet>
  adoptedStyleSheets?: unknown[]
}

/** Returns a setter that replaces the whole set of rules (an empty list clears). */
export function createRevealSheet(
  doc: SheetDocument,
  Sheet?: new () => ConstructedSheet
): (rules: readonly string[]) => void {
  if (Sheet && 'adoptedStyleSheets' in doc && 'replaceSync' in Sheet.prototype) {
    const sheet = new Sheet()
    doc.adoptedStyleSheets = [...(doc.adoptedStyleSheets ?? []), sheet]
    return (rules) => sheet.replaceSync(rules.join('\n'))
  }
  let placed: { sheet: RuleSheet; rules: unknown[] } | null = null
  return (rules) => {
    if (placed) {
      for (const rule of placed.rules) {
        const index = Array.prototype.indexOf.call(placed.sheet.cssRules, rule)
        if (index >= 0) placed.sheet.deleteRule(index)
      }
      placed = null
    }
    if (rules.length === 0) return
    // the last sheet that takes them, so the rules come late in the cascade too
    for (let at = doc.styleSheets.length - 1; at >= 0; at--) {
      const sheet = doc.styleSheets[at]
      try {
        const added: unknown[] = []
        for (const rule of rules)
          added.push(sheet.cssRules[sheet.insertRule(rule, sheet.cssRules.length)])
        placed = { sheet, rules: added }
        return
      } catch {
        // a cross-origin sheet (Google sign-in) can be neither read nor written
      }
    }
  }
}

let shared: ((rules: readonly string[]) => void) | null = null

/** Writes the own-callout rules for these blocks, replacing the last set. */
export function setRevealRules(blockIds: readonly string[]) {
  if (typeof document === 'undefined') return
  shared ??= createRevealSheet(
    document as unknown as SheetDocument,
    typeof CSSStyleSheet === 'undefined' ? undefined : CSSStyleSheet
  )
  shared(blockIds.map(ownCalloutRule))
}
