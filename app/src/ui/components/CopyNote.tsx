import type { KeptCopy } from '../../adapters/keepCopy'

/** Task 307, RED: today Settings says nothing after its download. */
export function CopyNote(_props: {
  kept: Exclude<KeptCopy, { kind: 'downloaded' }>
  reveal?: (file: string) => Promise<void>
}) {
  return null
}
