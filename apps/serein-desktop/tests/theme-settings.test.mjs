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
const readingModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../src/settings/reading.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, {
  module: readingModule, exports: readingModule.exports,
});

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
      if (id === "./reading") return readingModule.exports;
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


test("reading choices survive restart without replacing existing font, theme or workspace preferences", () => {
  const first = settingsStore();
  const saved = { ...defaults.defaultSettings, editorLatinFont: "Consolas", editorCjkFont: "SimSun",
    editorFontSize: 19, editorLineHeight: 1.85, editorListStyle: "squares", editorMeasure: 50,
    editorWidthMode: "reading", editorDecoration: true, theme: "ink", vaultRoot: "E:\\Notes" };
  first.writeSettings(saved);
  const restored = settingsStore(Object.fromEntries(first.entries)).readSettings();
  for (const key of Object.keys(saved)) assert.deepEqual(restored[key], saved[key], key);
});

test("legacy settings gain reading controls without resetting explicit typography", () => {
  const store = settingsStore({ [defaults.SETTINGS_STORAGE_KEY]: JSON.stringify({ editorFontSize: 18,
    editorLineHeight: 1.9, editorLatinFont: "Consolas", editorCjkFont: "Microsoft YaHei" }) });
  const value = store.readSettings();
  assert.equal(value.editorFontSize, 18); assert.equal(value.editorLineHeight, 1.9);
  assert.equal(value.editorListStyle, "circles"); assert.equal(value.editorMeasure, 42);
  assert.equal(value.editorDecoration, true);
});

test("malformed reading preferences fall back safely; window width stays selectable", () => {
  for (const editorMeasure of [null, "wide", {}, -900, 10000]) {
    const value = settingsStore({ [defaults.SETTINGS_STORAGE_KEY]: JSON.stringify({ editorMeasure,
      editorListStyle: "unknown", editorDecoration: "true" }) }).readSettings();
    assert.equal(value.editorListStyle, "circles"); assert.equal(value.editorDecoration, true);
    assert.ok(value.editorMeasure >= 24 && value.editorMeasure <= 80);
  }
  assert.equal(readingModule.exports.normalizeEditorMeasure(0), 0);
  assert.equal(readingModule.exports.readingPresetFor(readingModule.exports.readingPresets.comfortable), "comfortable");
  assert.equal(readingModule.exports.readingPresetFor({editorFontSize: 20, editorLineHeight: 1.9, editorMeasure: 42}), "custom");
});


test("upgrading restores adaptive layout while retaining the previous reading measure", () => {
  for (const editorMeasure of [0, 42, 50]) {
    const restored = settingsStore({ [defaults.SETTINGS_STORAGE_KEY]: JSON.stringify({editorMeasure}) }).readSettings();
    assert.equal(restored.editorWidthMode, "adaptive");
    assert.equal(restored.editorMeasure, editorMeasure);
  }
  assert.equal(defaults.defaultSettings.editorWidthMode, "adaptive");
  const restored = settingsStore({ [defaults.SETTINGS_STORAGE_KEY]: JSON.stringify({editorWidthMode:"reading",editorMeasure:50}) }).readSettings();
  assert.equal(restored.editorWidthMode, "reading");
  assert.equal(restored.editorMeasure, 50);
});

test("typography presets do not impose a layout width", () => {
  assert.equal(readingModule.exports.readingPresetFor({editorFontSize:16,editorLineHeight:1.7,editorMeasure:50}), "comfortable");
  for (const preset of Object.values(readingModule.exports.readingPresets)) assert.equal("editorMeasure" in preset, false);
});

test("window geometry distinguishes legacy outer size from captured inner size", () => {
  const geometry={x:-100,y:40,width:1280,height:820,maximized:false};
  for (const sizeKind of [undefined,"inner"]) {
    const restored=settingsStore({[defaults.SETTINGS_STORAGE_KEY]:JSON.stringify({windowState:{...geometry,sizeKind}})}).readSettings();
    assert.equal(restored.windowState.width,1280);
    assert.equal(restored.windowState.sizeKind,sizeKind);
  }
});

test("scroll preferences survive persistence and old or unknown settings use standard", () => {
  for (const editorScrollMode of ['direct', 'standard', 'soft']) {
    const first = settingsStore(); first.writeSettings({ ...defaults.defaultSettings, editorScrollMode });
    assert.equal(settingsStore(Object.fromEntries(first.entries)).readSettings().editorScrollMode, editorScrollMode);
  }
  for (const editorScrollMode of [undefined, null, 'invalid', 3]) {
    assert.equal(settingsStore({ [defaults.SETTINGS_STORAGE_KEY]: JSON.stringify({ editorScrollMode }) }).readSettings().editorScrollMode, 'standard');
  }
});

test("theme ornament restoration migrates the old automatic off value once", () => {
  for (const editorDecoration of [undefined, false, true]) {
    const original={theme:'v6',editorDecoration,editorScrollMode:'soft',editorFontSize:19};
    const first=settingsStore({[defaults.SETTINGS_STORAGE_KEY]:JSON.stringify(original)});
    const migrated=first.readSettings();
    assert.equal(migrated.editorDecoration,true);
    assert.equal(migrated.editorScrollMode,'soft');assert.equal(migrated.editorFontSize,19);
    first.writeSettings({...migrated,editorDecoration:false});
    const saved=JSON.parse(Object.fromEntries(first.entries)[defaults.SETTINGS_STORAGE_KEY]);
    assert.equal(saved.editorDecorationPreferenceVersion,1);
    const restored=settingsStore(Object.fromEntries(first.entries)).readSettings();
    assert.equal(restored.editorDecoration,false);assert.equal(restored.theme,'v6');
  }
});
