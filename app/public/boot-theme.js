/* Task 235: a start paints the theme the owner chose from its first frame.
   The app keeps that choice under 'mew-theme' (App.tsx writes it once the
   stored settings are in: 'white' or 'carbon', and nothing else). This
   script runs in the page's head, before the first paint, and marks the page
   when the choice is white: tokens.css paints the page in that theme, and
   the boot curtain takes it from the mark until the store has loaded. A
   plain script of the page's own origin, so both content policies let it
   run (script-src 'self'). */
try {
  if (localStorage.getItem('mew-theme') === 'white')
    document.documentElement.classList.add('boot-white')
} catch {
  /* a storage that refuses: carbon, the default, until the store loads */
}
