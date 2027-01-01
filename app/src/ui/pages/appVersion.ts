/* Task 297: the version Settings names on its last line ("MEW 2026.12.1").
   The build stamps it from the desktop shell's own config (vite.config.ts
   reads desktop/src-tauri/tauri.conf.json), so the web build and the installer
   say the same. Inside the desktop app the shell's answer (the app namespace's
   getVersion, which reads that config's version) is the one the line settles
   on. Empty when the build was made without that file (the Docker image builds
   from app/ alone, where MEW_VERSION stands in), and then the line is left out. */

declare const __MEW_VERSION__: string | undefined

export const BUILD_VERSION: string = typeof __MEW_VERSION__ === 'string' ? __MEW_VERSION__ : ''

/** The version the line settles on: the shell's own answer when it gives
    one, else the build's. A call the shell refuses leaves the build's. */
export async function settleVersion(
  build: string,
  read: () => Promise<string | null>
): Promise<string> {
  try {
    return (await read()) || build
  } catch {
    return build
  }
}
