/* DATA-SAFETY M5: this device's copy of the week did not open at the start.
   MEW writes nothing over it until it opens, says so in one line, and offers
   the one tap that tries again. */

import { backupLines } from '../../state/backupLines'
import { Button } from '../primitives'

export function OpenFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="open-failed" role="alert">
      <p className="open-failed-line">{backupLines.openFailed}</p>
      <Button variant="ghost" size="sm" onClick={onRetry}>
        try again now
      </Button>
    </div>
  )
}
