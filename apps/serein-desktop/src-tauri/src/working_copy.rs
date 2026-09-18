use std::{
    fs,
    path::{Path, PathBuf},
};

use crate::{
    model::WorkingCopySnapshot,
    path_security::ensure_supported_text_path,
    safe_fs::{atomic_write, ensure_reasonable_text_size},
};

const WORKING_COPY_VERSION: u8 = 1;
const WORKING_COPY_DIR: &str = "working-copy";
const WORKING_COPY_FILE: &str = "active.json";
const MAX_WORKING_COPY_FILE_BYTES: u64 = 22 * 1024 * 1024;

pub fn read_working_copy(app_data_root: PathBuf) -> Result<Option<WorkingCopySnapshot>, String> {
    let path = working_copy_path(&app_data_root);
    if !path.exists() {
        return Ok(None);
    }

    let metadata = fs::metadata(&path)
        .map_err(|error| format!("Failed to read working-copy metadata: {error}"))?;
    if !metadata.is_file() || metadata.len() > MAX_WORKING_COPY_FILE_BYTES {
        return Err("The working-copy recovery file is invalid or too large.".to_string());
    }

    let bytes = fs::read(&path)
        .map_err(|error| format!("Failed to read the working-copy recovery file: {error}"))?;
    let snapshot = serde_json::from_slice::<WorkingCopySnapshot>(&bytes)
        .map_err(|error| format!("Failed to decode the working-copy recovery file: {error}"))?;
    validate_snapshot(&snapshot)?;
    Ok(Some(snapshot))
}

pub fn write_working_copy(
    app_data_root: PathBuf,
    snapshot: WorkingCopySnapshot,
) -> Result<(), String> {
    validate_snapshot(&snapshot)?;
    let path = working_copy_path(&app_data_root);
    let parent = path
        .parent()
        .ok_or_else(|| "Working-copy path has no parent directory.".to_string())?;
    fs::create_dir_all(parent)
        .map_err(|error| format!("Failed to create the working-copy folder: {error}"))?;
    let bytes = serde_json::to_vec(&snapshot)
        .map_err(|error| format!("Failed to encode the working-copy recovery file: {error}"))?;
    atomic_write(&path, &bytes)
}

pub fn clear_working_copy(app_data_root: PathBuf) -> Result<(), String> {
    let path = working_copy_path(&app_data_root);
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("Failed to clear the working-copy recovery file: {error}")),
    }
}

fn working_copy_path(app_data_root: &Path) -> PathBuf {
    app_data_root.join(WORKING_COPY_DIR).join(WORKING_COPY_FILE)
}

fn validate_snapshot(snapshot: &WorkingCopySnapshot) -> Result<(), String> {
    if snapshot.version != WORKING_COPY_VERSION {
        return Err("Unsupported working-copy recovery version.".to_string());
    }
    ensure_reasonable_text_size(snapshot.markdown.len())?;
    if snapshot.title.len() > 1024 {
        return Err("Working-copy title is too long.".to_string());
    }
    if snapshot.line_ending != "lf" && snapshot.line_ending != "crlf" {
        return Err("Working-copy line ending is invalid.".to_string());
    }
    if let Some(path) = snapshot.file_path.as_deref() {
        ensure_supported_text_path(path)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::safe_fs::timestamp_ms;

    #[test]
    fn working_copy_round_trips_and_clears() {
        let app_data = temp_dir("round-trip");
        let snapshot = sample_snapshot();

        write_working_copy(app_data.clone(), snapshot.clone()).expect("write working copy");
        let restored = read_working_copy(app_data.clone())
            .expect("read working copy")
            .expect("working copy exists");

        assert_eq!(restored.markdown, snapshot.markdown);
        assert_eq!(restored.file_path, snapshot.file_path);

        clear_working_copy(app_data.clone()).expect("clear working copy");
        assert!(read_working_copy(app_data.clone()).expect("read after clear").is_none());

        let _ = fs::remove_dir_all(app_data);
    }

    #[test]
    fn invalid_working_copy_is_preserved_for_diagnostics() {
        let app_data = temp_dir("invalid");
        let path = working_copy_path(&app_data);
        fs::create_dir_all(path.parent().expect("working-copy parent")).expect("create parent");
        fs::write(&path, b"not-json").expect("write invalid snapshot");

        assert!(read_working_copy(app_data.clone()).is_err());
        assert!(path.exists());

        let _ = fs::remove_dir_all(app_data);
    }

    fn sample_snapshot() -> WorkingCopySnapshot {
        WorkingCopySnapshot {
            version: WORKING_COPY_VERSION,
            captured_at_ms: timestamp_ms(),
            title: "Recovered note".to_string(),
            markdown: "# Recovered\n\nUnsaved text".to_string(),
            vault_root: Some("/vault".to_string()),
            file_path: Some("/vault/recovered.md".to_string()),
            file_name: Some("recovered.md".to_string()),
            file_ext: Some("md".to_string()),
            file_modified_at_ms: Some(1),
            file_size: Some(8),
            line_ending: "lf".to_string(),
        }
    }

    fn temp_dir(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "serein-working-copy-{}-{}-{}",
            label,
            std::process::id(),
            timestamp_ms()
        ))
    }
}
