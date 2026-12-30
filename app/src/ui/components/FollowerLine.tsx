/* One writer per profile (task 77): the line a following tab shows. The week
   below it is the one storage holds, and it takes no tap while another tab
   writes it; one tap here makes this tab the one that writes. */
import { useState } from 'react'
import { useMew } from '../../state/store'
import { Button } from '../primitives'

export function FollowerLine() {
  const takeOverHere = useMew((s) => s.takeOverHere)
  const [taking, setTaking] = useState(false)
  return (
    <div className="follower-line" role="status">
      <span>MEW is open in another tab, so this one shows your week as it is.</span>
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
