/* A surface whose code loads on first use (PERF 1): while `wanted`, load the
   chunk and hand back the module once it is in. A load that fails calls
   `onMissing` (the surface closes and MEW says so in one line); the next time
   it is wanted, it loads again. */

import { useEffect, useState } from 'react'
import type { FirstUse } from '../state/firstUse'

export function useFirstUse<T>(
  chunk: FirstUse<T>,
  wanted: boolean,
  onMissing: () => void
): T | null {
  const [mod, setMod] = useState<T | null>(chunk.ready)
  useEffect(() => {
    if (!wanted || mod) return
    let live = true
    void chunk.load().then((m) => {
      if (!live) return
      if (m) setMod(() => m)
      else onMissing()
    })
    return () => {
      live = false
    }
  }, [chunk, wanted, mod, onMissing])
  return mod
}
