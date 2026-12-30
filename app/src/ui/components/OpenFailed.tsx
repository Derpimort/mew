/* DATA-SAFETY M5: this device's copy of the week did not open at the start.
   MEW writes nothing over it until it opens, says so in one line, and offers
   the one tap that tries again. */

import { Button } from '../primitives'

export const OPEN_FAILED_LINE =
  'Your week on this device did not open just now, so I leave it as it is and write nothing over it until it opens.'

export function OpenFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="open-failed" role="alert">
      <p className="open-failed-line">{OPEN_FAILED_LINE}</p>
      <Button variant="ghost" size="sm" onClick={onRetry}>
        try again now
      </Button>
    </div>
  )
}
