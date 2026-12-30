/* Task 235: what the 'mew-theme' key keeps for the next start's first paint. */
export type KeptTheme = 'carbon' | 'white'

/** stub (rows first): hands back what it is given */
export const keptTheme = (mode: unknown): KeptTheme => mode as KeptTheme
