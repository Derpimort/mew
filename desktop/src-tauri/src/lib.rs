mod chatgpt;
mod claude;
mod mcp;
mod secrets;

use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;
use tauri_plugin_updater::{Update, UpdaterExt};

/* A downloaded update parks here until the human says "restart" — the shell
   never installs out from under a running week. */
struct PendingUpdate(Mutex<Option<(Update, Vec<u8>)>>);

#[tauri::command]
async fn apply_update(
    app: AppHandle,
    state: tauri::State<'_, PendingUpdate>,
) -> Result<(), String> {
    let staged = state.0.lock().expect("update lock").take();
    let Some((update, bytes)) = staged else {
        return Err("no update staged".into());
    };
    /* The install, then what its answer asks (mew_agent::install_in_order,
       whose rows give each case):
       - Windows: install() hands off to the installer and exits the app, as
         std::process::exit with no RunEvent::Exit, so the updater's
         on_before_exit hook (set in setup) runs shut_down first. This async
         command runs off the main thread, so the hook's wait for the
         webview's backup answer can end in that answer. An installer that
         failed to start after the hook (the brain stopped, the tray and the
         single-instance lock went with the updater's cleanup) starts MEW
         again, whole, and its launch check downloads the update and offers
         it again.
       - macOS and Linux (task 301): install() answers once the new version is
         in place (the bundle swapped, dpkg done) and leaves the restart to
         MEW. MEW claims the exit, runs shut_down as a quit does, then
         restarts through Tauri's exit, whose cleanup lets go of the
         single-instance lock before the new process starts. A quit that
         lands after the claim (during the flush, FLUSH_WAIT at most) is held
         and starts nothing, so the exit ends in the restart, not a quit:
         nothing here may set `done` before the restart, or such a quit would
         end MEW with no restart queued (ExitFlags' rows). A quit already on
         its way when the install answers keeps its exit, and the next start
         runs the new version. The install, with the owner's password on
         Linux, waits on a blocking thread, not the async runtime's.
       An install error restarts nothing there: the page shows its words. */
    let install = move || {
        let exit = app.state::<ExitState>();
        mew_agent::install_in_order(
            cfg!(windows),
            &exit.exits,
            || update.install(bytes),
            || exit.installing.load(Ordering::SeqCst),
            || shut_down(&app, true),
            || app.request_restart(),
        )
        .map_err(|e| e.to_string())
    };
    #[cfg(windows)]
    let answer = install();
    #[cfg(not(windows))]
    let answer = tauri::async_runtime::spawn_blocking(install)
        .await
        .unwrap_or_else(|e| Err(e.to_string()));
    answer
}

/* ── the way out (task 188) ─────────────────────────────────────────────
   Every exit takes one routine, `shut_down`: it asks the webview to write the
   backup that waits (FLUSH_WAIT at most), then stops the Claude child, the MCP
   server and the brain sidecar. Its callers:
   - the tray's "quit MEW" and the macOS app menu's Quit: both call app.exit,
     and its ExitRequested holds the exit while the routine runs on a thread of
     its own (the webview's answer travels through the main thread);
   - an update's install on Windows: the updater's on_before_exit hook (an
     installer that then fails to start restarts MEW, see apply_update);
   - an update's install on macOS and Linux: apply_update itself, once the
     new version is in place, and then it restarts MEW;
   - RunEvent::Exit, for every other end of the event loop (a Quit from the
     macOS Dock, a Windows shutdown): the children stop there. The webview can
     no longer answer at that point, so the flush is the one step it skips.
   A hard end of MEW (End task, a crash) takes no route at all. On Windows the
   brain and Claude Code sit in MEW's job (ProcessJob), which ends them with
   MEW. On macOS and Linux they keep running until stopped: gbrain's own
   parent watchdog covers its stdio mode alone, and MEW runs `serve --http`. */

/// How long an exit waits for the webview to write the backup that waits.
const FLUSH_WAIT: Duration = Duration::from_secs(3);

#[derive(Default)]
struct ExitState {
    /// whether an exit is on its way (a second quit while it runs adds
    /// nothing) and whether its routine has run (the next ExitRequested lets
    /// MEW go): mew_agent::ExitFlags, whose rows give each case
    exits: mew_agent::ExitFlags,
    /// the updater's on_before_exit hook has run: an install that fails
    /// after it restarts MEW (apply_update)
    installing: AtomicBool,
    /// the webview's answer to mew://flush-backup, while one is awaited
    answer: Mutex<Option<mpsc::Sender<()>>>,
}

/// On Windows, MEW's job (task 188): the brain and Claude Code go in it as
/// they start, and closing it at MEW's end, however MEW ends, ends them.
/// `None` elsewhere.
struct ProcessJob(Option<mew_agent::KillOnClose>);

/// The webview's answer to mew://flush-backup: the backup that waited is
/// written, or none waited. The exit goes on at once.
#[tauri::command]
fn backup_flushed(exit: tauri::State<'_, ExitState>) {
    let answer = exit.answer.lock().expect("exit lock").take();
    if let Some(answer) = answer {
        let _ = answer.send(());
    }
}

/* ── a copy the owner asks for (task 307) ──────────────────────────────
   Settings' "download" and the chat line's "download a copy" hand the export
   here, and the shell writes the file itself (mew_agent::save_copy, whose rows
   give each case): in Downloads, or Documents/MEW when there is none, under
   the day's name or the next free "(n)" one, never over a file that is there.
   So MEW knows where the copy landed, and a write that fails says why. "show
   in folder" reveals only a path this run saved. No plugin permission is
   involved: the webview asks these two app commands and nothing else, and the
   reveal is the opener crate's own Rust call. */

/// The copies this run saved, the only paths reveal_saved_copy shows.
#[derive(Default)]
struct SavedCopies(Mutex<Vec<PathBuf>>);

/// A saved copy, as the webview gets it: `folder` is the words stored text
/// uses ("Downloads", "Documents/MEW"); `path` is for the confirmation while it
/// is on screen, as it carries the system user's name.
#[derive(serde::Serialize)]
struct SavedCopy {
    file: String,
    folder: &'static str,
    path: String,
}

#[tauri::command]
async fn save_backup_copy(
    app: AppHandle,
    saved: tauri::State<'_, SavedCopies>,
    name: String,
    json: String,
) -> Result<SavedCopy, String> {
    let day = mew_agent::copy_day(&name).ok_or("MEW names its copies by their day")?;
    let paths = app.path();
    let folder = mew_agent::copy_folder(paths.download_dir().ok(), paths.document_dir().ok())
        .map_err(|e| e.to_string())?;
    let path = mew_agent::save_copy(&folder.path, day, &json).map_err(|e| e.to_string())?;
    let file = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let shown = path.to_string_lossy().into_owned();
    saved.0.lock().expect("copies lock").push(path);
    Ok(SavedCopy {
        file,
        folder: folder.words,
        path: shown,
    })
}

/// "show in folder": the folder opens with the copy selected, for a copy this
/// run saved under `file`. Any other name is refused with no words of the
/// system's, which could name a path; the webview says where the copy is.
#[tauri::command]
async fn reveal_saved_copy(
    saved: tauri::State<'_, SavedCopies>,
    file: String,
) -> Result<(), String> {
    let path = mew_agent::saved_path(&saved.0.lock().expect("copies lock"), &file).cloned();
    let Some(path) = path else {
        return Err("saved before MEW started".into());
    };
    tauri_plugin_opener::reveal_item_in_dir(path).map_err(|_| "the folder stayed closed".into())
}

/// Stops the Claude child, the MCP server and the brain sidecar. Safe to run
/// any number of times.
fn stop_children(app: &AppHandle) {
    claude::kill_on_exit(app);
    if let Ok(mut server) = app.state::<mcp::McpServerState>().0.try_lock() {
        drop(server.take());
    }
    /* shutting_down first, so manage_brain starts no new brain and ends one
       it stores after this point. The taken child is bound first so the
       MutexGuard temporary drops at the end of its own statement, before
       `state` (E0597 otherwise). */
    let state = app.state::<BrainState>();
    state.shutting_down.store(true, Ordering::SeqCst);
    let child = state.child.lock().expect("child lock").take();
    if let Some(child) = child {
        let _ = child.kill();
    }
}

/// The one shutdown routine. With `flush`, the webview is asked first for the
/// backup that waits and answered within FLUSH_WAIT, so call it that way only
/// off the main thread, where the answer can arrive. The children stop after,
/// answered or not.
fn shut_down(app: &AppHandle, flush: bool) {
    let exit = app.state::<ExitState>();
    let answered = mew_agent::exit_in_order(
        |answer| {
            if !flush {
                return false;
            }
            *exit.answer.lock().expect("exit lock") = Some(answer);
            app.emit("mew://flush-backup", ()).is_ok()
        },
        FLUSH_WAIT,
        || stop_children(app),
    );
    exit.answer.lock().expect("exit lock").take();
    /* review m1: a field report can tell a bound that ran out from a backup
       that answered */
    if flush && !answered {
        eprintln!("mew: the exit went on with no backup answer within {FLUSH_WAIT:?}");
    }
}

/// macOS: the app menu's Quit (and ⌘Q) takes the tray's way out. The default
/// Quit is the system's terminate:, which ends the event loop at once (a
/// RunEvent::Exit with no ExitRequested before it), where the webview can no
/// longer write the backup that waits. The new item keeps the old one's name
/// and shortcut, and sits where it sat, last in the app menu.
#[cfg(target_os = "macos")]
fn route_app_menu_quit(app: &tauri::App) -> tauri::Result<()> {
    let Some(menu) = app.menu() else {
        return Ok(());
    };
    let Some(first) = menu.items()?.into_iter().next() else {
        return Ok(());
    };
    let Some(app_menu) = first.as_submenu() else {
        return Ok(());
    };
    for item in app_menu.items()? {
        let Some(quit) = item.as_predefined_menuitem() else {
            continue;
        };
        let text = quit.text()?;
        if text.starts_with("Quit") {
            app_menu.remove(quit)?;
            app_menu.append(&MenuItem::with_id(
                app,
                "app-quit",
                text,
                true,
                Some("CmdOrCtrl+Q"),
            )?)?;
            app.on_menu_event(|app, event| {
                if *event.id() == "app-quit" {
                    app.exit(0);
                }
            });
            break;
        }
    }
    Ok(())
}

/* Clicking a native nudge toast must bring the week back: show (hidden),
   unminimize (taskbar), focus (raise). One app command keeps window ops in
   the shell — the webview's notification click route (#216) invokes it
   without any extra core:window capability grants. Best-effort on purpose:
   a window op the platform refuses must never surface as an error. The tray
   routes (#283), a second launch (task 187, the single-instance plugin in
   run) and a Dock reopen on macOS (run's RunEvent::Reopen) share this exact
   logic, so it lives in a plain fn. */
fn focus_main(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

#[tauri::command]
fn focus_main_window(app: AppHandle) {
    focus_main(&app);
}

/* ── system tray (#283): the app you never open because it's already there ──
   The shell owns only plumbing — a state-dot icon, a tooltip line, a menu of
   remote controls. Every menu action is an event the WEBVIEW owns the
   semantics of (`mew://tray`); the shell never mutates the week. What the
   dot/tooltip say is decided webview-side too (domain/tray.ts, where the
   test suite lives) and pushed through `update_tray`, diff-gated there. */

struct TrayHandle(Mutex<Option<TrayIcon>>);

/// The three dot variants, embedded at compile time (pre-rendered beside the
/// shell icons; colors are the frozen default-pet tokens — pa/pb/muted —
/// same move as the OAuth landing page's frozen terminal values). An unknown
/// state falls back to idle rather than erroring: the tray must never break
/// the week.
fn tray_image(state: &str) -> tauri::Result<Image<'static>> {
    let bytes: &[u8] = match state {
        "focus" => include_bytes!("../icons/tray/focus.png"),
        "rest" => include_bytes!("../icons/tray/rest.png"),
        _ => include_bytes!("../icons/tray/idle.png"),
    };
    Image::from_bytes(bytes)
}

/* The webview pushes (state, tooltip) when the dial's focus block changes —
   it diffs before invoking, so this fires on transitions, not every tick.
   Best-effort by design: set_tooltip is a no-op on some Linux trays, and a
   platform refusing tray chrome must never surface as an error. */
#[tauri::command]
fn update_tray(tray: tauri::State<'_, TrayHandle>, state: String, tooltip: String) {
    let guard = tray.0.lock().expect("tray lock");
    let Some(icon) = guard.as_ref() else { return };
    if let Ok(img) = tray_image(&state) {
        let _ = icon.set_icon(Some(img));
    }
    let _ = icon.set_tooltip(Some(&tooltip));
}

/// Build the tray: idle dot, remote-control menu, left-click = quick capture.
/// Menu on every platform (Linux trays are menu-only; macOS reaches quick
/// capture through its menu item); `show_menu_on_left_click(false)` keeps
/// left-click a direct action where the platform delivers clicks (Windows,
/// macOS) — right-click carries the menu there.
fn build_tray(app: &tauri::App) -> tauri::Result<TrayIcon> {
    let quick = MenuItem::with_id(app, "quick-capture", "quick capture", true, None::<&str>)?;
    let start = MenuItem::with_id(app, "start-next", "start next block", true, None::<&str>)?;
    let done = MenuItem::with_id(app, "done", "mark current done", true, None::<&str>)?;
    let open = MenuItem::with_id(app, "open", "open MEW", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "quit MEW", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&quick, &start, &done, &sep, &open, &quit])?;

    TrayIconBuilder::with_id("mew-tray")
        .icon(tray_image("idle")?)
        .tooltip("MEW") // pre-first-push placeholder; the webview's first tick replaces it
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            match event.id().as_ref() {
                /* the real exit: app.exit's ExitRequested (in run, below) runs
                   shut_down, the backup that waits and then the brain and
                   Claude Code, before MEW ends; hide-to-tray never comes here */
                "quit" => app.exit(0),
                "open" => {
                    focus_main(app);
                    let _ = app.emit("mew://tray", "open");
                }
                "quick-capture" => {
                    focus_main(app);
                    let _ = app.emit("mew://tray", "quick-capture");
                }
                /* remote controls: the webview routes these through the same
                   executor door its own UI uses — never a second path */
                id @ "start-next" | id @ "done" => {
                    let _ = app.emit("mew://tray", id);
                }
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| {
            /* click = quick capture (v0.5 headliner): raise the week and let
               the webview open its capture overlay */
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                focus_main(app);
                let _ = app.emit("mew://tray", "quick-capture");
            }
        })
        .build(app)
}

/* ── OS-global quick-capture hotkey (#284) ──────────────────────────────
   The webview owns the binding (Settings.globalCaptureHotkey) and pushes it
   through one command on hydrate and on rebind; the shell owns only the OS
   registration. A trigger rides the EXACT tray route (#283) — focus, then
   `mew://tray` 'quick-capture' — so the overlay's idempotent open is the
   double-fire guard when MEW is already focused. MEW registers exactly one
   global shortcut, held here so a rebind can release its predecessor. */

struct CaptureHotkey(Mutex<Option<Shortcut>>);

fn register_capture(app: &AppHandle, shortcut: Shortcut) -> Result<(), String> {
    app.global_shortcut()
        .on_shortcut(shortcut, |app, _shortcut, event| {
            if event.state() == ShortcutState::Pressed {
                focus_main(app);
                let _ = app.emit("mew://tray", "quick-capture");
            }
        })
        .map_err(|e| e.to_string())
}

/// Rebind (accel), or release (None). A refused registration — the binding
/// owned by another app, or an accelerator that doesn't parse — returns the
/// error to the caller and re-registers the previous binding, so the key
/// that worked keeps working while Settings says so kindly. Never panics:
/// a hotkey the OS withholds must leave the week untouched.
#[tauri::command]
fn set_capture_hotkey(
    app: AppHandle,
    state: tauri::State<'_, CaptureHotkey>,
    accel: Option<String>,
) -> Result<(), String> {
    /* parse before touching the OS — a malformed accelerator must not cost
       the binding that already works */
    let next = match accel.as_deref() {
        Some(s) => Some(s.parse::<Shortcut>().map_err(|e| e.to_string())?),
        None => None,
    };
    let mut current = state.0.lock().expect("hotkey lock");
    /* null = disabled; the in-app hotkey carries on. The rollback makes
       "keeps the old binding" true at the OS, not just in Settings */
    mew_agent::rebind(
        &mut *current,
        next,
        |p| app.global_shortcut().unregister(p).map_err(mew_agent::release_refused),
        |s| register_capture(&app, s),
    )
}

/* ── gbrain sidecar: the brain that ships invisibly ─────────────────────
   The installer bundles a bun-compiled `gbrain` binary; the shell owns its
   whole lifecycle against an app-managed PGLite brain under
   app_data_dir()/brain. The webview never spawns anything — it receives
   {url, token} over one handshake (event + pull command) and talks plain
   HTTP from there. A dead brain never blocks the week (MEW's keyless floor
   carries it) but is never invisible either: mew://brain-status reports each
   lifecycle beat so Settings can show it. A user who already runs their own
   gbrain opts in via Settings, which outranks the sidecar in the webview. */

const SIDECAR: &str = "gbrain";
/// after this many unexpected exits the shell gives up — floor takes over,
/// and the webview hears "unavailable" rather than silence
const MAX_RESTARTS: u32 = 3;
/// a run that stayed connected at least this long before dying was healthy,
/// not flapping — its death refunds the restart budget so an all-day session
/// self-heals isolated disconnects (#249); a rapid flapper never earns the
/// uptime and still converges to the floor after MAX_RESTARTS back-to-back deaths
const HEALTHY_UPTIME: Duration = Duration::from_secs(120);
/// PGLite's first boot loads WASM and writes a fresh datadir — generous on purpose
const PORT_WAIT: Duration = Duration::from_secs(90);

#[derive(Clone, serde::Serialize)]
struct BrainEndpoint {
    url: String,
    token: String,
}

#[derive(Default)]
struct BrainState {
    endpoint: Mutex<Option<BrainEndpoint>>,
    /// last lifecycle beat ("starting" / "connected" / "retrying" /
    /// "unavailable"; "" before the first) — the pull side of
    /// mew://brain-status, for a webview that mounts or reloads after
    /// beats fired (the manager thread never re-emits)
    status: Mutex<String>,
    child: Mutex<Option<CommandChild>>,
    shutting_down: AtomicBool,
}

#[tauri::command]
fn brain_endpoint(state: tauri::State<'_, BrainState>) -> Option<BrainEndpoint> {
    state.endpoint.lock().expect("brain lock").clone()
}

#[tauri::command]
fn brain_status(state: tauri::State<'_, BrainState>) -> String {
    state.status.lock().expect("brain status lock").clone()
}

/// Ask the OS for a free loopback port. `gbrain serve --port 0` falls back
/// to its default (3131), so the shell must choose; the tiny window between
/// drop and reuse is acceptable on a single user machine.
fn free_port() -> std::io::Result<u16> {
    Ok(TcpListener::bind(("127.0.0.1", 0))?.local_addr()?.port())
}

/// One short-lived gbrain run (init / auth) against the app's brain home.
/// stdin is a pipe, never a TTY — gbrain's interactive prompts (including
/// its self-upgrade offer) cannot fire, and `serve` below inherits the same
/// guarantee; MEW's updater is the only thing that ships new sidecars.
async fn gbrain_once(app: &AppHandle, home: &str, args: &[&str]) -> Result<String, String> {
    let out = app
        .shell()
        .sidecar(SIDECAR)
        .map_err(|e| e.to_string())?
        .args(args)
        .env("GBRAIN_HOME", home)
        .output()
        .await
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(format!(
            "gbrain {} exited {:?}: {}",
            args.first().unwrap_or(&""),
            out.status.code(),
            String::from_utf8_lossy(&out.stderr).chars().take(400).collect::<String>(),
        ));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

/// First run init → fresh per-launch token → serve on a shell-chosen port.
/// Returns once the port accepts TCP (the webview's BrainPort does real
/// /health probes from there on).
async fn spawn_brain(
    app: &AppHandle,
    home: &str,
) -> Result<(BrainEndpoint, CommandChild, tauri::async_runtime::Receiver<CommandEvent>), String> {
    /* first run: a brain home without a config gets a keyless PGLite brain —
       embeddings stay off (no key to embed with); gbrain's keyword search
       still serves recall, exactly the adapter's fallback path */
    if !Path::new(home).join(".gbrain").join("config.json").exists() {
        gbrain_once(app, home, &["init", "--pglite", "--non-interactive", "--no-embedding"]).await?;
    }

    /* fresh token every launch, revoke-then-create: self-healing against a
       restored/wiped brain DB, and no plaintext secret ever touches disk.
       Both runs open PGLite, so they must finish before serve takes the lock.
       --takes-holders is the default value, passed explicitly because the
       pinned CLI mis-parses a bare `auth create <name>` (flag index -1 makes
       its positional scan exclude the name itself). */
    let _ = gbrain_once(app, home, &["auth", "revoke", "mew-desktop"]).await;
    let minted =
        gbrain_once(app, home, &["auth", "create", "mew-desktop", "--takes-holders", "world"]).await?;
    let token = minted
        .lines()
        .map(str::trim)
        .find(|l| l.starts_with("gbrain_"))
        .ok_or("gbrain auth create printed no token")?
        .to_string();

    let port = free_port().map_err(|e| e.to_string())?;
    let (mut rx, child) = app
        .shell()
        .sidecar(SIDECAR)
        .map_err(|e| e.to_string())?
        .args(["serve", "--http", "--port", &port.to_string(), "--suppress-bootstrap-token"])
        .env("GBRAIN_HOME", home)
        .spawn()
        .map_err(|e| e.to_string())?;
    /* on Windows, into MEW's job at once: End task on MEW ends this brain too */
    if let Some(job) = app.state::<ProcessJob>().0.as_ref() {
        job.adopt_pid(child.pid());
    }

    /* handshake = the chosen port accepting; drain the event channel while
       waiting so the child's stdio pipes can never fill and stall it */
    let deadline = Instant::now() + PORT_WAIT;
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    loop {
        while let Ok(ev) = rx.try_recv() {
            if let CommandEvent::Terminated(p) = ev {
                return Err(format!("gbrain serve exited during startup: {:?}", p.code));
            }
        }
        if TcpStream::connect_timeout(&addr, Duration::from_millis(300)).is_ok() {
            break;
        }
        if Instant::now() > deadline {
            let _ = child.kill();
            return Err("gbrain serve never opened its port".into());
        }
        tokio::time::sleep(Duration::from_millis(250)).await;
    }

    Ok((
        BrainEndpoint { url: format!("http://127.0.0.1:{port}"), token },
        child,
        rx,
    ))
}

/// Whole-lifecycle manager: spawn, hand the endpoint to the webview, park on
/// the event stream, respawn on unexpected death (fresh port + token each
/// time), give up after MAX_RESTARTS — still no error theater, but never
/// silent: every lifecycle beat is emitted as mew://brain-status ("starting" /
/// "retrying" / "unavailable"; connected is the mew://brain-endpoint handshake
/// itself) and kept in BrainState for the brain_status pull, so any webview —
/// even one that mounts late or reloads — can answer "is my brain on?" (#249).
fn manage_brain(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let Ok(data_dir) = app.path().app_data_dir() else { return };
        let home_path = data_dir.join("brain");
        if std::fs::create_dir_all(&home_path).is_err() {
            return;
        }
        let home = home_path.to_string_lossy().into_owned();
        /* each beat is stored AND emitted: the event serves a live webview,
           the stored copy serves the brain_status pull — a webview that
           mounts after "starting" (React boots slower than this thread) or
           reloads after the give-up must not miss the lifecycle. Plain
           strings keep the webview decoupled from Rust types. */
        let beat = |status: &str| {
            *app.state::<BrainState>().status.lock().expect("brain status lock") =
                status.to_string();
            let _ = app.emit("mew://brain-status", status);
        };
        /* the budget refunds after a healthy run (see HEALTHY_UPTIME): a
           brain that ran for hours and then hit one transient death is
           self-healed for the whole session, while a rapid flapper never
           earns the uptime and still converges to the floor after
           MAX_RESTARTS back-to-back deaths; relaunching MEW renews it too */
        let mut restarts: u32 = 0;
        loop {
            let state = app.state::<BrainState>();
            if state.shutting_down.load(Ordering::SeqCst) {
                return;
            }
            beat("starting");
            match spawn_brain(&app, &home).await {
                Err(e) => eprintln!("mew: brain sidecar unavailable: {e}"),
                Ok((endpoint, child, mut rx)) => {
                    *state.child.lock().expect("child lock") = Some(child);
                    /* an exit whose stop_children ran while this brain was
                       starting: the brain ends here, as the exit asked */
                    if state.shutting_down.load(Ordering::SeqCst) {
                        let late = state.child.lock().expect("child lock").take();
                        if let Some(late) = late {
                            let _ = late.kill();
                        }
                        return;
                    }
                    *state.endpoint.lock().expect("brain lock") = Some(endpoint.clone());
                    /* stored only, never a beat event: the endpoint handshake
                       below is the one connected signal (it carries the keys) */
                    *state.status.lock().expect("brain status lock") = "connected".to_string();
                    let _ = app.emit("mew://brain-endpoint", endpoint);
                    /* park here for the life of the process, draining stdio */
                    let up_since = Instant::now();
                    while let Some(ev) = rx.recv().await {
                        if matches!(ev, CommandEvent::Terminated(_)) {
                            break;
                        }
                    }
                    *state.endpoint.lock().expect("brain lock") = None;
                    *state.child.lock().expect("child lock") = None;
                    /* an isolated death after a long healthy run is exactly the
                       disconnect #249 wants self-healed, not flapping — refund
                       the budget so this counts as a fresh first retry */
                    if up_since.elapsed() >= HEALTHY_UPTIME {
                        restarts = 0;
                    }
                }
            }
            if state.shutting_down.load(Ordering::SeqCst) {
                return;
            }
            restarts += 1;
            if restarts > MAX_RESTARTS {
                eprintln!("mew: brain sidecar gave up after {MAX_RESTARTS} restarts — running on the floor");
                beat("unavailable");
                return;
            }
            beat("retrying");
            tokio::time::sleep(Duration::from_secs(1 << restarts.min(4))).await;
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        /* one MEW at a time (task 187). FIRST, before every other plugin and
           before setup starts the brain: a second launch (the Start menu while
           MEW sits in the tray, a shortcut, the installer's "run now") hands
           its arguments to this process and exits there, and this window comes
           forward, shown from the tray, unminimised and focused. A second
           process would revoke this one's brain token (spawn_brain's `auth
           revoke`), open the brain store this one holds, and add a second
           tray icon, hotkey and backup writer. */
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            focus_main(app);
        }))
        .plugin(tauri_plugin_fs::init())
        /* the plugin's own link script stays off: MEW's click hook (desktop.ts
           installLinkHook) opens http and https links and nothing else */
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(tauri_plugin_oauth::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        /* the brain sidecar's spawn. Its init script cannot be switched off: on
           document.body it cancels each target=_blank web link click and asks
           for shell.open, which the capability never grants, so it opens
           nothing. MEW's click hook listens in the capture phase at the window,
           ahead of it, and opens the link (desktopShell.ts installLinkHook) */
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        /* no ambient handler: the capture hotkey is registered with its own
           handler in set_capture_hotkey, the only shortcut MEW ever holds */
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(PendingUpdate(Mutex::new(None)))
        .manage(BrainState::default())
        .manage(TrayHandle(Mutex::new(None)))
        .manage(CaptureHotkey(Mutex::new(None)))
        .manage(mcp::McpServerState::default())
        .manage(chatgpt::ChatGptState::default())
        .manage(claude::ClaudeState::default())
        .manage(ExitState::default())
        .manage(SavedCopies::default())
        .manage(ProcessJob(mew_agent::KillOnClose::new()))
        .invoke_handler(tauri::generate_handler![
            apply_update,
            backup_flushed,
            brain_endpoint,
            brain_status,
            claude::claude_probe,
            claude::claude_send,
            claude::claude_start,
            claude::claude_stop,
            chatgpt::chatgpt_access_token,
            chatgpt::chatgpt_begin,
            chatgpt::chatgpt_exchange,
            chatgpt::chatgpt_sign_out,
            chatgpt::chatgpt_status,
            focus_main_window,
            mcp::mcp_respond,
            mcp::mcp_server_set_enabled,
            reveal_saved_copy,
            save_backup_copy,
            set_capture_hotkey,
            update_tray
        ])
        /* closing the window hides to the tray — the process (sync ticks,
           sidecar, metronome) lives on. `quit MEW` in the tray menu is the
           real exit. Fires for every close route (X button, Alt-F4, taskbar);
           the webview's close listener only flushes the backup, it never
           destroys the window. */
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .setup(|app| {
            if app
                .state::<chatgpt::ChatGptState>()
                .initialize(app.handle())
                .is_err()
            {
                eprintln!("mew: ChatGPT plan sign-in is unavailable in this session");
            }
            #[cfg(target_os = "macos")]
            {
                if let Err(e) = route_app_menu_quit(app) {
                    eprintln!("mew: the app menu keeps the system's Quit: {e}");
                }
            }
            /* check-on-launch: download quietly in the background, then let
               the webview ask in MEW's voice (mew://update-ready). Install
               happens only when the human accepts (apply_update above). On
               Windows the install exits the process right after the installer
               starts: the hook runs shut_down before that, then the updater's
               own cleanup, which a hook set here replaces. */
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let leaving = handle.clone();
                let Ok(updater) = handle
                    .updater_builder()
                    .on_before_exit(move || {
                        leaving
                            .state::<ExitState>()
                            .installing
                            .store(true, Ordering::SeqCst);
                        shut_down(&leaving, true);
                        leaving.cleanup_before_exit();
                    })
                    .build()
                else {
                    return;
                };
                let Ok(Some(update)) = updater.check().await else { return };
                let version = update.version.clone();
                let Ok(bytes) = update.download(|_, _| {}, || {}).await else { return };
                handle
                    .state::<PendingUpdate>()
                    .0
                    .lock()
                    .expect("update lock")
                    .replace((update, bytes));
                let _ = handle.emit("mew://update-ready", version);
            });
            manage_brain(app.handle().clone());
            /* tray is chrome, never load-bearing: a host without a tray
               (some Linux sessions) still gets the full week — update_tray
               just no-ops on the empty handle */
            match build_tray(app) {
                Ok(tray) => *app.state::<TrayHandle>().0.lock().expect("tray lock") = Some(tray),
                Err(e) => eprintln!("mew: tray unavailable: {e}"),
            }
            /* shell metronome: webview timers can be throttled while the
               window is hidden/occluded (WebView2 especially), so the sync
               cadence must not depend on webview scheduler mercy — a 60s
               Rust tick keeps the webview's tick() (and its 5-min-gated
               syncNow) honest while hidden. Skip missed ticks: waking from
               sleep should fire one honest tick, not a burst. */
            let metronome = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let mut tick = tokio::time::interval(Duration::from_secs(60));
                tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                loop {
                    tick.tick().await;
                    let _ = metronome.emit("mew://tick", ());
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while launching MEW");

    app.run(|handle, event| match event {
        /* macOS: opening MEW from the Dock or Finder while it runs starts no
           second process; the system asks this one to reopen. With the window
           hidden to the tray there is no visible window, and the system shows
           none by itself, so MEW brings it forward here, as a second launch
           does on Windows and Linux (task 187) */
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } => focus_main(handle),
        /* app.exit (the tray's quit, the macOS app menu's Quit): the exit
           waits while shut_down runs on its own thread, then goes on with the
           same code. A second quit meanwhile is held and adds nothing.
           A restart (apply_update's: after an installer that failed to start
           on Windows, or after an install on macOS and Linux) goes straight
           on: the hook or apply_update already ran shut_down, and
           RunEvent::Exit stops anything left. Its exit cleanup lets go of the
           single-instance lock, then the new process starts. The decision is
           mew_agent::ExitFlags::exit_requested, whose rows give each case. */
        tauri::RunEvent::ExitRequested { api, code, .. } => {
            let restart = code == Some(tauri::RESTART_EXIT_CODE);
            match handle.state::<ExitState>().exits.exit_requested(restart) {
                mew_agent::ExitStep::Go => {}
                mew_agent::ExitStep::Hold => api.prevent_exit(),
                mew_agent::ExitStep::RunRoutine => {
                    api.prevent_exit();
                    let app = handle.clone();
                    std::thread::spawn(move || {
                        shut_down(&app, true);
                        app.state::<ExitState>().exits.routine_ran();
                        app.exit(code.unwrap_or(0));
                    });
                }
            }
        }
        /* every end of the event loop: serve and Claude Code must not outlive
           the window. After the routine above this finds nothing left to
           stop; a Dock Quit or a Windows shutdown gets the stop alone. */
        tauri::RunEvent::Exit => shut_down(handle, false),
        _ => {}
    });
}
