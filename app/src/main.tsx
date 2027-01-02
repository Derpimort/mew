/* first: zod's config, ahead of any chunk that carries zod (SEC 3 rider) */
import './adapters/model/zodJitless'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './ui/tailwind.css'
import './ui/tokens.css'
import './ui/primitives/primitives.css'
import './ui/components/components.css'
import App from './App.tsx'
import { installLinkHook, isTauri } from './adapters/desktop'
import { useMew } from './state/store'
import { clearLinkNotice, linkPlaceOf, showLinkNotOpened } from './ui/linkNotice'

/* on the desktop, a link clicked in chat opens in the system browser (http
   and https only), and one that does not open says so under the chat box;
   in a browser tab this adds nothing */
installLinkHook((url, opened, place, link) =>
  opened ? clearLinkNotice() : showLinkNotOpened(url, linkPlaceOf(place), link)
)

if (isTauri()) {
  void import('./adapters/mcp/bridge').then(({ startMcpBridge }) =>
    startMcpBridge({
      isEnabled: () => useMew.getState().settings.mcpServer,
      isHydrated: () => useMew.getState().hydrated,
      onEnabledChange: (cb) =>
        useMew.subscribe((state, previous) => {
          if (state.settings.mcpServer !== previous.settings.mcpServer) cb(state.settings.mcpServer)
        }),
      onHydrated: (cb) =>
        useMew.subscribe((state, previous) => {
          if (state.hydrated !== previous.hydrated) cb()
        }),
      planMode: () => useMew.getState().settings.planMode,
    })
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
