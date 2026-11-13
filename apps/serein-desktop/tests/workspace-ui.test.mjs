import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Execute the real components/handlers with a deterministic hook scheduler.
// Browser geometry, native input methods and filesystem IO are verified separately.
const sourceRoot = new URL('../src/', import.meta.url);
const jsx = (type, props) => ({ type, props: props ?? {} });
function nodes(node, predicate) {
  if (!node || typeof node !== 'object') return [];
  if (Array.isArray(node)) return node.flatMap(item => nodes(item, predicate));
  return [...(predicate(node) ? [node] : []), ...nodes(node.props?.children, predicate)];
}
function paletteHarness() {
  let slots = [], cursor = 0, effects = [], dirty = false, tree, timerId = 0;
  const timers = new Map(), pending = [], opened = [];
  const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const react = {
    useState(initial) {
      const index = cursor++;
      slots[index] ??= { value: typeof initial === 'function' ? initial() : initial };
      return [slots[index].value, next => {
        const value = typeof next === 'function' ? next(slots[index].value) : next;
        if (!Object.is(value, slots[index].value)) { slots[index].value = value; dirty = true; }
      }];
    },
    useRef(value) { const index = cursor++; return slots[index] ??= { current: value }; },
    useMemo(fn, deps) { const index = cursor++; if (!slots[index] || !same(slots[index].deps, deps)) slots[index] = { value: fn(), deps }; return slots[index].value; },
    useEffect(fn, deps) {
      const index = cursor++;
      if (!slots[index] || !same(slots[index].deps, deps)) {
        const previous = slots[index]; slots[index] = { deps, cleanup: previous?.cleanup };
        effects.push(() => { previous?.cleanup?.(); slots[index].cleanup = fn(); });
      }
    },
  };
  const code = fs.readFileSync(new URL('features/palette/CommandPalette.tsx', sourceRoot), 'utf8');
  const module = { exports: {}, window: {
    setTimeout(fn, delay) { const id = ++timerId; timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { timers.delete(id); }, requestAnimationFrame() { return 1; }, cancelAnimationFrame() {},
  }, document: { activeElement: null }, HTMLElement: class {}, AbortController, console: { warn() {} }, require(name) {
    if (name === 'react') return react;
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name === 'lucide-react') return new Proxy({}, { get: (_, key) => String(key) });
    if (name === '../../shared/ui') return { Button: 'Button', cx: (...args) => args.filter(Boolean).join(' '), keepDialogFocusInside() {}, restoreDialogTrigger() {} };
    if (name === '../../vault') return { searchVaultIndexAsync(_index, query, options) { return new Promise((resolve, reject) => pending.push({ query, options, resolve, reject })); } };
    throw new Error(`Unexpected import: ${name}`);
  } };
  vm.runInNewContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, module);
  const props = { open: true, mode: 'quickOpen', title: 'Open', placeholder: 'Find', emptyText: 'No results', indexingText: 'Searching', vaultIndex: { root: '/fake', files: [] }, vaultIndexStatus: 'ready', commands: {}, tagFeaturesEnabled: false, onClose() {}, onRequestVaultIndex() {}, onSearchVaultTags: async () => [], onOpenFile: path => opened.push(path), onRunCommand() {} };
  function render() {
    let iterations = 0;
    do { dirty = false; cursor = 0; effects = []; tree = module.exports.CommandPalette(props); effects.forEach(fn => fn()); assert.ok(++iterations < 20, 'render converges'); } while (dirty);
    return tree;
  }
  const input = () => nodes(tree, node => node.type === 'input')[0];
  const key = (value, extra = {}) => input().props.onKeyDown({ key: value, nativeEvent: {}, ctrlKey: false, metaKey: false, preventDefault() {}, stopPropagation() {}, ...extra });
  const query = value => { input().props.onChange({ target: { value } }); render(); };
  function runSearch() { for (const [id, timer] of [...timers]) if (timer.delay === 180) { timers.delete(id); timer.fn(); } return pending.at(-1); }
  async function settle() { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); render(); }
  render();
  return { props, opened, key, query, render, runSearch, settle, input, get tree() { return tree; } };
}
const results = [
  { path: '/fake/A.md', relativePath: 'A.md', title: 'Alpha' },
  { path: '/fake/A2.md', relativePath: 'A2.md', title: 'Alpha Two' },
];
async function loaded() { const h = paletteHarness(); h.query('Alpha'); h.runSearch().resolve(results); await h.settle(); return h; }

test('new query cannot open results belonging to an older query', async () => {
  const h = await loaded(); h.query('Beta'); h.key('Enter'); assert.equal(h.opened.length, 0);
  h.runSearch().resolve([{ ...results[0], path: '/fake/B.md' }]); await h.settle(); h.key('Enter'); assert.equal(h.opened[0], '/fake/B.md');
});
test('arrow keys select a result rather than always opening item zero', async () => {
  const h = await loaded(); h.key('ArrowDown'); h.render(); h.key('Enter'); assert.equal(h.opened[0], '/fake/A2.md');
  h.key('ArrowUp'); h.render(); h.key('Enter'); assert.equal(h.opened[1], '/fake/A.md');
});
test('input-method confirmation does not execute open', async () => {
  const h = await loaded(); h.key('Enter', { nativeEvent: { isComposing: true, keyCode: 229 } }); assert.equal(h.opened.length, 0);
  h.key('Enter'); assert.equal(h.opened[0], '/fake/A.md');
});
test('search failure keeps query and offers a retry that recovers', async () => {
  const h = paletteHarness(); h.query('Alpha'); h.runSearch().reject(new Error('Synthetic search failure')); await h.settle();
  assert.equal(h.input().props.value, 'Alpha'); assert.equal(nodes(h.tree, node => node.props.role === 'alert').length, 1);
  const retry = nodes(h.tree, node => node.type === 'Button' && node.props.children === '重新搜索')[0]; assert.ok(retry);
  retry.props.onClick(); h.render(); h.runSearch().resolve(results); await h.settle(); h.key('Enter'); assert.equal(h.opened[0], '/fake/A.md');
});
test('a late cancelled response cannot replace the current query', async () => {
  const h = paletteHarness(); h.query('Alpha'); const old = h.runSearch(); h.query('Beta'); const current = h.runSearch();
  current.resolve([{ ...results[0], path: '/fake/B.md' }]); await h.settle(); old.resolve(results); await h.settle(); h.key('Enter'); assert.equal(h.opened[0], '/fake/B.md');
});
test('replacing the index invalidates results even with the same query', async () => {
  const h = await loaded(); h.props.vaultIndex = { root: '/other', files: [] }; h.render(); h.key('Enter'); assert.equal(h.opened.length, 0);
});
test('reopening the palette does not reuse the last search as a current result', async () => {
  const h = await loaded(); h.props.open = false; h.render(); h.props.open = true; h.render(); h.query('Alpha'); h.key('Enter'); assert.equal(h.opened.length, 0);
});

function dragHarness() {
  const source = ts.createSourceFile('App.tsx', fs.readFileSync(new URL('App.tsx', sourceRoot), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let handler;
  function visit(node) { if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'handleFloatingPanelPointerDown') handler = node.initializer.arguments[0].getText(source); ts.forEachChild(node, visit); }
  visit(source); assert.ok(handler);
  const listeners = new Map(), documentListeners = new Map(), style = { cursor: 'text', userSelect: 'auto' };
  const sandbox = { exports: {}, Element: class {}, floatingPanelPosition: { x: 20, y: 100 }, floatingDragCleanupRef: { current: null }, setFloatingPanelPosition() {}, window: { innerWidth: 1280, innerHeight: 900, addEventListener: (key, fn) => listeners.set(key, fn), removeEventListener: key => listeners.delete(key) }, document: { body: { style }, hidden: false, addEventListener: (key, fn) => documentListeners.set(key, fn), removeEventListener: key => documentListeners.delete(key) } };
  vm.runInNewContext(ts.transpileModule(`exports.handler = ${handler}`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, sandbox);
  sandbox.exports.handler({ button: 0, target: {}, currentTarget: { closest: () => null }, clientX: 100, clientY: 100, preventDefault() {} });
  return { listeners, documentListeners, style, sandbox };
}
for (const ending of ['pointerup', 'pointercancel', 'blur']) test(`floating drag restores selection and listeners after ${ending}`, () => {
  const h = dragHarness(); assert.equal(h.style.cursor, 'move'); h.listeners.get(ending)();
  assert.equal(h.style.cursor, 'text'); assert.equal(h.style.userSelect, 'auto'); assert.equal(h.listeners.size, 0); assert.equal(h.documentListeners.size, 0); assert.equal(h.sandbox.floatingDragCleanupRef.current, null);
});

const markdown = await import('../.test-dist/shared/markdown.js');
function renderProperties(activeIndexedFile, source) {
  const code = fs.readFileSync(new URL('features/knowledge-rail/panels/PropertiesPanel.tsx', sourceRoot), 'utf8');
  const sandbox = { exports: {}, require(name) {
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name === '../../../shared/markdown') return markdown;
    throw new Error(`Unexpected import: ${name}`);
  } };
  vm.runInNewContext(ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, sandbox);
  const tree = sandbox.exports.PropertiesPanel({ activeIndexedFile, markdown: source, t: { knowledge: { propertiesTitle: 'Properties', tags: 'Tags', none: 'None', noProperties: 'No properties', aliases: 'Aliases' } } });
  const textContent = node => {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textContent).join('');
    return node?.props ? textContent(node.props.children) : '';
  };
  return textContent(tree);
}
test('an unindexed document shows its real YAML properties and aliases', () => {
  const text = renderProperties(null, '---\ntags: [writing]\nstatus: active\naliases: [Draft]\n---\n# Note');
  assert.ok(text.includes('active')); assert.ok(text.includes('#writing')); assert.ok(text.includes('Draft')); assert.ok(!text.includes('No properties'));
});
test('indexed tag and alias information keeps its existing source', () => {
  const text = renderProperties({ properties: [{ key: 'status', type: 'text', value: 'review' }], tags: ['indexed'], aliases: ['Existing'] }, '# Note');
  assert.ok(text.includes('review')); assert.ok(text.includes('#indexed')); assert.ok(text.includes('Existing'));
});
test('a document without YAML does not fabricate an active status', () => {
  const text = renderProperties(null, '# Note'); assert.ok(text.includes('No properties')); assert.ok(!text.includes('active'));
});
