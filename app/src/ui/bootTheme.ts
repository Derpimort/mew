/* Task 235: the theme a start paints before the stored settings are in.
   public/boot-theme.js reads the owner's choice before the first paint, from
   THEME_KEY, and marks <html> boot-white; App's root (and the boot curtain
   inside it) takes the theme from that mark until the store has loaded. Once
   it has, App keeps the theme it shows under the key: 'white' or 'carbon',
   nothing else (keptTheme), so a backup and the copy on disk need none of it. */
export type KeptTheme = 'carbon' | 'white'

export const THEME_KEY = 'mew-theme'

/** the theme for a stored setting: 'white' for white, 'carbon' for anything
    else, as App paints it (an older copy or a restored backup can hold any
    string there) */
export const keptTheme = (mode: unknown): KeptTheme => (mode === 'white' ? 'white' : 'carbon')

/** the theme the boot script marked on <html>, before the store has loaded */
export const bootTheme = (): KeptTheme =>
  document.documentElement.classList.contains('boot-white') ? 'white' : 'carbon'
