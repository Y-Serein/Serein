use std::sync::{Mutex, MutexGuard};

// Shared by local saves and cloud applies. Never hold this lock during network
// requests: disk changes are short and remain independent of server latency.
static MUTATION: Mutex<()> = Mutex::new(());
pub fn lock() -> MutexGuard<'static, ()> {
    MUTATION
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}
