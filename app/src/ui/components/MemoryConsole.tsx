/* "what I've picked up about you" — the memory console (#330, gbrain Pillar
   4). A pure skin over the domain presenter (domain/console.ts): the confirmed
   task rules, your rhythm, your standing rules, and what MEW is about to ask /
   told not to learn. Read-only over `data`; every change goes back through the
   store actions passed in (tools-only law). Each row carries a data-claim — the
   traceable source (a rule's support count, an insights fn, a stated rule) —
   the #287 discipline. Tokens only; positive voice; renders headless in tests.

   The store wiring lives in SettingsPage (MemoryConsoleFromStore); this
   component never reads the store, so it stays a pinnable skin. */

import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { MemoryConsoleData, StandingRuleView, TaskRuleView } from '../../domain/console'
import { ruleSource } from '../../domain/console'
import { budgetSpecOf, rankIn, saysOnce } from '../../domain/planPrefs'
import { batchAdminRule, type LearnedRule } from '../../domain/prefs'
import { orderFor } from '../../domain/plannerTerms'
import type { ChatChoice, PrefPayload, TimeWindow } from '../../domain/types'
import { neighbourOf, useLayer } from '../layers'
import { Button, Tgl } from '../primitives'
import { focusAfterBringBack, type KeptRuleView, type RecordsView } from './memoryRecords'

const LABEL: CSSProperties = {
  fontSize: 10,
  color: 'var(--muted)',
  textTransform: 'uppercase',
  letterSpacing: '.12em',
  marginTop: 14,
  marginBottom: 2,
}
/* PLANNER 8 round 3: the small source lines and the row buttons read 4.5:1 or
   better in every theme (--muted; --faint measured 2.6-3.1:1 at this size) */
const SRC: CSSProperties = { fontSize: 10.5, color: 'var(--muted)', marginTop: 2 }
const FIT: CSSProperties = { fontSize: 12, marginTop: 8 }
const BTN: CSSProperties = { fontSize: 10.5, color: 'var(--muted)' }
const PRIMARY: CSSProperties = { fontSize: 10.5, color: 'var(--gold)' }

const WINDOWS: (TimeWindow | 'any')[] = ['morning', 'afternoon', 'evening', 'any']
const NO_SPEC: Partial<Record<PrefPayload['kind'], string>> = {
  priority: 'I read no priority rank in these words, so I keep them as a note.',
  budget: 'I read no weekly budget in these words, so I keep them as a note.',
  anchor: 'I read no anchor time in these words, so I keep them as a note.',
  flex: 'I read no flexible window in these words, so I keep them as a note.',
  float: 'I read no held time in these words, so I keep them as a note.',
  'if-then': 'I read no if-then rule in these words, so I keep them as a note.',
  ordering: 'I read no ordering in these words, so I keep them as a note.',
}

function noSpecNote(pref: PrefPayload): string | undefined {
  if (pref.spec) return undefined
  if (pref.kind === 'ordering') {
    return orderFor(pref.match, [pref]) || batchAdminRule([pref]) ? undefined : NO_SPEC.ordering
  }
  /* task 256: the planner reads a priority with no number at the next rank,
     and a budget by its words, so the note shows only when they hold none */
  if (pref.kind === 'priority') {
    return rankIn({ ...pref, spec: undefined }, [pref]) == null ? NO_SPEC.priority : undefined
  }
  if (pref.kind === 'budget') return budgetSpecOf(pref) ? undefined : NO_SPEC.budget
  return NO_SPEC[pref.kind]
}

/* the words on a tint read 4.5:1 in both themes (--mem-*, components.css) */
const TINT: Record<'teal' | 'ice' | 'gold', CSSProperties> = {
  teal: { background: 'var(--teal-soft)', color: 'var(--mem-teal)' },
  ice: { background: 'var(--ice-soft)', color: 'var(--mem-ice)' },
  gold: { background: 'var(--gold-soft)', color: 'var(--mem-gold)' },
}
/* a rule kept after it was let go: a tinted rounded row, no dividers */
const KEPT: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  padding: '8px 12px',
  marginTop: 6,
  borderRadius: 10,
  background: 'var(--ice-soft)',
}
const CHIP: CSSProperties = {
  fontSize: 10.5,
  fontWeight: 600,
  padding: '3px 10px',
  borderRadius: 999,
  whiteSpace: 'nowrap',
}

export interface MemoryConsoleProps {
  data: MemoryConsoleData
  /** MEMORY S6: where memory is kept and its switch; absent where there is
      no brain to keep it in */
  records?: RecordsView & { onToggle: () => void }
  /** MEMORY S6: rules a delete in the brain let go in the last 30 days
      (keptRules), each with one tap to bring it back */
  kept?: KeptRuleView[]
  onBringBack?: (rule: KeptRuleView) => void
  onConfirm: (rule: LearnedRule) => void
  onForget: (match: string) => void
  onReEnable: (match: string) => void
  /** a rule's text that carries a key is held, and its line comes back (task 234) */
  onSavePref: (pref: PrefPayload) => unknown
  onForgetPref: (pref: PrefPayload) => void
  /** Task 106 (review M2): the count of the placed blocks outside a rule
      saved here, shown under that rule, with its two taps */
  fitHere?: FitHereView | null
  onFitHere?: (choiceId: string) => void
}

/** A count in place: the line, and the chat's taps for it (none once a tap
    has answered; the line then says what it did). */
export interface FitHereView {
  match: string
  body: string
  choices: ChatChoice[]
}

/** Task 106 (review M2): the count of the placed blocks outside a rule the
    owner changed here, in place, with the chat's two taps as tinted rounded
    chips; the tap's line takes its place. A live region that stands empty
    until it speaks. The week's drawing on hover stays in chat, where the
    week is on screen beside it.

    A rule in the memory console speaks in this one region: the line a held
    key comes back with (task 234, `held`) is said here too. A held save keeps
    no rule, so it brings no count; while an edit holds a line, that line is
    what the region says, and a count from an earlier save waits until the
    edit ends. A rule whose edited words give no planner spec says it stays as a
    note in this same region, but only when it has no fit and its taps to show. */
export function FitInPlace({
  fit,
  onPick,
  held,
  note,
}: {
  fit?: FitHereView | null
  onPick?: (choiceId: string) => void
  held?: string
  note?: string
}) {
  if (held || (note && !fit))
    return (
      <div role="status" style={SRC}>
        {held || note}
      </div>
    )
  return (
    <div role="status" style={fit ? FIT : undefined}>
      {fit?.body}
      {fit && fit.choices.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
          {fit.choices.map((c) => (
            <Button key={c.id} variant="chip" size="sm" onClick={() => onPick?.(c.id)}>
              {c.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  )
}

export function MemoryConsole({
  data,
  records,
  kept,
  onBringBack,
  onConfirm,
  onForget,
  onReEnable,
  onSavePref,
  onForgetPref,
  fitHere,
  onFitHere,
}: MemoryConsoleProps) {
  /* a bring-back takes its row away: focus moves on once the card shows it */
  const card = useRef<HTMLDivElement>(null)
  const broughtBack = useRef<{ match: string; index: number } | null>(null)
  useEffect(() => {
    const was = broughtBack.current
    if (!was || !card.current) return
    broughtBack.current = null
    focusAfterBringBack(card.current, was.match, was.index)
  }, [kept])
  /* a forget (or "not a rule") takes its row away too: focus moves to the row
     next to it, the row itself and none of its buttons, so a second Enter acts
     on nothing (task 91) */
  const forgot = useRef<{ row: Element; before: Element[] } | null>(null)
  const rowsNow = () => [...(card.current?.querySelectorAll('.set-row[tabindex]') ?? [])]
  const leaving = (from: Element) => {
    const row = from.closest('.set-row')
    if (row) forgot.current = { row, before: rowsNow() }
  }
  useEffect(() => {
    const was = forgot.current
    if (!was) return
    forgot.current = null
    if (was.row.isConnected) return
    const next = neighbourOf(was.before, was.row, rowsNow()) ?? card.current?.querySelector('h2')
    if (next instanceof HTMLElement) next.focus()
  }, [data])
  return (
    <div className="set-card" data-card="memory" ref={card}>
      <h2 tabIndex={-1}>{data.title}</h2>
      <div className="sub">
        {records?.on
          ? 'Everything here is learned from what you do and say — see it, correct it, or tell me to forget it. Your brain keeps it, and every change is saved here first.'
          : records
            ? 'Everything here is learned on this device from what you do and say — see it, correct it, or tell me to forget it. Your brain still receives a readable copy of your rules and week.'
            : 'Everything here is learned on this device from what you do and say — see it, correct it, or tell me to forget it. It stays on this device.'}
      </div>
      {records && (
        <div
          data-records={records.phase}
          style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0' }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600 }}>Where memory is kept</div>
            <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 1 }}>
              {records.copy}
            </div>
          </div>
          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
            {records.chip && (
              <span className="mono" style={{ ...CHIP, ...TINT[records.chip.tone] }}>
                {records.chip.label}
              </span>
            )}
            <Tgl on={records.on} onToggle={records.onToggle} title="keep memory in your brain" />
          </div>
        </div>
      )}

      {data.empty ? (
        <div className="sub" style={{ marginTop: 8 }}>
          still getting to know you — I'll pick things up as we go.
        </div>
      ) : (
        <>
          {data.taskRules.length > 0 && (
            <>
              <div className="mono" style={LABEL}>
                task rules
              </div>
              {data.taskRules.map((r) => (
                <TaskRuleRow
                  key={r.match}
                  r={r}
                  onConfirm={onConfirm}
                  onForget={(match, from) => {
                    leaving(from)
                    onForget(match)
                  }}
                />
              ))}
            </>
          )}

          {data.rhythm.length > 0 && (
            <>
              <div className="mono" style={LABEL}>
                your rhythm
              </div>
              {data.rhythm.map((r) => (
                <div key={`${r.claim}:${r.label}`} data-claim={r.claim} className="set-row">
                  <div style={{ minWidth: 0 }}>
                    <div className="rt">{r.label}</div>
                    <div className="rs">{r.value}</div>
                  </div>
                </div>
              ))}
              <div style={SRC}>from what you finished in the last four weeks, on this device.</div>
            </>
          )}

          {data.standingRules.length > 0 && (
            <>
              <div className="mono" style={LABEL}>
                your standing rules
              </div>
              {data.standingRules.map((r) => (
                <StandingRuleRow
                  key={`${r.pref.kind}:${r.match}`}
                  r={r}
                  onSave={onSavePref}
                  onForget={(pref, from) => {
                    leaving(from)
                    onForgetPref(pref)
                  }}
                  fit={fitHere?.match === r.match ? fitHere : null}
                  onFit={onFitHere}
                />
              ))}
            </>
          )}

          {data.pending.length > 0 && (
            <>
              <div className="mono" style={LABEL}>
                about to ask
              </div>
              {data.pending.map((p) => (
                <div key={p.match} data-claim="support" tabIndex={-1} className="set-row">
                  <div style={{ minWidth: 0 }}>
                    <div className="rt" style={{ fontWeight: 500 }}>
                      {p.offer}
                    </div>
                    <div className="rs">seen {p.support} times</div>
                  </div>
                  <div className="rc" style={{ gap: 10 }}>
                    <button
                      type="button"
                      className="mono"
                      style={PRIMARY}
                      onClick={() => onConfirm(p.rule)}
                    >
                      yes, always
                    </button>
                    <button
                      type="button"
                      className="mono"
                      style={BTN}
                      onClick={(e) => {
                        leaving(e.currentTarget)
                        onForget(p.match)
                      }}
                    >
                      not a rule
                    </button>
                  </div>
                </div>
              ))}
            </>
          )}

          {data.dismissed.length > 0 && (
            <>
              <div className="mono" style={LABEL}>
                not learning (your call)
              </div>
              {data.dismissed.map((m) => (
                <div key={m} data-claim="declined" className="set-row">
                  <div style={{ minWidth: 0 }}>
                    <div className="rt" style={{ fontWeight: 500 }}>
                      {m}
                    </div>
                    <div className="rs">you told me not to learn this</div>
                  </div>
                  <div className="rc">
                    <button
                      type="button"
                      className="mono"
                      style={BTN}
                      onClick={() => onReEnable(m)}
                    >
                      let me learn it
                    </button>
                  </div>
                </div>
              ))}
            </>
          )}
        </>
      )}

      {kept && kept.length > 0 && (
        <>
          <div className="mono" style={LABEL}>
            let go, kept for 30 days
          </div>
          {kept.map((k, index) => (
            <div key={`${k.pref?.kind ?? 'learned'}:${k.match}`} data-claim="kept" style={KEPT}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 500 }}>{k.match}</div>
                <div style={{ fontSize: 11.5, color: 'var(--mem-muted)', marginTop: 1 }}>
                  {k.value} · {k.when}
                </div>
              </div>
              <button
                type="button"
                className="mono"
                style={{ ...PRIMARY, color: 'var(--mem-gold)', marginLeft: 'auto', flex: 'none' }}
                onClick={() => {
                  broughtBack.current = { match: k.match, index }
                  onBringBack?.(k)
                }}
              >
                bring it back
              </button>
            </div>
          ))}
          <div style={SRC}>
            each one stays here for 30 days after it goes, so one tap brings it back.
          </div>
        </>
      )}
    </div>
  )
}

function TaskRuleRow({
  r,
  onConfirm,
  onForget,
}: {
  r: TaskRuleView
  onConfirm: (rule: LearnedRule) => void
  onForget: (match: string, from: Element) => void
}) {
  const [editing, setEditing] = useState(false)
  const [dur, setDur] = useState(r.rule.durationMin != null ? String(r.rule.durationMin) : '')
  const [win, setWin] = useState<TimeWindow | 'any'>(r.rule.window ?? 'any')
  const { rowRef, editorRef, fieldRef, editRef } = useEditorLayer(editing, () => setEditing(false))

  const save = () => {
    const durationMin = dur.trim() ? Math.max(5, Math.round(Number(dur))) : undefined
    const next: LearnedRule = { ...r.rule }
    if (durationMin != null && Number.isFinite(durationMin)) next.durationMin = durationMin
    else delete next.durationMin
    if (win === 'any') delete next.window
    else next.window = win
    onConfirm(next)
    setEditing(false)
  }

  return (
    <div
      ref={rowRef}
      data-claim="support"
      data-match={r.match}
      tabIndex={-1}
      className="set-row"
      style={{ alignItems: 'flex-start' }}
    >
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="rt">{r.title}</div>
        <div className="rs">{r.label}</div>
        <div style={SRC}>{r.claim}</div>
        {editing && (
          <div
            ref={editorRef}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              marginTop: 8,
              flexWrap: 'wrap',
            }}
          >
            <label
              className="mono"
              style={{
                fontSize: 10.5,
                color: 'var(--muted)',
                display: 'flex',
                gap: 4,
                alignItems: 'center',
              }}
            >
              min
              <input
                ref={fieldRef}
                type="number"
                min={5}
                step={5}
                aria-label={`edit rule: ${r.title}, minutes`}
                value={dur}
                onChange={(e) => setDur(e.target.value)}
                onKeyDown={(e) => {
                  /* the save hands focus to "edit" inside this keydown; without
                     preventDefault the same Enter would press it and reopen */
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    save()
                  }
                }}
                style={{
                  width: 56,
                  font: 'inherit',
                  fontSize: 11,
                  border: '1px solid var(--line)',
                  background: 'var(--bg)',
                  borderRadius: 6,
                  padding: '2px 6px',
                  color: 'var(--ink)',
                }}
              />
            </label>
            <select
              aria-label={`edit rule: ${r.title}, time of day`}
              value={win}
              onChange={(e) => setWin(e.target.value as TimeWindow | 'any')}
              className="mono"
              style={{
                fontSize: 11,
                border: '1px solid var(--line)',
                background: 'var(--bg)',
                borderRadius: 6,
                padding: '2px 6px',
                color: 'var(--ink)',
              }}
            >
              {WINDOWS.map((w) => (
                <option key={w} value={w}>
                  {w === 'any' ? 'any time' : w}
                </option>
              ))}
            </select>
            <button type="button" className="mono" style={PRIMARY} onClick={save}>
              save
            </button>
            <button type="button" className="mono" style={BTN} onClick={() => setEditing(false)}>
              cancel
            </button>
          </div>
        )}
      </div>
      {!editing && (
        <div className="rc" style={{ gap: 10 }}>
          <button
            ref={editRef}
            type="button"
            className="mono"
            style={BTN}
            onClick={() => setEditing(true)}
          >
            edit
          </button>
          <button
            type="button"
            className="mono"
            style={BTN}
            onClick={(e) => onForget(r.match, e.currentTarget)}
          >
            forget
          </button>
        </div>
      )}
    </div>
  )
}

function StandingRuleRow({
  r,
  onSave,
  onForget,
  fit,
  onFit,
}: {
  r: StandingRuleView
  onSave: (pref: PrefPayload) => unknown
  onForget: (pref: PrefPayload, from: Element) => void
  fit?: FitHereView | null
  onFit?: (choiceId: string) => void
}) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(r.value)
  /* task 234: the line a held key comes back with; the edit stays open */
  const [held, setHeld] = useState('')
  const closeEditor = () => {
    setHeld('')
    setEditing(false)
  }
  const { rowRef, editorRef, fieldRef, editRef } = useEditorLayer(editing, closeEditor)
  /* task 86: a note kept in your words says them once, in its title */
  const once = saysOnce(r.pref)
  const said =
    r.stated && !(once && r.stated.trim().toLowerCase() === r.match.trim().toLowerCase())
      ? `: "${r.stated}"`
      : ''
  const note = noSpecNote(r.pref)

  const save = () => {
    const v = value.trim()
    const out =
      v !== '' && v !== r.value ? onSave({ ...r.pref, value: v, stated: `${r.match} ${v}` }) : 0
    const line = typeof out === 'string' ? out : ''
    setHeld(line)
    if (!line) setEditing(false)
  }

  return (
    <div
      ref={rowRef}
      /* #71: a brain-only rule traces to the brain; a local one to your own words */
      data-claim={r.fromBrain ? 'brain' : 'stated'}
      data-match={r.match}
      tabIndex={-1}
      className="set-row"
      style={{ alignItems: 'flex-start' }}
    >
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="rt">{r.match}</div>
        {editing ? (
          <div
            ref={editorRef}
            style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}
          >
            <input
              ref={fieldRef}
              aria-label={`edit rule: ${r.match}`}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                /* as the task rule's field: the same Enter must not press "edit" */
                if (e.key === 'Enter') {
                  e.preventDefault()
                  save()
                }
              }}
              style={{
                font: 'inherit',
                fontSize: 12,
                border: '1px solid var(--line)',
                background: 'var(--bg)',
                borderRadius: 6,
                padding: '2px 8px',
                color: 'var(--ink)',
                minWidth: 120,
              }}
            />
            <button type="button" className="mono" style={PRIMARY} onClick={save}>
              save
            </button>
            <button type="button" className="mono" style={BTN} onClick={closeEditor}>
              cancel
            </button>
          </div>
        ) : (
          <>
            {!once && <div className="rs">{r.value}</div>}
            <div style={SRC}>
              {ruleSource(r)}
              {said}
            </div>
          </>
        )}
        {/* the row's one live region stands from the first paint: the held line,
            the count in place, or the note that the words give no planner spec.
            The same element either way, so it is never mounted afresh */}
        <FitInPlace fit={fit} onPick={onFit} held={held} note={note} />
      </div>
      {!editing && (
        <div className="rc" style={{ gap: 10 }}>
          <button
            ref={editRef}
            type="button"
            className="mono"
            style={BTN}
            onClick={() => setEditing(true)}
          >
            edit
          </button>
          <button
            type="button"
            className="mono"
            style={BTN}
            onClick={(e) => onForget(r.pref, e.currentTarget)}
          >
            forget
          </button>
        </div>
      )}
    </div>
  )
}

/* a rule's editor is a layer (task 91): "edit" puts focus in its first field,
   Escape cancels it (ahead of Settings' own Escape), and a save or a cancel
   brings focus back to that rule's "edit" */
function useEditorLayer(editing: boolean, close: () => void) {
  const rowRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<HTMLDivElement>(null)
  const fieldRef = useRef<HTMLInputElement>(null)
  const editRef = useRef<HTMLButtonElement>(null)
  useLayer(editing, {
    root: () => editorRef.current,
    close,
    scope: () => [rowRef.current],
    initial: () => fieldRef.current,
    returnTo: () => editRef.current,
  })
  return { rowRef, editorRef, fieldRef, editRef }
}
