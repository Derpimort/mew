//! The OS-wide capture hotkey's rebind (#284), kept free of the shell so its order can be
//! tested: the shell hands in how to unregister and register a shortcut.

/// The error the shell answers for a release the OS refused, so the webview can tell it
/// from a registration the OS refused (another app holds that key): "release refused: "
/// and the OS's own words. The webview reads that prefix (desktopShell.setCaptureHotkey).
pub fn release_refused(e: impl std::fmt::Display) -> String {
    format!("release refused: {e}")
}

/// Moves the binding in `current` to `next`, or releases it (`next` is None).
///
/// A release the OS refuses returns its error and leaves the old binding in `current`,
/// registering nothing new, so one shortcut stays bound (task 117). A refused registration
/// returns its error and registers the previous binding again, so the key that worked keeps
/// working. `current` holds what the OS holds after the call.
pub fn rebind<S: Copy, E>(
    current: &mut Option<S>,
    next: Option<S>,
    mut unregister: impl FnMut(S) -> Result<(), E>,
    mut register: impl FnMut(S) -> Result<(), E>,
) -> Result<(), E> {
    let prev = *current;
    if let Some(p) = prev {
        unregister(p)?;
        *current = None;
    }
    let Some(shortcut) = next else {
        return Ok(());
    };
    match register(shortcut) {
        Ok(()) => {
            *current = Some(shortcut);
            Ok(())
        }
        Err(e) => {
            if let Some(p) = prev {
                if register(p).is_ok() {
                    *current = Some(p);
                }
            }
            Err(e)
        }
    }
}
