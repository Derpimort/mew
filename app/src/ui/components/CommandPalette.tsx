/* The command palette — one keyboard-first surface (#169) that also hosts
   global search (#170) and quick-capture (#171). It is a UI-only overlay above
   the existing executors: command rows route the user INTO the conversational
   path (they pre-fill the composer and let MEW run the tool — tools stay the
   only way the week changes) or jump to a view; quick-capture uses the store's
   dedicated quickCapture action; search is read-only.

   Accessibility: role="dialog" + aria-modal, a focus trap, Esc closes and
   restores focus to wherever it was, ↑/↓ move the selection, Enter runs it.
   Loads on first open (PERF 1): CommandPaletteHost, mounted once in MainPage,
   owns the hotkeys and mounts this only while the palette is open, so it never
   touches the resting layout or the screenshot harness.

   Voice: positive, plain, lower-case tty — "jot it down", "find a slot",
   never "no results"/"failed". */

import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useMew } from '../../state/store'
import { flatten, totalHits, type SearchHit } from '../../domain/search'
import { GlobalSearch } from './GlobalSearch'
import { QuickCapture } from './QuickCapture'

type Mode = 'command' | 'search' | 'capture'

/** A command row: a label, a mnemonic hint, and what it does. Commands that
    talk to MEW seed the composer (`prompt`) so the model runs the real tool;
    others switch mode or navigate. Keeping the registry as data makes the list
    fuzzy-searchable and easy to extend without touching the render. */
interface Command {
  id: string
  label: string
  hint: string
  /** keywords that also match this command in the fuzzy filter */
  keys: string
  run: (api: CommandApi) => void
}

interface CommandApi {
  seedComposer: (text: string) => void
  setMode: (m: Mode) => void
  setView: (v: 'focus' | 'week') => void
  setPage: (p: 'week' | 'settings') => void
  openReview: () => void
  draftWeek: () => void
  close: () => void
}

const COMMANDS: Command[] = [
  {
    id: 'plan',
    label: 'Plan a block',
    hint: 'p',
    keys: 'plan schedule place add new block deep work',
    run: (a) => a.seedComposer('block '),
  },
  {
    id: 'move',
    label: 'Move a block',
    hint: 'm',
    keys: 'move reschedule shift push',
    run: (a) => a.seedComposer('move '),
  },
  {
    id: 'complete',
    label: 'Mark something done',
    hint: 'd',
    keys: 'complete done finish mew check off',
    run: (a) => a.seedComposer('done with '),
  },
  {
    id: 'capture',
    label: 'Quick-capture',
    hint: 'c',
    keys: 'capture jot note todo remember later inbox',
    run: (a) => a.setMode('capture'),
  },
  {
    id: 'find',
    label: 'Find a free slot',
    hint: 'f',
    keys: 'find slot free window time gap when',
    run: (a) => a.seedComposer('find a 30 min slot '),
  },
  {
    id: 'analyze',
    label: 'Read my day',
    hint: 'a',
    keys: 'analyze day shape load look',
    run: (a) => a.seedComposer('how does today look'),
  },
  {
    id: 'review',
    label: 'Weekly review',
    hint: 'r',
    keys: 'week review recap mews celebrate carry roll forward reflect close the week',
    run: (a) => {
      a.openReview()
      a.close()
    },
  },
  {
    id: 'scaffold',
    label: 'Rough out next week',
    hint: 'n',
    keys: 'scaffold rough draft shape next week usual plan ahead template routine',
    run: (a) => {
      a.draftWeek()
      a.close()
    },
  },
  {
    id: 'search',
    label: 'Search everything',
    hint: '/',
    keys: 'search find filter look up blocks captures chat',
    run: (a) => a.setMode('search'),
  },
  {
    id: 'week',
    label: 'Go to Week view',
    hint: 'w',
    keys: 'week grid columns view',
    run: (a) => {
      a.setView('week')
      a.close()
    },
  },
  {
    id: 'focus',
    label: 'Go to Focus view',
    hint: 'o',
    keys: 'focus dial now view',
    run: (a) => {
      a.setView('focus')
      a.close()
    },
  },
  {
    id: 'settings',
    label: 'Open Settings',
    hint: 's',
    keys: 'settings preferences pet theme model key',
    run: (a) => {
      a.setPage('settings')
      a.close()
    },
  },
]

/** Diacritic-insensitive, lower-cased — the same fold the domain search uses,
    inlined so a command filter has no domain import of its own. */
function foldLite(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

function filterCommands(query: string): Command[] {
  const q = foldLite(query)
  if (!q) return COMMANDS
  return COMMANDS.filter((c) => foldLite(`${c.label} ${c.keys}`).includes(q))
}

/** An Enter the host held while the palette loaded (Shift+Enter included). */
const isHeldEnter = (key: string | undefined) => key === 'Enter' || key === 'Shift+Enter'

/** The letters and Backspaces held from `from` up to the next Enter, typed
    onto `query`: the query they make, and where they stop. */
function typedRun(
  held: readonly string[],
  from: number,
  query: string
): { query: string; to: number } {
  let to = from
  for (; to < held.length && !isHeldEnter(held[to]); to++)
    query = held[to] === 'Backspace' ? query.slice(0, -1) : query + held[to]
  return { query, to }
}

/* Loads on first open (PERF 1): CommandPaletteHost keeps the global hotkeys
   and mounts this once the chunk is in, passing the keys pressed while it
   loaded, in order. */
export function CommandPalette({ held = [] }: { held?: readonly string[] }) {
  const closePalette = useMew((s) => s.closeCommandPalette)
  const setPromptDraft = useMew((s) => s.setPromptDraft)
  const setView = useMew((s) => s.setView)
  const setPage = useMew((s) => s.setPage)
  const openReview = useMew((s) => s.openWeeklyReview)
  const proposeScaffold = useMew((s) => s.proposeScaffold)

  /* which pane the next open lands on (Cmd+K → command, Cmd+Shift+F → search,
     Cmd+Shift+C → capture) lives in the store: the tray's quick-capture route
     (#283) opens the same overlay on the same flag, so hotkeys and remote
     controls share one source of truth. Keying the surface by it below means
     a NEW requested pane lands fresh even if the palette is already open. */
  const requestedMode = useMew((s) => s.commandPaletteMode)
  /* how many of the held keys a surface has applied: a pane opened after
     (a new requestedMode remounts the surface) starts after them, so each
     held key acts once, in the pane it was typed for */
  const [spent, setSpent] = useState(0)

  return (
    <PaletteSurface
      key={requestedMode}
      initialMode={requestedMode}
      held={held}
      heldFrom={spent}
      onHeldApplied={setSpent}
      onClose={closePalette}
      api={{
        setPromptDraft,
        setView,
        setPage,
        openReview,
        draftWeek: () => void proposeScaffold(),
      }}
    />
  )
}

/* The mounted surface — split out so all the focus/keyboard state lives behind
   the `open` gate (no hooks run while the palette is closed). */
function PaletteSurface({
  initialMode,
  held,
  heldFrom,
  onHeldApplied,
  onClose,
  api,
}: {
  initialMode: Mode
  held: readonly string[]
  /** the first held key this surface applies: those before it ran in the
      surface before it */
  heldFrom: number
  /** how far this surface has applied the held keys */
  onHeldApplied: (at: number) => void
  onClose: () => void
  api: {
    setPromptDraft: (t: string) => void
    setView: (v: 'focus' | 'week') => void
    setPage: (p: 'week' | 'settings') => void
    openReview: () => void
    draftWeek: () => void
  }
}) {
  const searchAll = useMew((s) => s.searchAll)
  const quickCapture = useMew((s) => s.quickCapture)
  const revealBlock = useMew((s) => s.revealBlock)
  const revealChat = useMew((s) => s.revealChatMessage)
  const captureMode = useMew((s) => s.settings.quickCaptureMode)

  const [mode, setMode] = useState<Mode>(initialMode)
  /* The keys the host held while this loaded, applied in the order they were
     pressed: letters and Backspace go into the query as it renders, and an
     Enter runs (below) once the query before it is on screen. The host keeps
     holding keys until this surface's focus effect runs (its listener goes in
     the same effect flush), so a key can land after this mounted and before
     the input has focus: it is applied the same way, and no key is lost,
     however soon the chunk lands. Once the input has focus the host holds
     nothing new. `at` is the first held key still to apply; a surface
     mounted for a later pane starts where the one before it stopped. */
  const [first] = useState(() => typedRun(held, heldFrom, ''))
  const [at, setAt] = useState(first.to)
  useEffect(() => onHeldApplied(at), [at, onHeldApplied])
  const [query, setQuery] = useState(first.query)
  const [sel, setSel] = useState(0)
  if (at < held.length && !isHeldEnter(held[at])) {
    const run = typedRun(held, at, query)
    setAt(run.to)
    setQuery(run.query)
    setSel(0)
  }
  const [toast, setToast] = useState<string | null>(null)

  const inputRef = useRef<HTMLInputElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  /* where focus was before we opened — restored on close (acceptance: Esc
     returns focus to where the user was). Captured once, on mount. */
  const returnTo = useRef<Element | null>(
    typeof document !== 'undefined' ? document.activeElement : null
  )

  /* close + restore focus in one place so every exit path (Esc, outside click,
     a chosen command) behaves the same. */
  const close = useCallback(() => {
    onClose()
    const el = returnTo.current
    if (el instanceof HTMLElement) el.focus()
  }, [onClose])

  /* switch panes: clear the query and reset the selection together, so every
     mode change (tab click, a command that jumps panes) starts a fresh list at
     the top — done in the event, never in an effect (no cascading renders). */
  const switchMode = useCallback((m: Mode) => {
    setMode(m)
    setQuery('')
    setSel(0)
  }, [])

  /* focus the input on open and whenever the mode flips (a fresh pane wants the
     cursor) — a focus side-effect only; selection is reset in switchMode. The
     caret goes after anything typed while the palette loaded. */
  useEffect(() => {
    const input = inputRef.current
    input?.focus()
    input?.setSelectionRange(input.value.length, input.value.length)
  }, [mode])

  /* auto-dismiss the inline toast after 3s (acceptance: toast for 3s then
     fades; early dismiss is Esc/next command, handled below). */
  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(null), 3000)
    return () => clearTimeout(id)
  }, [toast])

  /* ── derived lists ────────────────────────────────────────────────── */
  const commands = useMemo(() => (mode === 'command' ? filterCommands(query) : []), [mode, query])
  const groups = useMemo(
    () => (mode === 'search' ? searchAll(query) : { block: [], capture: [], chat: [] }),
    [mode, query, searchAll]
  )
  const searchFlat = useMemo(() => flatten(groups), [groups])

  /* the flat, navigable list for the active mode (capture mode has no list) */
  const navCount = mode === 'command' ? commands.length : mode === 'search' ? searchFlat.length : 0
  const clampedSel = navCount ? Math.min(sel, navCount - 1) : 0

  const commandApi: CommandApi = useMemo(
    () => ({
      seedComposer: (text: string) => {
        api.setPromptDraft(text)
        close()
        /* hand the cursor to the composer so the user keeps typing the ask */
        setTimeout(() => {
          const ta = document.querySelector<HTMLTextAreaElement>('.prompt-row textarea')
          ta?.focus()
          const len = ta?.value.length ?? 0
          ta?.setSelectionRange(len, len)
        }, 0)
      },
      setMode: switchMode,
      setView: api.setView,
      setPage: api.setPage,
      openReview: api.openReview,
      draftWeek: api.draftWeek,
      close,
    }),
    [api, close, switchMode]
  )

  const runCommand = useCallback((c: Command) => c.run(commandApi), [commandApi])

  const openHit = useCallback(
    (hit: SearchHit) => {
      if (hit.kind === 'chat') revealChat(hit.id)
      else revealBlock(hit.id) // blocks and (placed) captures both land on a block
      close()
    },
    [revealBlock, revealChat, close]
  )

  const submitCapture = useCallback(
    (autoPlace: boolean) => {
      const res = quickCapture(query, autoPlace)
      /* task 234: a held key keeps the line in the field, so the same text
         entered again goes in as typed */
      if (res.kind === 'empty' || res.kind === 'held') {
        setToast(res.message)
        return
      }
      /* keep the palette open for rapid captures (acceptance: 3× in a row),
         clear the input, show the result chip, return focus to the field */
      setQuery('')
      setToast(res.message)
      inputRef.current?.focus()
    },
    [quickCapture, query]
  )

  /* Enter runs the selected row, or files the capture */
  const enter = (shift: boolean) => {
    if (mode === 'capture') {
      // Enter uses the user's default; Shift+Enter forces place-now
      submitCapture(shift ? true : captureMode === 'auto-place')
      return
    }
    if (mode === 'command' && commands[clampedSel]) runCommand(commands[clampedSel])
    else if (mode === 'search' && searchFlat[clampedSel]) openHit(searchFlat[clampedSel])
  }

  /* F8 (lazy-load rule 5b): an Enter held while the palette loaded runs once
     the query typed before it is on screen, as a live Enter would; the keys
     held after it apply next. It runs once, also when an effect runs twice. */
  const heldEnter = isHeldEnter(held[at]) ? held[at] : null
  const ranEnter = useRef(-1)
  const runHeldEnter = useEffectEvent((i: number, shift: boolean) => {
    setAt(i + 1)
    enter(shift)
  })
  useEffect(() => {
    if (!heldEnter || ranEnter.current === at) return
    ranEnter.current = at
    runHeldEnter(at, heldEnter === 'Shift+Enter')
  }, [heldEnter, at])

  /* ── the dialog's own keyboard map ────────────────────────────────── */
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      if (toast) {
        setToast(null) // first Esc clears a lingering chip…
        return
      }
      close() // …then closes
      return
    }
    if (e.key === 'ArrowDown' && navCount) {
      e.preventDefault()
      setSel((s) => (s + 1) % navCount)
      return
    }
    if (e.key === 'ArrowUp' && navCount) {
      e.preventDefault()
      setSel((s) => (s - 1 + navCount) % navCount)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      enter(e.shiftKey)
    }
  }

  /* a basic focus trap: Tab/Shift+Tab cycle within the dialog (acceptance:
     focus stays in the palette; Tab does not escape to the page behind). */
  const onTrapKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'Tab') return
    const focusables = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button, [href], input, textarea, [tabindex]:not([tabindex="-1"])'
    )
    if (!focusables || !focusables.length) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  const placeholder =
    mode === 'search'
      ? 'search blocks, captures, chat…'
      : mode === 'capture'
        ? 'jot a quick capture…'
        : 'type a command, or search…'

  const titleId = 'cmdk-title'
  return (
    <div className="cmdk-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={dialogRef}
        className="cmdk"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(e) => {
          onTrapKey(e)
          onKeyDown(e)
        }}
      >
        <h2 id={titleId} className="sr-only">
          Command palette
        </h2>
        {/* mode tabs — one surface, three jobs; keyboard or click */}
        <div className="cmdk-tabs" role="tablist" aria-label="palette mode">
          {(['command', 'search', 'capture'] as Mode[]).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              className={mode === m ? 'on' : ''}
              onClick={() => switchMode(m)}
            >
              {m === 'command' ? 'commands' : m === 'search' ? 'search' : 'capture'}
            </button>
          ))}
          <span className="cmdk-spacer" />
          <span className="cmdk-esc">
            <span className="k">esc</span> close
          </span>
        </div>

        <div className="cmdk-input-row">
          <span className="p-arr" aria-hidden>
            ❯
          </span>
          <input
            ref={inputRef}
            className="cmdk-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSel(0)
            }}
            placeholder={placeholder}
            aria-label={placeholder}
            autoComplete="off"
            spellCheck={false}
          />
        </div>

        {/* live region announces the result count / capture toast to AT */}
        <div className="sr-only" aria-live="polite">
          {toast ??
            (mode === 'search'
              ? `${totalHits(groups)} found`
              : mode === 'command'
                ? `${commands.length} commands`
                : '')}
        </div>

        <div
          className="cmdk-body"
          role={mode === 'capture' ? undefined : 'listbox'}
          aria-label={
            mode === 'search' ? 'search results' : mode === 'command' ? 'commands' : undefined
          }
        >
          {mode === 'command' && (
            <CommandList
              commands={commands}
              sel={clampedSel}
              onPick={runCommand}
              onHover={setSel}
            />
          )}
          {mode === 'search' && (
            <GlobalSearch
              groups={groups}
              flat={searchFlat}
              sel={clampedSel}
              onPick={openHit}
              onHover={setSel}
            />
          )}
          {mode === 'capture' && (
            <QuickCapture mode={captureMode} onSubmit={submitCapture} hasText={!!query.trim()} />
          )}
        </div>

        {toast && (
          <div className="cmdk-toast" role="status">
            <span className="mw">★</span> {toast}
          </div>
        )}
      </div>
    </div>
  )
}

/* ── panes ──────────────────────────────────────────────────────────── */

function CommandList({
  commands,
  sel,
  onPick,
  onHover,
}: {
  commands: Command[]
  sel: number
  onPick: (c: Command) => void
  onHover: (i: number) => void
}) {
  if (!commands.length) {
    return (
      <div className="cmdk-empty">
        Nothing matches that yet — try fewer letters, or switch to search.
      </div>
    )
  }
  return (
    <>
      {commands.map((c, i) => (
        <button
          key={c.id}
          type="button"
          role="option"
          aria-selected={i === sel}
          className={'cmdk-row' + (i === sel ? ' sel' : '')}
          onMouseEnter={() => onHover(i)}
          onClick={() => onPick(c)}
        >
          <span className="cmdk-row-label">{c.label}</span>
          <span className="cmdk-row-hint k">{c.hint}</span>
        </button>
      ))}
    </>
  )
}
