import type { WorkingCopySnapshot, MarkdownFileResponse } from "../app/types";
import type { Note } from "../domain/model";
import { normalizeEditorLineEndings } from "../vault/workspace.js";

const WORKING_COPY_VERSION = 1;
const MAX_MARKDOWN_LENGTH = 20 * 1024 * 1024;

export function createWorkingCopySnapshot(
  note: Note,
  vaultRoot: string | null,
  capturedAtMs = Date.now(),
): WorkingCopySnapshot | null {
  if (!note.dirty || note.placeholder) return null;

  return {
    version: WORKING_COPY_VERSION,
    capturedAtMs,
    title: note.title,
    markdown: note.markdown,
    vaultRoot,
    filePath: note.filePath ?? null,
    fileName: note.fileName ?? null,
    fileExt: note.fileExt ?? null,
    fileModifiedAtMs: note.fileModifiedAtMs ?? null,
    fileSize: note.fileSize ?? null,
    lineEnding: note.lineEnding ?? "lf",
  };
}

export function parseWorkingCopySnapshot(value: unknown): WorkingCopySnapshot | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<WorkingCopySnapshot>;
  if (
    candidate.version !== WORKING_COPY_VERSION
    || !Number.isFinite(candidate.capturedAtMs)
    || typeof candidate.title !== "string"
    || typeof candidate.markdown !== "string"
    || candidate.markdown.length > MAX_MARKDOWN_LENGTH
    || (candidate.lineEnding !== "lf" && candidate.lineEnding !== "crlf")
  ) {
    return null;
  }

  const nullableStringKeys = ["vaultRoot", "filePath", "fileName", "fileExt"] as const;
  if (nullableStringKeys.some((key) => candidate[key] !== null && typeof candidate[key] !== "string")) {
    return null;
  }
  if (
    (candidate.fileModifiedAtMs !== null && !Number.isFinite(candidate.fileModifiedAtMs))
    || (candidate.fileSize !== null && !Number.isFinite(candidate.fileSize))
  ) {
    return null;
  }

  return candidate as WorkingCopySnapshot;
}

export function restoreWorkingCopyNote(
  snapshot: WorkingCopySnapshot,
  diskFile: MarkdownFileResponse | null,
  now = new Date().toISOString(),
): Note {
  const diskMarkdown = diskFile ? normalizeEditorLineEndings(diskFile.content) : "";
  const markdown = normalizeEditorLineEndings(snapshot.markdown);
  const diskAlreadyContainsWorkingCopy = Boolean(diskFile) && markdownEqual(markdown, diskMarkdown);
  const id = typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `recovered-${Date.now()}`;

  return {
    id,
    title: snapshot.title || snapshot.fileName || "Recovered note",
    markdown,
    tagIds: [],
    createdAt: now,
    updatedAt: now,
    filePath: snapshot.filePath ?? undefined,
    fileName: snapshot.fileName ?? diskFile?.fileName,
    fileExt: snapshot.fileExt ?? diskFile?.fileExt,
    fileModifiedAtMs: snapshot.fileModifiedAtMs,
    fileSize: snapshot.fileSize ?? undefined,
    lineEnding: snapshot.lineEnding,
    savedMarkdown: diskMarkdown,
    dirty: !diskAlreadyContainsWorkingCopy,
  };
}

function markdownEqual(left: string, right: string) {
  return left === right || normalizeDirtyText(left) === normalizeDirtyText(right);
}

function normalizeDirtyText(markdown: string) {
  return markdown.replace(/\r\n?/g, "\n").replace(/\n$/, "");
}
