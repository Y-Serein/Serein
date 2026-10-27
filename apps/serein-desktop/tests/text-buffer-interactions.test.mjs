import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { EditorState, EditorSelection, Facet } from "@codemirror/state";
import { textBufferPasteTransaction } from "../.test-dist/editor/textBufferTransactions.js";

// Exercise the actual component functions without bringing a DOM renderer into
// the product build. The fake scheduler controls read/write cancellation races.
const source = readFileSync(new URL("../src/components/MarkdownTextBufferEditor.tsx", import.meta.url), "utf8");
const tree = ts.createSourceFile("editor.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function load(names, bindings = {}) {
  const nodes = names.map((name) => {
    const node = tree.statements.find((item) => item.name?.text === name || (
      ts.isVariableStatement(item) && item.declarationList.declarations.some((declaration) => declaration.name.getText(tree) === name)
    ));
    assert.ok(node, `Actual editor definition ${name} exists`);
    return node.getText(tree);
  });
  const js = ts.transpileModule(`${nodes.join("\n")}\nmodule.exports = {${names.join(",")}};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(js, { module, EditorSelection, ...bindings });
  return module.exports;
}

function pointerFixture(mode = "rich") {
  const options = Facet.define({ combine: () => ({ mode }) });
  const api = load(["textBufferPointerViewportEffect"], {
    textBufferDecorationOptions: options,
    EditorView: { scrollIntoView(target, options) { return { kind: "caret", target, options }; } },
  });
  const state = EditorState.create({ doc: "first\nclicked text" });
  const view = {
    state, coordsAtPos(_position, side) { this.sampledSide = side; return { top: 250, bottom: 275 }; },
    scrollDOM: { getBoundingClientRect() { return { top: 44, bottom: 700 }; } },
    scrollSnapshot() { return { kind: "snapshot" }; },
  };
  return { view, effect: (spec = {}) => api.textBufferPointerViewportEffect(view, state.update({ selection: { anchor: 10 }, userEvent: "select.pointer", ...spec })) };
}
test("Rich pointer selection preserves the clicked caret screen offset when previews change height", () => {
  const f = pointerFixture();
  const result = f.effect();
  assert.equal(result.effects.kind, "caret");
  assert.equal(result.effects.target.head, 10);
  assert.equal(result.effects.options.yMargin, 206);
  assert.equal(result.effects.options.y, "start");
  assert.equal(f.view.state.selection.main.head, 0);
  assert.equal(f.view.sampledSide, result.effects.target.assoc);
});
test("Source, drag ranges and unavailable coordinates retain viewport snapshots", () => {
  assert.equal(pointerFixture("plain").effect().effects.kind, "snapshot");
  assert.equal(pointerFixture().effect({ selection: { anchor: 3, head: 10 } }).effects.kind, "snapshot");
  const f = pointerFixture(); f.view.coordsAtPos = () => null;
  assert.equal(f.effect().effects.kind, "snapshot");
});
test("partially visible clicked lines retain their offset at either viewport edge", () => {
  for (const [top, bottom, margin] of [[690,715,646],[30,55,-14]]) {
    const f = pointerFixture(); f.view.coordsAtPos = () => ({ top, bottom });
    const effect = f.effect().effects;
    assert.equal(effect.kind, "caret"); assert.equal(effect.options.yMargin, margin);
  }
  const f = pointerFixture(); f.view.coordsAtPos = () => ({ top: 710, bottom: 735 });
  assert.equal(f.effect().effects.kind, "snapshot");
});
test("Pointer viewport preservation does not override explicit navigation, typing or another state", () => {
  const f = pointerFixture();
  assert.equal(f.effect({ scrollIntoView: true }), null);
  assert.equal(f.effect({ userEvent: "select" }), null);
  assert.equal(f.effect({ changes: { from: 0, insert: "x" } }), null);
  f.view.state = EditorState.create({ doc: "different" });
  assert.equal(f.effect(), null);
});

class Target extends EventTarget {
  scrollTop = 1000;
  scrollLeft = 0;
  isConnected = true;
  getBoundingClientRect() { return { top: 0, bottom: 600 }; }
}
function fixture() {
  const jobs = [];
  const win = new Target();
  const view = {
    state: EditorState.create({ doc: "x".repeat(5000) }),
    dom: { isConnected: true, ownerDocument: { defaultView: win } },
    scrollDOM: new Target(), contentDOM: new Target(), visibleRanges: [],
    focus() {}, dispatch(spec) { this.state = this.state.update(spec).state; },
    requestMeasure(job) { jobs.push(job); }, lineBlockAt() { return { top: 2800 }; },
    coordsAtPos() { return null; },
  };
  class ResizeObserver { observe() {} disconnect() {} }
  return { view, jobs, win, ResizeObserver };
}
const revealNames = ["textBufferRevealMeasureKey", "textBufferRevealMeasureGeneration", "textBufferRevealCleanup", "textBufferRevealTopMargin", "textBufferRevealMaxCorrections", "revealTextBufferRange"];
for (const settle of [false, true]) {
  for (const betweenPhases of [false, true]) {
    test(`cancelled reveal cannot write after pointer input (settle=${settle}, betweenPhases=${betweenPhases})`, () => {
      const f = fixture();
      const api = load(revealNames, { window: f.win, ResizeObserver: f.ResizeObserver });
      api.revealTextBufferRange(f.view, 100, 100, settle);
      const job = f.jobs.shift();
      const result = betweenPhases ? job.read(f.view) : null;
      f.view.scrollDOM.dispatchEvent(new Event("pointerdown"));
      job.write(betweenPhases ? result : job.read(f.view), f.view);
      assert.equal(f.view.scrollDOM.scrollTop, 1000);
    });
  }
}
test("valid source reveal still positions its target, while a changed document invalidates old work", () => {
  const f = fixture();
  const api = load(revealNames, { window: f.win, ResizeObserver: f.ResizeObserver });
  api.revealTextBufferRange(f.view, 100, 100);
  let job = f.jobs.shift();
  job.write(job.read(f.view), f.view);
  assert.equal(f.view.scrollDOM.scrollTop, 2744);
  f.view.scrollDOM.scrollTop = 900;
  api.revealTextBufferRange(f.view, 100, 100, true);
  job = f.jobs.shift();
  f.view.state = EditorState.create({ doc: "another document" });
  job.write(job.read(f.view), f.view);
  assert.equal(f.view.scrollDOM.scrollTop, 900);
});
test("new reveal supersedes already queued work", () => {
  const f = fixture();
  const api = load(revealNames, { window: f.win, ResizeObserver: f.ResizeObserver });
  api.revealTextBufferRange(f.view, 100, 100, true);
  const old = f.jobs.shift();
  const result = old.read(f.view);
  api.revealTextBufferRange(f.view, 200, 200);
  old.write(result, f.view);
  assert.equal(f.view.scrollDOM.scrollTop, 1000);
});
test("cancelled undo recovery cannot overwrite newer scrolling even if a callback was already queued", () => {
  const callbacks = [];
  const win = {
    requestAnimationFrame(fn) { callbacks.push(fn); return callbacks.length; },
    setTimeout(fn) { callbacks.push(fn); return callbacks.length; },
    cancelAnimationFrame() {}, clearTimeout() {},
  };
  const api = load(["textBufferHistoryScrollJobs", "clearTextBufferHistoryScrollJob", "runTextBufferHistoryWithEditorScroll"], {
    window: win, textBufferSelectionVisible: () => true,
  });
  const view = { scrollDOM: { scrollTop: 1000 } };
  assert.equal(api.runTextBufferHistoryWithEditorScroll(view, () => true), true);
  api.clearTextBufferHistoryScrollJob(view);
  view.scrollDOM.scrollTop = 1800;
  callbacks.forEach((fn) => fn());
  assert.equal(view.scrollDOM.scrollTop, 1800);
});
test("undo uses the destination selection visibility when deciding whether to center it", () => {
  let visible = true, scrollRequest;
  const api = load(["textBufferHistoryScrollJobs", "clearTextBufferHistoryScrollJob", "runTextBufferHistoryWithEditorScroll"], {
    window: {}, textBufferSelectionVisible: () => visible,
    EditorView: { scrollIntoView(selection, options) { scrollRequest = { selection, options }; return {}; } },
  });
  const view = { state: EditorState.create({ doc: "text" }), scrollDOM: { scrollTop: 1000 }, dispatch() {} };
  api.runTextBufferHistoryWithEditorScroll(view, () => { visible = false; return true; });
  assert.equal(scrollRequest.options.y, "center");
});

function clipboardFixture() {
  let resolve;
  const clipboard = new Promise((done) => { resolve = done; });
  const api = load(["textBufferDocumentSessions", "textBufferPasteRequests", "runTextBufferCommand"], {
    readDesktopClipboardText: () => clipboard, textBufferPasteTransaction,
  });
  const view = {
    state: EditorState.create({ doc: "NOTE_A", selection: { anchor: 6 } }), dom: { isConnected: true },
    dispatch(spec) { this.state = this.state.update(spec).state; }, focus() {},
  };
  api.textBufferDocumentSessions.set(view, {});
  let notices = 0;
  return { api, view, resolve, paste: () => api.runTextBufferCommand(view, { action: "paste" }, () => { notices++; }), notices: () => notices };
}
test("menu paste succeeds for its original target and supports empty clipboard", async () => {
  const f = clipboardFixture();
  const pending = f.paste(); f.resolve("[CLIP]");
  assert.equal(await pending, true);
  assert.equal(f.view.state.doc.toString(), "NOTE_A[CLIP]");
  const empty = clipboardFixture();
  const p = empty.paste(); empty.resolve("");
  assert.equal(await p, false);
  assert.equal(empty.view.state.doc.toString(), "NOTE_A");
});
for (const action of ["switch", "sameTextNewNote", "edit", "selection", "unmount"]) {
  test(`pending paste preserves content after ${action} and reports a retry`, async () => {
    const f = clipboardFixture();
    const pending = f.paste();
    if (action === "switch" || action === "sameTextNewNote") {
      f.view.state = EditorState.create({ doc: action === "switch" ? "NOTE_B" : "NOTE_A" });
      f.api.textBufferDocumentSessions.set(f.view, {});
    } else if (action === "edit") f.view.dispatch({ changes: { from: 0, insert: "new " } });
    else if (action === "selection") f.view.dispatch({ selection: { anchor: 0 } });
    else f.view.dom.isConnected = false;
    const expected = f.view.state.doc.toString();
    f.resolve("[CLIP]");
    assert.equal(await pending, false);
    assert.equal(f.view.state.doc.toString(), expected);
    assert.equal(f.notices(), 1);
  });
}
