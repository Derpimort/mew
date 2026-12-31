/* One writer per profile (task 77): the line a following tab shows. The
   week below is the one storage holds; one tap on the line makes this tab the
   one that writes. Loaded when a tab first follows (App, followerUi.ts). */
import { useState } from 'react'
import { useMew } from '../../state/store'
import { Button } from '../primitives'

export function FollowerLine() {
  const takeOverHere = useMew((s) => s.takeOverHere)
  /* a change the owner made here met a seat that had moved (seatLostWrite) */
  const lost = useMew((s) => s.seatLostWrite)
  /* this tab's week did not read (seatReadFailed): it took the seat and its
     launch read failed, or it follows and its read failed (task 240) */
  const unread = useMew((s) => s.seatReadFailed)
  const [taking, setTaking] = useState(false)
  return (
    <div className="follower-line" role="status">
      <span>
        {unread
          ? 'Your week did not read in this tab, so it changes nothing here yet. One tap reads it again.'
          : lost
            ? 'Your last change here is not in your week: MEW is open in another tab, which writes it now.'
            : 'MEW is open in another tab, so this one shows your week as it is.'}
      </span>
      <Button
        variant="chip"
        size="sm"
        disabled={taking}
        onClick={() => {
          setTaking(true)
          void takeOverHere().finally(() => setTaking(false))
        }}
      >
        use MEW here
      </Button>
    </div>
  )
}
