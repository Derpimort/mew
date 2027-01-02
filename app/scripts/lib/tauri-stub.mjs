/* A complete stand-in for the desktop shell's `window.__TAURI__` (withGlobalTauri)
   so the Tauri-only surfaces render in a plain headless browser. It covers the
   whole surface app/src/adapters/desktopShell.ts reads: fs, path, opener,
   window.getCurrentWindow, core.invoke, event.listen. A partial stub used to
   crash hydrate at `t.event.listen` (#31).
   Pass it to page.addInitScript(installTauriStub, options) BEFORE the first goto.
   Everything the app does through the shell is recorded on `window.__tauri`:
     invokes     [{ cmd, args }]   every core.invoke call
     openedUrls  [url]             opener.openUrl (the system browser)
     writes      number            fs.writeTextFile calls
     files       Map<path, text>   the fake Documents tree
     emit(name, payload)           fire a shell event at the app's listeners
     requestClose()                fire the window's close request (the app's
                                   close-time backup flush listens for it)
     refuseRelease  boolean        while true, set_capture_hotkey answers as the
                                   shell does when the OS refuses to release the
                                   key it holds (task 117)
     copies      [name]            each copy save_backup_copy saved (task 307),
                                   in Downloads, a taken name becoming "(2)"
     refuseCopy  string | null     while set, save_backup_copy refuses with it
     claudeProbe    object|undefined  what claude_probe answers (task 314): set it
                                   to stand in for the owner's install changing
                                   outside MEW, then check again
   options: { files?: Record<string,string>, oauthPort?: number, claudeProbe?: object } */

export function installTauriStub(options = {}) {
  const files = new Map(Object.entries(options.files ?? {}))
  const listeners = new Map() // name -> Set<cb>
  const closeHandlers = []
  const rec = {
    invokes: [],
    openedUrls: [],
    writes: 0,
    files,
    refuseRelease: false,
    copies: [],
    refuseCopy: null,
    claudeProbe: options.claudeProbe,
  }
  rec.emit = (name, payload) => {
    for (const cb of listeners.get(name) ?? []) cb({ payload })
  }
  rec.requestClose = async () => {
    for (const cb of closeHandlers) await cb({ preventDefault() {} })
  }
  window.__tauri = rec
  window.__TAURI_INTERNALS__ = {}
  window.__TAURI__ = {
    fs: {
      mkdir: async () => {},
      writeTextFile: async (p, text) => {
        files.set(p, text)
        rec.writes++
      },
      readTextFile: async (p) => {
        if (!files.has(p)) throw new Error(`ENOENT: ${p}`)
        return files.get(p)
      },
      readDir: async (dir) =>
        [...files.keys()]
          .filter((p) => p.startsWith(dir + '/'))
          .map((p) => ({ name: p.slice(dir.length + 1), isFile: true, isDirectory: false })),
      remove: async (p) => {
        files.delete(p)
      },
      /* each copy goes to a temp file first and is renamed over its name
         (DATA-SAFETY m2), so the fake tree moves it the way the shell does */
      rename: async (from, to) => {
        if (!files.has(from)) throw new Error(`ENOENT: ${from}`)
        files.set(to, files.get(from))
        files.delete(from)
      },
    },
    path: {
      BaseDirectory: { Document: 6 },
      documentDir: async () => '/home/user/Documents',
      join: async (...parts) => parts.join('/'),
    },
    opener: {
      openPath: async () => {},
      openUrl: async (url) => {
        rec.openedUrls.push(url)
      },
    },
    window: {
      getCurrentWindow: () => ({
        onCloseRequested: async (cb) => {
          closeHandlers.push(cb)
          return () => closeHandlers.splice(closeHandlers.indexOf(cb), 1)
        },
        destroy: async () => {},
      }),
    },
    core: {
      invoke: async (cmd, args) => {
        rec.invokes.push({ cmd, args })
        if (cmd === 'set_capture_hotkey' && rec.refuseRelease) {
          throw 'release refused: the OS kept the hotkey'
        }
        switch (cmd) {
          case 'plugin:oauth|start':
            return options.oauthPort ?? 17893
          case 'chatgpt_begin':
            /* the plan sign-in's link, form-encoded as the shell's Rust
               builds it (task 296's copy chip proof) */
            return `https://auth.openai.com/api/accounts/authorize?${new URLSearchParams({
              client_id: 'proof-client',
              response_type: 'code',
              redirect_uri: args.redirectUri,
              scope: 'openid profile email offline_access',
              state: args.stateValue,
              nonce: args.nonce,
              code_challenge_method: 'S256',
              code_challenge: args.challenge,
            })}`
          /* task 307: the shell writes a copy the owner asks for */
          case 'save_backup_copy': {
            if (rec.refuseCopy) throw rec.refuseCopy
            const n = rec.copies.filter((c) => c === args.name).length + 1
            rec.copies.push(args.name)
            const file = n === 1 ? args.name : args.name.replace(/\.json$/, ` (${n}).json`)
            return { file, folder: 'Downloads', path: `/Users/you/Downloads/${file}` }
          }
          case 'reveal_saved_copy':
            return null
          case 'claude_probe':
            return rec.claudeProbe
          case 'brain_endpoint':
            return null
          case 'brain_status':
            return ''
          default:
            return undefined
        }
      },
    },
    event: {
      listen: async (name, cb) => {
        if (!listeners.has(name)) listeners.set(name, new Set())
        listeners.get(name).add(cb)
        return () => listeners.get(name)?.delete(cb)
      },
    },
  }
}
