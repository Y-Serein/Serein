import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import * as defaults from "../.test-dist/app/defaults.js";
import * as metadata from "../.test-dist/app/metadata.js";

const i18nModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/app/i18n.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
  module: i18nModule, exports: i18nModule.exports, require: () => metadata,
});
const i18n = i18nModule.exports;

function settingsStore(initial = {}) {
  const entries = new Map(Object.entries(initial));
  const localStorage = { getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) };
  const module = { exports: {} };
  const source = readFileSync(new URL("../src/settings/storage.ts", import.meta.url), "utf8");
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
    module, exports: module.exports, window: { localStorage }, console,
    require(id) {
      if (id === "../app/defaults") return defaults;
      if (id === "../app/i18n") return i18n;
      throw new Error(`Unexpected settings dependency: ${id}`);
    },
  });
  return { ...module.exports, entries };
}

test("porcelain survives saving and a fresh settings reader without losing user preferences", () => {
  const first = settingsStore();
  first.writeSettings({ ...defaults.defaultSettings, theme: "porcelain", sidebarWidth: 276, uiDensity: "compact", language: "en-US" });
  const second = settingsStore(Object.fromEntries(first.entries));
  const restored = second.readSettings();
  assert.equal(restored.theme, "porcelain");
  assert.equal(restored.sidebarWidth, 276);
  assert.equal(restored.uiDensity, "compact");
  assert.equal(restored.language, "en-US");
});

test("all existing theme preferences still restore, and unknown themes retain the default fallback", () => {
  for (const theme of ["daily", "eye", "ink", "mint", "moss", "v5", "v6", "porcelain"]) {
    const store = settingsStore({ [defaults.SETTINGS_STORAGE_KEY]: JSON.stringify({ theme }) });
    assert.equal(store.readSettings().theme, theme);
  }
  assert.equal(settingsStore({ [defaults.SETTINGS_STORAGE_KEY]: '{"theme":"unknown"}' }).readSettings().theme, defaults.defaultSettings.theme);
  assert.equal(settingsStore({ [defaults.LEGACY_SETTINGS_STORAGE_KEY]: '{"theme":"porcelain"}' }).readSettings().theme, "porcelain");
});

function startup(raw, failStorage = false) {
  const properties = new Map();
  let themeColor;
  const source = readFileSync(new URL("../index.html", import.meta.url), "utf8").match(/<script>([\s\S]*?)<\/script>/)[1];
  const quickNoteSource = readFileSync(new URL("../quick-note.html", import.meta.url), "utf8").match(/<script>([\s\S]*?)<\/script>/)[1];
  assert.equal(source, quickNoteSource, "Both entry points share the startup preference contract");
  vm.runInNewContext(source, {
    localStorage: { getItem() { if (failStorage) throw new Error("Storage blocked"); return raw; } },
    document: {
      documentElement: { style: { setProperty: (key, value) => properties.set(key, value) } },
      querySelector: () => ({ setAttribute: (_, value) => { themeColor = value; } }),
    },
  });
  return { properties, themeColor };
}

test("saved porcelain paints the startup shell before the app loads", () => {
  const result = startup('{"theme":"porcelain"}');
  assert.equal(result.properties.get("--startup-paper"), "#FFFEFA");
  assert.equal(result.properties.get("--startup-panel"), "#F8F7F3");
  assert.equal(result.themeColor, "#FFFEFA");
});

test("startup remains usable with malformed, absent or blocked storage and leaves other themes alone", () => {
  for (const raw of [null, "broken", "null", '{"theme":"v6"}', '{"theme":"daily"}']) {
    assert.equal(startup(raw).properties.size, 0);
  }
  assert.equal(startup(null, true).properties.size, 0);
});

test("the standalone quick note accepts the new persisted theme", () => {
  const source = readFileSync(new URL("../src/features/quick-note/QuickNoteWindow.tsx", import.meta.url), "utf8");
  const ast = ts.createSourceFile("QuickNoteWindow.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const guard = ast.statements.find(node => node.name?.text === "isQuickNoteTheme");
  assert.ok(guard);
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(`${guard.getText(ast)}; module.exports = isQuickNoteTheme;`, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { module });
  assert.equal(module.exports("porcelain"), true);
  assert.equal(module.exports("unknown"), false);
});
