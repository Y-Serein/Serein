import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function browserPreferences(storage) {
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/features/vault-sidebar/fileBrowser.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText, { module, exports: module.exports, Intl, window: { localStorage: storage } });
  return module.exports;
}

test("file sorting is numeric, keeps folders first and never changes the original tree", () => {
  const { sortedEntries } = browserPreferences({ getItem: () => null });
  const entries = [{name:"note10.md",kind:"file"},{name:"Z",kind:"directory"},{name:"note2.md",kind:"file"}];
  const original = JSON.stringify(entries);
  assert.deepEqual(Array.from(sortedEntries(entries, "name"), e => e.name), ["Z", "note2.md", "note10.md"]);
  assert.deepEqual(Array.from(sortedEntries(entries, "descending"), e => e.name), ["Z", "note10.md", "note2.md"]);
  assert.equal(sortedEntries(entries, "original"), entries);
  assert.equal(JSON.stringify(entries), original);
});

test("file browser preferences recover from corrupt or blocked storage", () => {
  for (const getItem of [() => "{", () => "null", () => { throw Error("blocked"); }]) {
    const value = browserPreferences({ getItem }).readFileBrowserPreferences();
    assert.equal(value.view, "tree"); assert.equal(value.sort, "original");
  }
  const value = browserPreferences({ getItem: () => '{"view":"list","sort":"descending"}' }).readFileBrowserPreferences();
  assert.equal(value.view, "list"); assert.equal(value.sort, "descending");
});

test("long file labels retain a continuous name for natural ellipsis", () => {
  const { fileNameParts } = browserPreferences({ getItem: () => null });
  const name = "Project_00_相同前缀_重要的项目说明_最终.md";
  const parts = fileNameParts(name);
  assert.equal(parts.join(""), name); assert.equal(parts[0], name); assert.equal(parts[1], "");
  assert.equal(fileNameParts("short.md")[1], "");
});
