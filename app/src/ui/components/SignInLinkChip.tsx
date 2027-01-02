/* "copy the sign-in link" (task 296), beside a tap that opened the system
   browser for a sign-in. While that sign-in waits, a tap puts the exact link
   it opened on the clipboard, for whichever browser or profile on this
   computer holds the account; the answer comes back to the same loopback.
   One line says where the link works and until when. Nothing shows when no
   sign-in for this provider waits, and on a chat card (its door) nothing
   shows unless that card's own tap is what waits. When the webview refuses
   the clipboard, the link shows in a read-only field that selects itself on
   focus, to copy by hand. */
import { useState, useSyncExternalStore } from 'react'
import {
  copySignInLink,
  signInDoors,
  signInLinkFor,
  signInLinks,
  subscribeSignInLinks,
} from '../../adapters/signInLink'
import { fmtTime, minOfDay } from '../../domain/time'
import { COPIED, COPY_BY_HAND } from '../copyWords'

export function SignInLinkChip({ host, door }: { host: string; door?: string }) {
  const all = useSyncExternalStore(subscribeSignInLinks, signInLinks, signInLinks)
  const held = useSyncExternalStore(subscribeSignInLinks, signInDoors, signInDoors)
  const link = signInLinkFor(host, all)
  /* the last tap's outcome, for the link it copied */
  const [copied, setCopied] = useState<{ url: string; ok: boolean } | null>(null)
  if (!link || (door !== undefined && !held.includes(door))) return null
  const outcome = copied?.url === link.url ? copied : null
  const lead = !outcome ? '' : `${outcome.ok ? COPIED : COPY_BY_HAND} `
  const line = `${lead}Works in any browser on this computer until ${fmtTime(minOfDay(new Date(link.until)))}.`
  return (
    <span
      className="mono"
      style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}
    >
      <button
        type="button"
        className="vis-chip det link-chip"
        onClick={() => {
          const url = link.url
          void copySignInLink(url).then((ok) => setCopied({ url, ok }))
        }}
      >
        copy the sign-in link
      </button>
      <span role="status" style={{ fontSize: 10.5, color: 'var(--ink)' }}>
        {line}
      </span>
      {outcome && !outcome.ok && (
        <input
          className="keyfield"
          readOnly
          aria-label="sign-in link"
          value={link.url}
          onFocus={(e) => e.currentTarget.select()}
          style={{ width: '100%' }}
        />
      )}
    </span>
  )
}
