import { WEB_ORIGINS } from '../../adapters/brain/sidecar'

export const DESKTOP_BRAIN_ORIGINS = [
  ...WEB_ORIGINS.filter((origin) => origin !== 'https://accounts.google.com'),
  'http://localhost:3131',
  'http://127.0.0.1:3131',
]

export function desktopBrainAllowed(url: string): boolean {
  try {
    const { origin, protocol, hostname } = new URL(url)
    return (
      origin === location.origin ||
      DESKTOP_BRAIN_ORIGINS.includes(origin) ||
      (protocol === 'http:' && hostname === '127.0.0.1')
    )
  } catch {
    return false
  }
}
