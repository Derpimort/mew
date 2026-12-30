/* SEC (task 193): the page the desktop's OAuth loopback serves (desktopShell.ts,
   oauthLoopback). It has a module of its own, with no imports, so a browser row
   loads it exactly as served (e2e/oauth-landing.spec.ts). */

/* Served by the loopback for every hit. The token arrives in the URL
   FRAGMENT (implicit grant), which never reaches a server — this page
   forwards it as a query string so the listener can see it. Everything is
   inline (the one-shot listener serves no assets, and nothing on the key
   path may load off-machine), so the carbon/default-pet terminal values are
   frozen literals here. The script branches BEFORE claiming success: an
   error= outcome must never read as connected — but its fragment is still
   forwarded, so the app-side flow settles the same way a token does. */
export const OAUTH_RESPONSE_HTML = [
  '<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="dark"><title>MEW</title></head>',
  "<body style=\"margin:0;min-height:100vh;display:grid;place-items:center;background:#060708;color:#8f97a3;font-family:'JetBrains Mono',ui-monospace,'SF Mono',monospace;font-size:13px;line-height:1.9\">",
  '<main>',
  '<p style="margin:0"><span style="color:#e9b96b;font-weight:600">mew</span> <span style="color:#555c66">❯</span> <span id="m">finishing sign-in…</span></p>',
  '<p id="p" style="margin:6px 0 0;padding-left:6ch;color:#555c66;display:none">the key went straight to MEW on this device — it is gone from this tab’s address</p>',
  '</main>',
  '<script>',
  /* first, before anything can fail: the address keeps neither the token nor an
     error, so the address bar and the back button hold neither (the browser's
     visited-page list keeps the address as it landed, out of this page's reach) */
  'var h = location.hash.slice(1)',
  'var q = location.search.slice(1)',
  "history.replaceState(null, '', location.pathname)",
  "var r = h + '&' + q",
  "var m = document.getElementById('m')",
  'function done() {',
  '  if (/(^|&)error=/.test(r)) {',
  '    m.textContent = "that didn\'t go through — head back to MEW and try again"',
  "    m.style.color = '#ecedef'",
  '  } else if (/(^|&)(access_token|code)=/.test(r)) {',
  "    m.textContent = '✓ connected — you can close this tab'",
  "    m.style.color = '#d4c8a8'",
  "    document.getElementById('p').style.display = 'block'",
  '    setTimeout(() => window.close(), 400)',
  '  }',
  '}',
  "if (h) fetch('/?' + h).finally(done)",
  'else done()',
  '</scr' + 'ipt></body></html>',
].join('\n')
