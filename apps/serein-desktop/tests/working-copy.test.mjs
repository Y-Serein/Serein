import test from "node:test";
import assert from "node:assert/strict";
import {
  createWorkingCopySnapshot,
  parseWorkingCopySnapshot,
  restoreWorkingCopyNote,
} from "../.test-dist/recovery/workingCopy.js";

const dirtyNote = {
  id: "note-1",
  title: "Draft",
  markdown: "# Draft\n\nunsaved",
  tagIds: [],
  createdAt: "2026-08-11T00:00:00.000Z",
  updatedAt: "2026-08-11T00:00:01.000Z",
  filePath: "/vault/draft.md",
  fileName: "draft.md",
  fileExt: "md",
  fileModifiedAtMs: 10,
  fileSize: 8,
  lineEnding: "lf",
  savedMarkdown: "# Draft\n",
  dirty: true,
};

test("captures only dirty working copies with disk identity", () => {
  assert.equal(createWorkingCopySnapshot({ ...dirtyNote, dirty: false }, "/vault", 20), null);

  const snapshot = createWorkingCopySnapshot(dirtyNote, "/vault", 20);
  assert.ok(snapshot);
  assert.equal(snapshot.capturedAtMs, 20);
  assert.equal(snapshot.filePath, "/vault/draft.md");
  assert.equal(snapshot.fileModifiedAtMs, 10);
  assert.equal(snapshot.markdown, dirtyNote.markdown);
});

test("restores a dirty buffer without adopting newer disk metadata", () => {
  const snapshot = createWorkingCopySnapshot(dirtyNote, "/vault", 20);
  const recovered = restoreWorkingCopyNote(snapshot, {
    path: "/vault/draft.md",
    fileName: "draft.md",
    fileExt: "md",
    content: "# Draft\n\nexternal",
    modifiedAtMs: 30,
    size: 18,
  }, "2026-08-11T00:00:02.000Z");

  assert.equal(recovered.markdown, dirtyNote.markdown);
  assert.equal(recovered.savedMarkdown, "# Draft\n\nexternal");
  assert.equal(recovered.fileModifiedAtMs, 10);
  assert.equal(recovered.fileSize, 8);
  assert.equal(recovered.dirty, true);
});

test("treats a stale recovery file as clean when disk already contains it", () => {
  const snapshot = createWorkingCopySnapshot(dirtyNote, "/vault", 20);
  const recovered = restoreWorkingCopyNote(snapshot, {
    path: "/vault/draft.md",
    fileName: "draft.md",
    fileExt: "md",
    content: `${dirtyNote.markdown}\n`,
    modifiedAtMs: 30,
    size: dirtyNote.markdown.length + 1,
  });

  assert.equal(recovered.dirty, false);
});

test("rejects malformed recovery payloads", () => {
  assert.equal(parseWorkingCopySnapshot({ version: 2 }), null);
  assert.equal(parseWorkingCopySnapshot({
    version: 1,
    capturedAtMs: 1,
    title: "x",
    markdown: "x",
    vaultRoot: null,
    filePath: null,
    fileName: null,
    fileExt: null,
    fileModifiedAtMs: null,
    fileSize: null,
    lineEnding: "invalid",
  }), null);
});
