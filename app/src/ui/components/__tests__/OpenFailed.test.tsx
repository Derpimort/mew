/* DATA-SAFETY M5: a copy that does not open at the start ends in one line and
   one tap, never an endless loading screen. Headless (no jsdom): the markup and
   the tap's handler are the contract. */

import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { backupLines } from '../../../state/backupLines'
import { OpenFailed } from '../OpenFailed'

describe('OpenFailed', () => {
  it('says what is safe in one line, with the one tap that tries again', () => {
    const html = renderToStaticMarkup(<OpenFailed onRetry={() => {}} />)
    expect(html).toContain(backupLines.openFailed)
    expect(html).toContain('role="alert"')
    expect(html).toContain('try again now')
  })

  it('the tap runs the retry it was given', () => {
    const onRetry = vi.fn()
    const el = OpenFailed({ onRetry })
    const button = (el.props.children as { props: { onClick: () => void } }[])[1]
    button.props.onClick()
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
