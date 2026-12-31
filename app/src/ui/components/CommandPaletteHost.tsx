/* The command palette's always-on part (PERF 1): the global hotkeys, and the
   mount of the palette itself, whose code loads on first open. The keys typed
   while it loads belong to the palette, not the page behind, in the order they
   were pressed: letters land in its input once it is in, Backspace takes one
   back, Enter runs what the text before it selects (F8), Esc closes it. A palette
   that can't load closes, and MEW says in one line that a reload brings it,
   with a chip that saves first and reloads (lazy-load rule 7). */

import { useEffect, useState } from 'react'
import { useMew } from '../../state/store'
import { firstUse, NOT_LOADED } from '../../state/firstUse'
import { useFirstUse } from '../useFirstUse'
import { dialogOpen } from '../layers'

const palette = firstUse(() => import('./CommandPalette'), 'CommandPalette')

function paletteMissing() {
  const s = useMew.getState()
  s.closeCommandPalette()
  s.noteNotLoaded(NOT_LOADED.palette)
}

export function CommandPaletteHost() {
  const open = useMew((s) => s.commandPaletteOpen)
  const openPalette = useMew((s) => s.openCommandPalette)
  const closePalette = useMew((s) => s.closeCommandPalette)
  const mod = useFirstUse(palette, open, paletteMissing)

  /* the keys pressed while the palette loaded, in order (a letter, 'Backspace',
     'Enter' or 'Shift+Enter'); it starts empty on every open. They belong to
     the pane they were typed for: a hotkey for another pane while it loads
     opens that pane empty. */
  const mode = useMew((s) => s.commandPaletteMode)
  const [held, setHeld] = useState<readonly string[]>([])
  const [wasOpen, setWasOpen] = useState(open)
  const [heldFor, setHeldFor] = useState(mode)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (!open) setHeld([])
  }
  if (mode !== heldFor) {
    setHeldFor(mode)
    if (!mod) setHeld([])
  }

  /* ── global hotkeys (always listening, even while closed) ─────────── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (!mod) return
      /* a following tab's pages take no command (task 77) */
      if (useMew.getState().writerSeat === 'follower') return
      /* behind another dialog (the tour, the weekly review) the palette's keys
         stay quiet: a key never opens something over a dialog it can't reach
         (task 91) */
      if (dialogOpen() && !useMew.getState().commandPaletteOpen) return
      const k = e.key.toLowerCase()
      if (k === 'k' && !e.shiftKey) {
        e.preventDefault()
        if (useMew.getState().commandPaletteOpen) closePalette()
        else openPalette('command')
      } else if (k === 'f' && e.shiftKey) {
        e.preventDefault()
        openPalette('search')
      } else if (k === 'c' && e.shiftKey) {
        e.preventDefault()
        openPalette('capture')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openPalette, closePalette])

  /* while it loads, the keys are the palette's */
  const loading = open && !mod
  useEffect(() => {
    if (!loading) return
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return
      e.preventDefault()
      if (e.key === 'Escape') closePalette()
      else if (e.key === 'Enter') setHeld((h) => [...h, e.shiftKey ? 'Shift+Enter' : 'Enter'])
      else if (e.key === 'Backspace' || e.key.length === 1) setHeld((h) => [...h, e.key])
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [loading, closePalette])

  if (!open || !mod) return null
  return <mod.CommandPalette held={held} />
}
