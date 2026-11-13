import { invoke } from "@tauri-apps/api/core";
import type {
  ImportedAssetResponse,
  LocalAssetDataResponse,
  MarkdownFileResponse,
  SavedMarkdownFileResponse,
  VaultDirectoryResponse,
  VaultInitResponse,
  VaultIndexResponse,
  VaultWorkspaceState,
  WorkingCopySnapshot,
} from "../app/types";

function isTauriRuntime() {
  return typeof window !== "undefined"
    && Boolean((window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
}

function isBrowserOpenTarget(target: string) {
  return /^(https?:|mailto:)/i.test(target);
}

export function readMarkdownFile(path: string) {
  return invoke<MarkdownFileResponse>("read_markdown_file", { path });
}

export function readXmindFile(path: string) {
  return invoke<number[]>("read_xmind_file", { path });
}

export function readInitialOpenFile() {
  return invoke<string | null>("initial_open_file");
}

export function configureGlobalRevealShortcut(shortcut: string | null) {
  return invoke<void>("configure_global_reveal_shortcut", { shortcut });
}

export type QuickNoteInitialSurface = {
  width: number;
  height: number;
  x?: number;
  y?: number;
};

export function configureGlobalQuickNoteShortcut(
  shortcut: string | null,
  showInTaskbar: boolean,
  initialSurface?: QuickNoteInitialSurface | null,
) {
  return invoke<void>("configure_global_quick_note_shortcut", {
    shortcut,
    showInTaskbar,
    initialSurface: initialSurface ?? null,
  });
}

export function openQuickNoteWindow(showInTaskbar: boolean, initialSurface?: QuickNoteInitialSurface | null) {
  return invoke<string>("open_quick_note_window", { showInTaskbar, initialSurface: initialSurface ?? null });
}

export function hideMainWindowToTray() {
  return invoke<void>("hide_main_window_to_tray");
}

export function revealWindow() {
  return invoke<void>("reveal_window");
}

export function writeMarkdownFile(
  path: string,
  content: string,
  expectedModifiedAtMs?: number | null,
  expectedSize?: number | null,
  options: { forceOverwrite?: boolean } = {},
) {
  return invoke<SavedMarkdownFileResponse>("write_markdown_file", {
    path,
    content,
    expectedModifiedAtMs: expectedModifiedAtMs ?? null,
    expectedSize: expectedSize ?? null,
    forceOverwrite: Boolean(options.forceOverwrite),
  }).then((file) => ({
    ...file,
    content,
  }));
}

export function readWorkingCopy() {
  return invoke<WorkingCopySnapshot | null>("read_working_copy");
}

export function writeWorkingCopy(snapshot: WorkingCopySnapshot) {
  return invoke<void>("write_working_copy", { snapshot });
}

export function clearWorkingCopy() {
  return invoke<void>("clear_working_copy");
}

export function writeExportFile(path: string, format: "html" | "pdf" | "docx" | "svg" | "png" | "xmind", bytes: number[]) {
  return invoke<void>("write_export_file", { path, format, bytes });
}

export function importEditorAsset(
  vaultRoot: string | null,
  currentFilePath: string,
  fileName: string,
  bytes: number[],
  attachmentFolder?: string,
) {
  return invoke<ImportedAssetResponse>("import_editor_asset", {
    vaultRoot,
    currentFilePath,
    fileName,
    bytes,
    attachmentFolder,
  });
}

export function importEditorAssetFromPath(
  vaultRoot: string | null,
  currentFilePath: string,
  sourcePath: string,
  attachmentFolder?: string,
) {
  return invoke<ImportedAssetResponse>("import_editor_asset_from_path", {
    vaultRoot,
    currentFilePath,
    sourcePath,
    attachmentFolder,
  });
}

export function readLocalAssetDataUrl(vaultRoot: string | null, currentFilePath: string, source: string) {
  return invoke<LocalAssetDataResponse>("read_local_asset_data_url", {
    vaultRoot,
    currentFilePath,
    source,
  });
}

export function initVault(root: string) {
  return invoke<VaultInitResponse>("init_vault", { root });
}

export function readVaultDirectory(root: string, relativePath: string, limit: number) {
  return invoke<VaultDirectoryResponse>("read_vault_directory", { root, relativePath, limit });
}

export function readVaultIndexFiles(root: string) {
  return invoke<VaultIndexResponse>("read_vault_index_files", { root });
}

export function searchVaultTagFiles(root: string, query: string, limit: number) {
  return invoke<VaultIndexResponse>("search_vault_tag_files", { root, query, limit });
}

export function createVaultEntry(root: string, relativePath: string, kind: "file" | "directory") {
  return invoke<string>("create_vault_entry", { root, relativePath, kind });
}

export function renameVaultEntry(root: string, relativePath: string, newName: string) {
  return invoke<string>("rename_vault_entry", { root, relativePath, newName });
}

export function deleteVaultEntry(root: string, relativePath: string) {
  return invoke<void>("delete_vault_entry", { root, relativePath });
}

export function writeVaultWorkspaceState(root: string, workspace: VaultWorkspaceState) {
  return invoke<void>("write_vault_workspace_state", { root, workspace });
}

export function openExternalTarget(target: string) {
  if (!isTauriRuntime() && isBrowserOpenTarget(target)) {
    const opened = window.open(target, "_blank", "noopener,noreferrer");
    return opened
      ? Promise.resolve()
      : Promise.reject(new Error("Browser blocked opening the external link."));
  }

  return invoke<void>("open_external_target", { target });
}
