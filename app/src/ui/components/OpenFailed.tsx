/* DATA-SAFETY M5: this device's copy of the week did not open at the start.
   MEW writes nothing over it until it opens, says so in one line, and offers
   the one tap that tries again. */

import { backupLines } from '../../state/backupLines'
import { Button } from '../primitives'
import { focusAfterTap } from './focusAfterTap'

export function OpenFailed({ onRetry }: { onRetry: () => void | Promise<void> }) {
  return (
    <div className="open-failed" role="alert">
      <p className="open-failed-line">{backupLines.openFailed}</p>
      <Button
        variant="ghost"
        size="sm"
        className="open-failed-retry"
        onClick={(e) => {
          const tapped = e?.currentTarget ?? null
          /* once the week opens this line goes: focus goes to the input */
          void Promise.resolve(onRetry()).then(() => focusAfterTap(tapped))
        }}
      >
        try again now
      </Button>
    </div>
  )
}
