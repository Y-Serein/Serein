import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { notesAfterEntryDeletion, notesAfterEntryRename } from "../.test-dist/vault/entryMutation.js";
import { createEmptyNote, createFileNote } from "../.test-dist/vault/workspace.js";
import { isSameOrChildPath, normalizeFilePath, parentVaultDir, joinVaultPath, rebaseVaultRelativePath, stripExtension } from "../.test-dist/shared/markdown.js";
import { FileRewriteTransactionError } from "../.test-dist/vault/rewriteTransaction.js";

const source = readFileSync(process.env.SEREIN_APP_SOURCE || new URL("../src/App.tsx", import.meta.url), "utf8");
const ast = ts.createSourceFile("App.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function action(name, bindings) {
  let callback;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name) callback = node.initializer.arguments[0];
    if (!callback) ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(callback, name);
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(`module.exports = ${callback.getText(ast)};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText, { module, console: { error() {} }, Set, Map, ...bindings });
  return module.exports;
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}
const tick = () => new Promise(done => setImmediate(done));
const file = (path, content = "saved A", modifiedAtMs = 1) => ({ path, content, modifiedAtMs, size: content.length, fileName: path.split("/").pop(), fileExt: "md" });
const A = () => ({ ...createFileNote(file("/vault/A.md")), id: "A" });
const B = () => ({ ...createFileNote(file("/vault/B.md", "unsaved B")), id: "B", dirty: true });
const entry = { kind: "file", name: "A.md", path: "/vault/A.md", relativePath: "A.md" };
function fixture(overrides = {}) {
  const gate = deferred(), started = deferred();
  const initial = A();
  const state = { notes: [initial], activeNoteId: "A", vaultRoot: "/vault", selectedVaultDir: "", expandedDirs: new Set([""]), lastOpenedFile: null, vaultIndexStatus: "ready", vaultWorkspace: { recentFiles: ["/vault/A.md", "/vault/B.md"], lastOpenedFile: "/vault/A.md" } };
  const calls = { operations: 0, reads: [], error: null, toast: null, confirmations: 0, refresh: 0 };
  const index = { truncated: false, skippedFiles: 0 };
  const env = {
    vaultRoot: "/vault", activeNote: initial, notes: [initial], selectedVaultDir: "", vaultTree: {},
    normalizeFilePath, isSameOrChildPath, rebaseVaultRelativePath, parentVaultDir, joinVaultPath,
    notesAfterEntryDeletion, notesAfterEntryRename, createEmptyNote, createFileNote, FileRewriteTransactionError,
    vaultEntryRefreshTargetRef: { current: null },
    useAppStore: { getState: () => state, setState: fn => Object.assign(state, typeof fn === "function" ? fn(state) : fn) },
    t: { prompts: { deleteEntry: x => x, updateLinksMessage: () => "links" }, errors: {
      deleteFailed: "delete failed", renameFailed: "rename failed", entryRefreshFailed: "refresh failed",
      linkUpdateRolledBack: "rolled back", linkUpdateRollbackFailed: "rollback incomplete",
    }, status: { deletedDraftRecovered: "draft recovered", linksUpdated: n => `updated ${n}` } },
    showConfirmDialog: async () => true, showInputDialog: async () => "A2.md", showMessageDialog: async () => {},
    showChoiceDialog: async () => "update", validateVaultEntryName: () => null, findVaultTreeEntry: () => null,
    deleteVaultEntry: () => { calls.operations++; started.resolve(); return gate.promise; },
    renameVaultEntry: () => { calls.operations++; started.resolve(); return gate.promise; },
    findIndexedFile: () => ({ content: "saved A" }), planVaultLinkRewrite: () => null,
    refreshVaultIndex: async () => { calls.refresh++; return index; }, loadVaultDirectory: async () => ({}),
    deleteVaultIndexOverrides() {}, vaultIndexFileOverridesRef: { current: new Map() },
    vaultTagSearchCacheRef: { current: new Map() }, vaultTagSearchPendingRef: { current: new Map() },
    setSelectedVaultEntryPath() {}, setSelectedVaultDir(value) { state.selectedVaultDir = value; },
    setExpandedDirs(fn) { state.expandedDirs = fn(state.expandedDirs); },
    setNotes(value) { state.notes = typeof value === "function" ? value(state.notes) : value; },
    setActiveNoteId(value) { state.activeNoteId = value; }, setLastOpenedFile() {}, persistVaultPatch() {},
    setVaultError(value) { calls.error = value; }, setToastMessage(value) { calls.toast = value; },
    readableError: error => error.message,
    readMarkdownFile: async path => { calls.reads.push(path); return file(path); },
    openMarkdownFile: async path => { calls.confirmations++; state.notes = [createFileNote(file(path))]; },
    ...overrides,
  };
  return { state, calls, env, gate, started,
    run(name, target = entry) { return action(name, env)(target); },
    switchToB() { state.notes = [B()]; state.activeNoteId = "B"; },
  };
}
for (const op of ["Delete", "Rename"]) {
  test(`${op} completion preserves a later dirty B and its active identity`, async () => {
    const f = fixture(); const operation = f.run(`handle${op}VaultEntry`); await f.started.promise;
    f.switchToB(); const b = f.state.notes[0]; f.gate.resolve("/vault/A2.md"); await operation; await tick();
    assert.equal(f.state.notes[0], b); assert.equal(f.state.activeNoteId, "B"); assert.equal(f.calls.confirmations, 0);
  });
  test(`${op} does not replace the new Vault after an old operation settles`, async () => {
    const f = fixture(); const operation = f.run(`handle${op}VaultEntry`); await f.started.promise;
    f.switchToB(); f.state.vaultRoot = "/other"; const b = f.state.notes[0];
    f.gate.resolve("/vault/A2.md"); await operation; await tick();
    assert.equal(f.state.notes[0], b); assert.equal(f.calls.error, null);
  });
  test(`${op} failure retains B and reports the disk error`, async () => {
    const f = fixture(); const operation = f.run(`handle${op}VaultEntry`); await f.started.promise;
    f.switchToB(); const b = f.state.notes[0]; f.gate.reject(Error("permission denied")); await operation; await tick();
    assert.equal(f.state.notes[0], b); assert.match(f.calls.toast, /permission denied/);
  });
  test(`${op} cancellation sends no file operation`, async () => {
    const f = fixture({ showConfirmDialog: async () => false, showInputDialog: async () => null });
    await f.run(`handle${op}VaultEntry`); assert.equal(f.calls.operations, 0); assert.equal(f.state.activeNoteId, "A");
  });
  test(`${op} refresh failure does not undo the confirmed disk result`, async () => {
    const f = fixture({ loadVaultDirectory: async () => null });
    const operation = f.run(`handle${op}VaultEntry`); await f.started.promise; f.gate.resolve("/vault/A2.md"); await operation; await tick();
    assert.equal(f.calls.error, "refresh failed");
    assert.equal(f.state.notes[0].filePath, op === "Delete" ? undefined : "/vault/A2.md");
  });
}
test("refresh retry rereads only its captured folder and clears its own error", async () => {
  const f = fixture(); const paths = [];
  f.env.vaultEntryRefreshTargetRef.current = { root: "/vault", path: "folder" };
  f.env.loadVaultDirectory = async (...args) => { paths.push(args.join(":")); return {}; };
  await action("retryVaultEntryRefresh", f.env)();
  assert.equal(paths.join(), "folder:/vault"); assert.equal(f.calls.operations, 0);
  assert.equal(f.env.vaultEntryRefreshTargetRef.current, null); assert.equal(f.calls.error, null);
});
test("refresh retry failure keeps its recovery target and an explicit error", async () => {
  const f = fixture({ loadVaultDirectory: async () => null });
  const target = { root: "/vault", path: "folder" }; f.env.vaultEntryRefreshTargetRef.current = target;
  await action("retryVaultEntryRefresh", f.env)();
  assert.equal(f.env.vaultEntryRefreshTargetRef.current, target); assert.equal(f.calls.error, "refresh failed");
});
test("old refresh retry cannot clear a newer operation error", async () => {
  const gate = deferred(); const f = fixture({ loadVaultDirectory: () => gate.promise });
  f.env.vaultEntryRefreshTargetRef.current = { root: "/vault", path: "old" };
  const operation = action("retryVaultEntryRefresh", f.env)();
  const newer = { root: "/vault", path: "new" }; f.env.vaultEntryRefreshTargetRef.current = newer;
  f.calls.error = "newer error"; gate.resolve({}); await operation;
  assert.equal(f.env.vaultEntryRefreshTargetRef.current, newer); assert.equal(f.calls.error, "newer error");
});
test("old Vault retry sends no reads into a new Vault", async () => {
  const f = fixture(); let reads = 0;
  f.env.vaultEntryRefreshTargetRef.current = { root: "/old-vault", path: "folder" };
  f.env.loadVaultDirectory = async () => { reads++; return {}; };
  await action("retryVaultEntryRefresh", f.env)(); assert.equal(reads, 0);
});
for (const target of ["/vault/A.md", "/vault/Copy.txt"]) {
  test(`a normal save to ${target} finishes after its own path update`, async () => {
    const f = fixture(); let status = "saving";
    Object.assign(f.env, {
      defaultSaveExt: "md", ensureSaveExtension: p => p, applyLineEnding: p => p,
      writeMarkdownFile: async path => file(path),
      stripExtension, extractFirstLineTitle: () => "A", markdownEqualForDirty: (a, b) => a === b,
      startTransition: fn => fn(), vaultWorkspace: f.state.vaultWorkspace,
      pushRecentFile: (files, path) => [path, ...files], relativePathFromRoot: () => null,
      setSavedAt() {}, setSaveError() {}, setSaveStatus(value) { status = value; },
      externalConflictKeyRef: { current: null }, setExternalFileConflict() {}, setExternalConflictActionError() {},
    });
    await action("saveNoteToPath", f.env)(f.state.notes[0], target);
    assert.equal(f.state.notes[0].filePath, target); assert.equal(status, "saved");
  });
}
test("delete preserves edits made to A during the operation as a saveable draft", async () => {
  const f = fixture(); const operation = f.run("handleDeleteVaultEntry"); await f.started.promise;
  f.state.notes = [{ ...f.state.notes[0], markdown: "new A", dirty: true }];
  f.gate.resolve(); await operation;
  assert.equal(f.state.notes[0].markdown, "new A"); assert.equal(f.state.notes[0].filePath, undefined);
  assert.equal(f.state.notes[0].dirty, true); assert.equal(f.state.activeNoteId, "A"); assert.equal(f.calls.toast, "draft recovered");
});
test("rename rebases A before slow index refresh without replacing its editor identity", async () => {
  const refresh = deferred(); let calls = 0;
  const f = fixture({ refreshVaultIndex: async () => ++calls === 1 ? { skippedFiles: 0 } : refresh.promise });
  const operation = f.run("handleRenameVaultEntry"); await f.started.promise;
  f.state.notes = [{ ...f.state.notes[0], markdown: "new A", dirty: true }];
  f.gate.resolve("/vault/A2.md"); await tick();
  assert.equal(f.state.notes[0].filePath, "/vault/A2.md"); assert.equal(f.state.notes[0].id, "A");
  assert.equal(f.state.vaultWorkspace.recentFiles[0], "/vault/A2.md");
  f.switchToB(); refresh.resolve({}); await operation;
  assert.equal(f.state.notes[0].markdown, "unsaved B"); assert.equal(f.calls.reads.length, 0);
});
test("deleting a directory preserves dirty descendants, unrelated notes, and a valid active ID", () => {
  const dirty = { ...A(), filePath: "/vault/dir/dirty.md", dirty: true };
  const clean = { ...A(), id: "clean", filePath: "/vault/dir/clean.md" };
  const b = B(); const r = notesAfterEntryDeletion([dirty, clean, b], "B", "/vault/dir");
  assert.equal(r.notes.length, 2); assert.equal(r.notes[1], b); assert.equal(r.activeNoteId, "B");
  assert.equal(r.notes[0].filePath, undefined); assert.equal(r.recoveredDraft, true);
});
test("directory rename retains content, dirty flag, selection owner, and updates descendants only", () => {
  const a = { ...A(), filePath: "C:\\vault\\dir\\A.md", dirty: true };
  const b = B(); const r = notesAfterEntryRename([a, b], "C:/vault/dir", "C:/vault/next");
  assert.equal(r[0].filePath, "C:/vault/next/A.md"); assert.equal(r[0].markdown, a.markdown); assert.equal(r[0].id, a.id); assert.equal(r[1], b);
});
test("late link rewrite cannot overwrite a new edit, a new saved revision, or a replacement document", () => {
  const a = A(), disk = file("/vault/A2.md", "rewritten", 2);
  for (const latest of [{ ...a, markdown: "new", dirty: true }, { ...a, markdown: "new saved", savedMarkdown: "new saved", fileModifiedAtMs: 3 }, { ...a, id: "replacement" }]) {
    const [r] = notesAfterEntryRename([latest], "/vault/A.md", "/vault/A2.md", [a], [disk]);
    assert.equal(r.markdown, latest.markdown); assert.equal(r.id, latest.id); assert.equal(r.filePath, "/vault/A2.md");
  }
  const [clean] = notesAfterEntryRename([a], "/vault/A.md", "/vault/A2.md", [a], [disk]);
  assert.equal(clean.markdown, "rewritten"); assert.equal(clean.id, "A");
});

function rewriteFixture({ rollbackFails = false, readGate } = {}) {
  let renameCalls = 0;
  const f = fixture();
  Object.assign(f.env, {
    planVaultLinkRewrite: () => ({ replacementCount: 1, sources: [{ sourcePath: "/vault/A.md", sourceRelativePath: "A.md" }], oldPath: "/vault/A.md", newRelativePath: "A2.md" }),
    rewriteVaultLinksInMarkdown: () => ({ replacements: [{}], content: "linked A" }),
    applyTextFileRewriteTransaction: async () => { throw new FileRewriteTransactionError(Error("disk full"), [], []); },
    renameVaultEntry: () => {
      if (++renameCalls === 1) { f.started.resolve(); return f.gate.promise; }
      if (rollbackFails) throw Error("rollback denied");
      return Promise.resolve("/vault/A.md");
    },
    readMarkdownFile: async path => {
      f.calls.reads.push(path);
      return readGate && path.endsWith("A2.md") ? readGate.promise : file(path);
    },
  });
  return f;
}
test("link failure with successful rollback restores the path while preserving new edits", async () => {
  const f = rewriteFixture(); const operation = f.run("handleRenameVaultEntry"); await f.started.promise;
  f.state.notes = [{ ...f.state.notes[0], markdown: "new A", dirty: true }]; f.gate.resolve("/vault/A2.md"); await operation;
  assert.equal(f.state.notes[0].filePath, "/vault/A.md"); assert.equal(f.state.notes[0].markdown, "new A");
  assert.equal(f.calls.error, "rolled back"); assert.equal(f.calls.confirmations, 0);
  assert.equal(f.state.vaultWorkspace.recentFiles[0], "/vault/A.md");
});
test("incomplete rollback reload cannot overwrite B chosen during the disk read", async () => {
  const readGate = deferred(); const f = rewriteFixture({ rollbackFails: true, readGate });
  const operation = f.run("handleRenameVaultEntry"); await f.started.promise; f.gate.resolve("/vault/A2.md");
  await tick(); assert.ok(f.calls.reads.includes("/vault/A2.md")); f.switchToB(); const b = f.state.notes[0];
  readGate.resolve(file("/vault/A2.md", "partial rewrite")); await operation;
  assert.equal(f.state.notes[0], b); assert.equal(f.state.activeNoteId, "B"); assert.equal(f.calls.error, "rollback incomplete");
});
test("incomplete rollback reload cannot overwrite an edit made during that read", async () => {
  const readGate = deferred(); const f = rewriteFixture({ rollbackFails: true, readGate });
  const operation = f.run("handleRenameVaultEntry"); await f.started.promise; f.gate.resolve("/vault/A2.md"); await tick();
  f.state.notes = [{ ...f.state.notes[0], markdown: "latest A", dirty: true }];
  readGate.resolve(file("/vault/A2.md", "partial rewrite")); await operation;
  assert.equal(f.state.notes[0].markdown, "latest A"); assert.equal(f.state.notes[0].filePath, "/vault/A2.md");
});
for (const op of ["Delete", "Rename"]) {
  test(`${op} repeated completion never removes an unrelated dirty B`, async () => {
    const f = fixture(); const first = f.run(`handle${op}VaultEntry`); const second = f.run(`handle${op}VaultEntry`);
    await f.started.promise; await tick(); f.switchToB(); const b = f.state.notes[0];
    f.gate.resolve("/vault/A2.md"); await Promise.all([first, second]); await tick();
    assert.equal(f.state.notes[0], b); assert.equal(f.state.activeNoteId, "B");
  });
}
for (const outcome of ["rename", "delete", "vault"]) {
  test(`late save receipt cannot undo a later ${outcome}`, async () => {
    const f = fixture(); const saved = deferred(); const note = f.state.notes[0];
    Object.assign(f.env, { defaultSaveExt: "md", writeMarkdownFile: () => saved.promise,
      ensureSaveExtension: p => p, applyLineEnding: p => p, });
    const operation = action("saveNoteToPath", f.env)(note, note.filePath);
    if (outcome === "rename") f.state.notes = notesAfterEntryRename(f.state.notes, "/vault/A.md", "/vault/A2.md");
    if (outcome === "delete") f.state.notes = [{ ...note, filePath: undefined, markdown: "draft", dirty: true }];
    if (outcome === "vault") { f.switchToB(); f.state.vaultRoot = "/other"; }
    const latest = f.state.notes[0]; saved.resolve(file("/vault/A.md")); await operation;
    assert.equal(f.state.notes[0], latest); assert.equal(f.calls.error, null);
  });
}
for (const op of ["Delete", "Rename"]) {
  for (const failed of [false, true]) {
    test(`${op} distinguishes an index refresh failure from a newer pending refresh (${failed})`, async () => {
      let refreshes = 0;
      const f = fixture();
      f.env.refreshVaultIndex = async () => {
        if (op === "Rename" && ++refreshes === 1) return { skippedFiles: 0 };
        f.state.vaultIndexStatus = failed ? "error" : "indexing";
        return undefined;
      };
      const operation = f.run(`handle${op}VaultEntry`); await f.started.promise;
      f.gate.resolve("/vault/A2.md"); await operation;
      assert.equal(f.calls.error, failed ? "refresh failed" : null);
    });
  }
  test(`${op} confirmation from a previous Vault sends no file request`, async () => {
    const confirm = deferred(); const f = fixture();
    if (op === "Delete") f.env.showConfirmDialog = () => confirm.promise;
    else f.env.showInputDialog = () => confirm.promise;
    const operation = f.run(`handle${op}VaultEntry`); f.state.vaultRoot = "/other";
    confirm.resolve(op === "Delete" ? true : "A2.md"); await operation;
    assert.equal(f.calls.operations, 0);
  });
}
