/* "copy command" (task 314), beside a command the Claude plan card shows: a tap puts
   that exact command on the clipboard, the string the card shows as code, so the
   owner pastes it into PowerShell or a terminal as written. MEW never runs it. The
   command lives in the chip alone: no store, no log, no chat, no backup. When the
   webview refuses the clipboard, the command shows in a read-only field that takes
   focus and selects itself, to copy by hand. The look and the clipboard write are
   the copy-link chip's (task 312, clipboard.ts), the card's other copy. */
import { useState } from 'react'
import { CLAUDE_COMMAND_BY_HAND, CLAUDE_COMMAND_COPIED } from '../../adapters/model/claudeProbe'
import { copyText } from '../../adapters/clipboard'

export interface CommandCopyChipProps {
  /** the command exactly as the card shows it: the chip copies this string */
  command: string
  /** what the command does, in the chip's spoken name ("copy command: update Claude Code") */
  what: string
  /** the clipboard write; false when the webview refuses it */
  copy?: (text: string) => Promise<boolean>
}

export function CommandCopyChip({ command, what, copy = copyText }: CommandCopyChipProps) {
  /* the last copy's outcome, for this command */
  const [copied, setCopied] = useState<{ command: string; ok: boolean } | null>(null)
  const outcome = copied?.command === command ? copied : null
  return (
    <span className="cmd-copy">
      <button
        type="button"
        className="vis-chip det link-chip"
        aria-label={`copy command: ${what}`}
        value={command}
        onClick={() => void copy(command).then((ok) => setCopied({ command, ok }))}
      >
        copy
      </button>
      <span role="status" className="cmd-copy-said">
        {!outcome ? '' : outcome.ok ? CLAUDE_COMMAND_COPIED : CLAUDE_COMMAND_BY_HAND}
      </span>
      {outcome && !outcome.ok && (
        <input
          className="keyfield cmd-copy-field"
          readOnly
          aria-label={`command: ${what}`}
          value={command}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </span>
  )
}
