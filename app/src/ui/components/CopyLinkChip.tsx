/* "copy link" (task 312): a stub for the rows, red first. The chip itself
   comes in the next commit. */
import type { ReactNode } from 'react'

export interface CopyLinkChipProps {
  url: string
  what: string
  look?: 'card' | 'row'
}

export function CopyLinkChip(props: CopyLinkChipProps) {
  return props.url ? null : null
}

export function InlineLinkCopy({ children }: { url: string; what: string; children: ReactNode }) {
  return <>{children}</>
}
