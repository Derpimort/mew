//! The OS-wide capture hotkey's rebind (#284), kept free of the shell so its order can be
//! tested: the shell hands in how to unregister and register a shortcut.

/// Moves the binding in `current` to `next`, or releases it (`next` is None).
///
/// A refused registration returns its error and registers the previous binding again, so
/// the key that worked keeps working. `current` holds what the OS holds after the call.
pub fn rebind<S: Copy, E>(
    current: &mut Option<S>,
    next: Option<S>,
    mut unregister: impl FnMut(S) -> Result<(), E>,
    mut register: impl FnMut(S) -> Result<(), E>,
) -> Result<(), E> {
    let prev = current.take();
    if let Some(p) = prev {
        let _ = unregister(p);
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
