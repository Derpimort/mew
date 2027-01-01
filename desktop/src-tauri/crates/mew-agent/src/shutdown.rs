//! The way out of MEW (task 188): the order every exit takes, and on Windows a job that ends
//! the brain sidecar and Claude Code together with MEW, however MEW ends.

use std::{
    process::Child,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::Duration,
};

/// Whether an exit is on its way, and whether its routine has run: what the shell reads at
/// every exit request (tasks 188 and 301).
#[derive(Debug, Default)]
pub struct ExitFlags {
    leaving: AtomicBool,
    done: AtomicBool,
}

/// What the shell does with an exit request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExitStep {
    /// The exit goes on: a restart, or a quit whose routine has run.
    Go,
    /// The exit is held and starts nothing: one is already on its way.
    Hold,
    /// The exit is held while the routine runs on a thread of its own, which then asks for
    /// the same exit again.
    RunRoutine,
}

impl ExitFlags {
    /// An exit request; `restart` when it carries Tauri's restart code. A restart goes on at
    /// once: its routine ran before it was asked for, and Tauri cannot hold it anyway.
    ///
    /// Only [`ExitFlags::routine_ran`] sets `done`, after a quit's routine. An install's restart
    /// never sets it, so a quit that lands after the install claimed the exit is held, and
    /// that exit ends in the restart.
    pub fn exit_requested(&self, restart: bool) -> ExitStep {
        if restart || self.done.load(Ordering::SeqCst) {
            ExitStep::Go
        } else if self.leaving.swap(true, Ordering::SeqCst) {
            ExitStep::Hold
        } else {
            ExitStep::RunRoutine
        }
    }

    /// The routine a quit started has run: the exit it asks for next goes on.
    pub fn routine_ran(&self) {
        self.done.store(true, Ordering::SeqCst);
    }

    /// An install's restart claims the exit: true when no exit was on its way.
    fn claim(&self) -> bool {
        !self.leaving.swap(true, Ordering::SeqCst)
    }
}

/// Every exit first asks the webview for the backup that waits, then stops the children.
///
/// `ask` posts the request with the sender its answer comes back on, and returns false when
/// the request could not be posted (no webview to answer it). The wait for the answer is at
/// most `bound`; `stop` runs after it in every case, answered or not. Returns true when the
/// answer came within the bound.
pub fn exit_in_order(
    ask: impl FnOnce(mpsc::Sender<()>) -> bool,
    bound: Duration,
    stop: impl FnOnce(),
) -> bool {
    let (answer, answered) = mpsc::channel();
    let flushed = ask(answer) && answered.recv_timeout(bound).is_ok();
    stop();
    flushed
}

/// The update the owner said "restart" to: install it, then what follows the installer's
/// answer. Returns the installer's own answer, unchanged.
///
/// - `install` runs the updater's install. On Windows a started installer ends the process
///   inside it (its hook runs the exit routine first), so an answer there is an error. On
///   macOS and Linux the install answers once the new version is in place, and the restart is
///   MEW's: it claims the exit in `exits`, runs the exit routine, then restarts. A quit that
///   lands after the claim is held, and the exit ends in the restart. A quit already on its way
///   keeps its exit (no restart: the next start runs the new version).
/// - `hook_ran` says whether that hook ran: an installer that failed to start after it starts
///   MEW again through `restart`.
/// - `shut_down` is the exit routine, `restart` Tauri's own restart.
///
/// An install error restarts nothing (unless the hook ran) and claims no exit.
pub fn install_in_order<E>(
    windows: bool,
    exits: &ExitFlags,
    install: impl FnOnce() -> Result<(), E>,
    hook_ran: impl FnOnce() -> bool,
    shut_down: impl FnOnce(),
    restart: impl FnOnce(),
) -> Result<(), E> {
    let installed = install();
    match &installed {
        Ok(()) if !windows => {
            if exits.claim() {
                shut_down();
                restart();
            }
        }
        Ok(()) => {}
        Err(_) => {
            if hook_ran() {
                restart();
            }
        }
    }
    installed
}

/// On Windows, a job whose processes all end when MEW's process ends, by any route: a quit,
/// an update's installer, End task in Task Manager, a crash. A process put in the job brings
/// everything it starts from then on along with it. The handle is MEW's alone (children do
/// not inherit it), so the job closes exactly when MEW does.
///
/// Elsewhere there is no such job: [`KillOnClose::new`] answers `None`.
pub struct KillOnClose {
    #[cfg(windows)]
    job: windows_sys::Win32::Foundation::HANDLE,
}

// SAFETY: the job handle is a kernel handle, usable from any thread; it is closed once, on drop.
#[cfg(windows)]
unsafe impl Send for KillOnClose {}
#[cfg(windows)]
unsafe impl Sync for KillOnClose {}

impl KillOnClose {
    /// A new job, or `None` where the system gives none (every platform but Windows). Without
    /// one, the children end through MEW's own exit routes alone.
    pub fn new() -> Option<Self> {
        #[cfg(windows)]
        {
            use windows_sys::Win32::{
                Foundation::CloseHandle,
                System::JobObjects::{
                    CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
                    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
                },
            };
            // SAFETY: plain Win32 calls on a handle this function owns; the limits struct
            // outlives the call that reads it.
            unsafe {
                let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if job.is_null() {
                    return None;
                }
                let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
                limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let set = SetInformationJobObject(
                    job,
                    JobObjectExtendedLimitInformation,
                    &limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION as *const _,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                if set == 0 {
                    CloseHandle(job);
                    return None;
                }
                Some(Self { job })
            }
        }
        #[cfg(not(windows))]
        None
    }

    /// Puts `child` in the job; true when it is in. Call it right after the spawn, so what
    /// the child starts lands in the job too.
    pub fn adopt(&self, child: &Child) -> bool {
        #[cfg(windows)]
        {
            use std::os::windows::io::AsRawHandle;
            use windows_sys::Win32::System::JobObjects::AssignProcessToJobObject;
            // SAFETY: the child's handle stays open while `child` lives.
            unsafe { AssignProcessToJobObject(self.job, child.as_raw_handle()) != 0 }
        }
        #[cfg(not(windows))]
        {
            let _ = child;
            false
        }
    }

    /// The same, for a process MEW knows by its id (the brain sidecar, which the shell plugin
    /// starts and holds).
    pub fn adopt_pid(&self, pid: u32) -> bool {
        #[cfg(windows)]
        {
            use windows_sys::Win32::{
                Foundation::CloseHandle,
                System::{
                    JobObjects::AssignProcessToJobObject,
                    Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE},
                },
            };
            // SAFETY: the opened handle is checked, used once and closed here.
            unsafe {
                let process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
                if process.is_null() {
                    return false;
                }
                let adopted = AssignProcessToJobObject(self.job, process) != 0;
                CloseHandle(process);
                adopted
            }
        }
        #[cfg(not(windows))]
        {
            let _ = pid;
            false
        }
    }
}

/// Closing the job ends every process in it.
#[cfg(windows)]
impl Drop for KillOnClose {
    fn drop(&mut self) {
        // SAFETY: the handle came from CreateJobObjectW and is closed only here.
        unsafe {
            windows_sys::Win32::Foundation::CloseHandle(self.job);
        }
    }
}
