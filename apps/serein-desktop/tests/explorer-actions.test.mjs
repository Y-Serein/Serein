import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { vaultEntryCreationDirectory } from "../.test-dist/explorer/tree.js";
import { isSameOrChildPath, joinVaultPath, parentVaultDir, vaultFileNameCandidate, stripExtension } from "../.test-dist/shared/markdown.js";

const source = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
const ast = ts.createSourceFile("App.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const settingsSource = readFileSync(new URL("../src/settings/storage.ts", import.meta.url), "utf8");
const settingsAst = ts.createSourceFile("storage.ts", settingsSource, ts.ScriptTarget.Latest, true);
const normalizer = settingsAst.statements.find(node => node.name?.text === "normalizeDefaultNewNoteName");
const normalizerModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(`${normalizer.getText(settingsAst)};module.exports = normalizeDefaultNewNoteName;`, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
  module: normalizerModule, exports: {}, defaultSettings: { defaultNewNoteName: "Untitled" }, DEFAULT_NOTE_NAME_MAX_LENGTH: 80,
});
const normalizeDefaultNewNoteName = normalizerModule.exports;
function action(name, bindings) {
  let callback;
  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === name) callback = node.initializer.arguments[0];
    if (!callback) ts.forEachChild(node, visit);
  }
  visit(ast); assert.ok(callback, `Actual callback ${name} exists`);
  const module = { exports: {} };
  const context = { module, console, Set, isSameOrChildPath, joinVaultPath, parentVaultDir, vaultEntryCreationDirectory, vaultFileNameCandidate, normalizeDefaultNewNoteName, stripExtension, ...bindings };
  const js = ts.transpileModule(`module.exports = ${callback.getText(ast)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(js, context);
  return { run: module.exports, context };
}
function directory(relativePath, extra = {}) {
  return { kind: "directory", relativePath, loaded: true, loading: false, children: [], ...extra };
}
test("explorer creation uses the selected directory or selected file's parent, with root fallback", () => {
  for (const [entry, expected] of [[null,""],[directory(""),""],[directory("index"),"index"],[{ kind:"file",relativePath:"index/note.txt" },"index"],[{ kind:"file",relativePath:"note.md" },""]]) {
    assert.equal(vaultEntryCreationDirectory(entry), expected);
  }
});
for (const expanded of [false, true]) {
  test(`clicking index selects index as the creation directory even when expanded=${expanded}`, () => {
    const state = { selected: "other/deep", entry: null, expanded: new Set(expanded ? ["", "index", "index/child"] : [""]) };
    const loads = [];
    const f = action("handleVaultDirectoryClick", {
      expandedDirs: state.expanded, selectedVaultDir: state.selected,
      setSelectedVaultDir(value) { state.selected = value; }, setSelectedVaultEntryPath(value) { state.entry = value; },
      setExpandedDirs(fn) { state.expanded = fn(state.expanded); }, loadVaultDirectory(path) { loads.push(path); },
    });
    f.run(directory("index", { loaded: expanded }));
    assert.equal(state.selected, "index"); assert.equal(state.entry, "index");
    assert.equal(state.expanded.has("index"), !expanded);
    assert.equal(loads.length, expanded ? 0 : 1);
  });
}
test("clicking the workspace root clears a stale nested creation directory", () => {
  let selected = "index/old";
  const f = action("handleVaultDirectoryClick", { setSelectedVaultDir(v) { selected = v; }, setSelectedVaultEntryPath() {} });
  f.run(directory("")); assert.equal(selected, "");
});
function creation(overrides = {}) {
  const calls = [], selected = [];
  const f = action("createVaultNoteFromDefaultName", {
    vaultRoot: "C:/vault", selectedVaultDir: "old", defaultNewNoteName: "Untitled", defaultSaveExt: "txt",
    t: { sidebar: { markdownNote: "Note" }, errors: { tooManyDefaultNames: "too many" } },
    async createVaultEntry(root, path) { calls.push(path); return `${root}/${path}`; },
    async writeMarkdownFile(path, content) { return { path, content }; },
    async loadVaultDirectory(path) { calls.push(`load:${path}`); }, async refreshVaultIndex() {},
    applyOpenedFile(file) { calls.push(`open:${file.path}`); },
    setSelectedVaultDir(path) { selected.push(path); }, setSelectedVaultEntryPath() {}, setExpandedDirs(fn) { fn(new Set([""])); },
    ...overrides,
  });
  return { ...f, calls, selected };
}
test("an explicit context menu directory overrides a stale global creation directory", async () => {
  const f = creation(); await f.run("index");
  assert.equal(f.calls[0], "index/Untitled.txt");
  assert.ok(f.calls.includes("load:index")); assert.ok(f.calls.includes("open:C:/vault/index/Untitled.txt"));
  assert.deepEqual(f.selected, ["index"]);
});
test("automatic name conflicts retry inside the same selected directory", async () => {
  const paths = [];
  const f = creation({ async createVaultEntry(root, path) { paths.push(path); if (paths.length === 1) throw Error("already exists"); return `${root}/${path}`; } });
  await f.run("index");
  assert.equal(paths.length, 2); assert.ok(paths.every(path => path.startsWith("index/"))); assert.notEqual(paths[0], paths[1]);
});
test("a failed creation preserves selection and does not open or refresh an unrelated file", async () => {
  const f = creation({ async createVaultEntry() { throw Error("permission denied"); } });
  await assert.rejects(f.run("index"), /permission denied/);
  assert.deepEqual(f.calls, []); assert.deepEqual(f.selected, []);
});
test("new file captures its directory before an asynchronous unsaved-changes decision", async () => {
  let resolve, created;
  const confirm = new Promise(done => { resolve = done; });
  const f = action("handleCreateNote", {
    vaultRoot: "C:/vault", selectedVaultDir: "index", confirmDiscardUnsavedChanges: () => confirm,
    async createVaultNoteFromDefaultName(path) { created = path; },
    setVaultError() {}, t: { errors: { createFileFailed: "failed" } },
  });
  const pending = f.run(); f.context.selectedVaultDir = "other"; resolve(true); await pending;
  assert.equal(created, "index");
});
test("cancelling an unsaved-changes decision does not create a file", async () => {
  let created = false;
  const f = action("handleCreateNote", { vaultRoot: "C:/vault", selectedVaultDir: "index", async confirmDiscardUnsavedChanges() { return false; }, async createVaultNoteFromDefaultName() { created = true; } });
  await f.run(); assert.equal(created, false);
});
