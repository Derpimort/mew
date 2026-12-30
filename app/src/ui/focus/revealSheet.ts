/* The one rule that hides the lit block's own resting callout while its chip
   shows. The shipped CSP (style-src 'self', no 'unsafe-inline'; csp.test.ts)
   refuses every <style> element, so the rule goes in through the CSSOM, which
   style-src does not govern: a constructed sheet where the webview has them
   (Chromium, WebView2, Safari 16.4+), else one rule inserted at the end of the
   app's own stylesheet (older macOS and Linux webviews). Neither writes anything
   into the dial's svg. The step-back of the other callouts is a static rule in
   focus.css keyed on the stage's data-reveal-lit. */

/** A block id as a CSS string literal's content. */
export const cssString = (value: string) =>
  value.replace(/["\\\n]/g, (char) => `\\${char.charCodeAt(0).toString(16)} `)

/** (0,5,0): outranks focus.css's step-back (0,4,0) whatever the sheet order. */
export const ownCalloutRule = (id: string) =>
  `.nx-stage.nx-stage[data-reveal-lit='true'] .pri-lbl[data-block-id="${cssString(id)}"]` +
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

/** Returns a setter for the one rule: a rule string, or null to clear it. */
export function createRevealSheet(
  doc: SheetDocument,
  Sheet?: new () => ConstructedSheet
): (rule: string | null) => void {
  if (Sheet && 'adoptedStyleSheets' in doc && 'replaceSync' in Sheet.prototype) {
    const sheet = new Sheet()
    doc.adoptedStyleSheets = [...(doc.adoptedStyleSheets ?? []), sheet]
    return (rule) => sheet.replaceSync(rule ?? '')
  }
  let placed: { sheet: RuleSheet; rule: unknown } | null = null
  return (rule) => {
    if (placed) {
      const index = Array.prototype.indexOf.call(placed.sheet.cssRules, placed.rule)
      if (index >= 0) placed.sheet.deleteRule(index)
      placed = null
    }
    if (!rule) return
    // the last sheet that takes it, so the rule comes late in the cascade too
    for (let at = doc.styleSheets.length - 1; at >= 0; at--) {
      const sheet = doc.styleSheets[at]
      try {
        const index = sheet.insertRule(rule, sheet.cssRules.length)
        placed = { sheet, rule: sheet.cssRules[index] }
        return
      } catch {
        // a cross-origin sheet (Google sign-in) can be neither read nor written
      }
    }
  }
}

let shared: ((rule: string | null) => void) | null = null

/** Sets or clears the document's one own-callout rule. */
export function setRevealRule(rule: string | null) {
  if (typeof document === 'undefined') return
  shared ??= createRevealSheet(
    document as unknown as SheetDocument,
    typeof CSSStyleSheet === 'undefined' ? undefined : CSSStyleSheet
  )
  shared(rule)
}
