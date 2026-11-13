import type { MarkdownFileResponse } from "../app/types";
import type { Note } from "../domain/model";
import { isSameOrChildPath, normalizeFilePath, pathExtension, pathFileName, rebaseVaultRelativePath, stripExtension } from "../shared/markdown.js";
import { createEmptyNote, createFileNote } from "./workspace.js";

// File operations settle against the latest state, never the initiating render.
export function notesAfterEntryDeletion(notes: Note[], activeNoteId: string, path: string) {
  let recoveredDraft = false;
  const remaining = notes.flatMap((note) => {
    if (!isSameOrChildPath(note.filePath, path)) return [note];
    if (!note.dirty) return [];
    recoveredDraft = true;
    return [{
      ...note,
      filePath: undefined,
      fileModifiedAtMs: undefined,
      fileSize: undefined,
      savedMarkdown: "",
      dirty: true,
      placeholder: false,
    }];
  });
  if (!remaining.length) remaining.push(createEmptyNote());
  return {
    notes: remaining,
    activeNoteId: remaining.some((note) => note.id === activeNoteId) ? activeNoteId : remaining[0].id,
    recoveredDraft,
  };
}

export function notesAfterEntryRename(
  notes: Note[], oldPath: string, newPath: string,
  snapshots: Note[] = [], files: MarkdownFileResponse[] = [],
) {
  const byPath = new Map(files.map((file) => [normalizeFilePath(file.path), file]));
  const byId = new Map(snapshots.map((note) => [note.id, note]));
  return notes.map((note) => {
    if (!note.filePath) return note;
    const moved = isSameOrChildPath(note.filePath, oldPath);
    const path = moved ? rebaseVaultRelativePath(normalizeFilePath(note.filePath), oldPath, newPath) : note.filePath;
    const file = byPath.get(normalizeFilePath(path));
    const snapshot = byId.get(note.id);
    if (file && snapshot && !note.dirty
      && note.markdown === snapshot.markdown && note.savedMarkdown === snapshot.savedMarkdown
      && note.fileModifiedAtMs === snapshot.fileModifiedAtMs && note.fileSize === snapshot.fileSize) {
      return { ...createFileNote(file), id: note.id, createdAt: note.createdAt };
    }
    if (!moved || path === note.filePath) return note;
    const fileName = pathFileName(path);
    return { ...note, filePath: path, fileName, fileExt: pathExtension(path), title: stripExtension(fileName) || note.title };
  });
}
