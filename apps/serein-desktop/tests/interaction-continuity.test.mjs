import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as markdown from '../.test-dist/shared/markdown.js';
const root = new URL('../src/', import.meta.url);
function load(path, dependencies = {}, globals = {}) {
  const module = { exports: {} };
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(new URL(path, root), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText, { module, exports: module.exports, require: name => {
    assert.ok(name in dependencies, name); return dependencies[name];
  }, ...globals });
  return module.exports;
}
const { isVerticalWheel, wheelDuration, reversesWheelTarget } = load('editor/wheelInput.ts');
const wheel = (y, mode = 0, x = 0) => ({ deltaY: y, deltaMode: mode, deltaX: x });
test('vertical wheels include fractional and small deltas without device guesses', () => {
  for (const delta of [3.5, 20, 40, 50, 120, 120.5, -120.5, -3.5]) assert.equal(isVerticalWheel(wheel(delta)), true);
});
test('line/page wheels work and horizontal/zero/nonfinite input stays native', () => {
  assert.equal(isVerticalWheel(wheel(3, 1)), true);
  assert.equal(isVerticalWheel(wheel(-1, 2)), true);
  assert.equal(isVerticalWheel(wheel(120, 0, 5)), true);
  assert.equal(isVerticalWheel(wheel(5, 0, 120)), false);
  for (const delta of [0, NaN, Infinity]) assert.equal(isVerticalWheel(wheel(delta)), false);
});
test('reverse gestures cancel stale targets in both directions, not same-direction input', () => {
  assert.equal(reversesWheelTarget(100, 300, -40), true);
  assert.equal(reversesWheelTarget(300, 100, 40), true);
  assert.equal(reversesWheelTarget(100, 300, 40), false);
  assert.equal(reversesWheelTarget(100, 100, -40), false);
  assert.equal(wheelDuration('direct'), 0);
  assert.equal(wheelDuration('standard'), .24);
  assert.equal(wheelDuration('soft'), .32);
});
const { sidebarSession } = load('features/vault-sidebar/sidebarSession.ts');
test('sidebar session survives unmount ownership and remains separate per workspace', () => {
  const sessions = new Map();
  const a = sidebarSession(sessions, '/A'); a.query = ':notes'; a.positions.tree = 450; a.selectedResult = 'result';
  const b = sidebarSession(sessions, '/B'); assert.equal(b.query, ''); b.query = '@work';
  assert.equal(sidebarSession(sessions, '/A'), a); assert.equal(a.positions.tree, 450);
  assert.equal(sidebarSession(sessions, '/B').query, '@work');
  for (let i = 0; i < 15; i++) sidebarSession(sessions, '/'+i);
  assert.equal(sessions.size, 12);
});
const jsx = (type, props) => ({ type, props: props ?? {} });
function nodes(node, predicate) {
  if (Array.isArray(node)) return node.flatMap(n => nodes(n, predicate));
  if (!node || typeof node !== 'object') return [];
  const children = typeof node.props?.children === 'function' ? node.props.children(() => {}) : node.props?.children;
  return [...(predicate(node) ? [node] : []), ...nodes(children, predicate)];
}
function properties(source) {
  const slots = []; let cursor = 0, tree, available = true, apply = true, writes = 0, owner = 'A';
  const timers = new Map(); let timerId = 0;
  const react = {
    useRef(value) { const i=cursor++; return slots[i] ??= { current:value }; },
    useState(value) { const i=cursor++; slots[i] ??= { value }; return [slots[i].value, next => { slots[i].value=typeof next==='function'?next(slots[i].value):next; }]; },
    useEffect(effect, deps) { const i=cursor++; if (!slots[i] || deps.some((d,n)=>d!==slots[i].deps[n])) { slots[i]?.cleanup?.();slots[i]={deps,cleanup:effect()}; } },
  };
  const {DocumentPropertiesPopover} = load('features/shell/DocumentPropertiesPopover.tsx', {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx }, '../../shared/markdown':markdown,
  }, {setTimeout(fn) { timers.set(++timerId,fn);return timerId; }, clearTimeout(id) { timers.delete(id); }});
  const api = {
    getSnapshot: () => ({noteId:owner, markdown:source}),
    applyChanges(request) { if (!apply || request.noteId!==owner || request.baseMarkdown!==source) return false;
      for (const c of request.changes.toReversed()) source=source.slice(0,c.from)+c.insert+source.slice(c.to);
      writes++; return true;
    },
  };
  const props={note:{id:'A',title:'Note',markdown:source},english:false,readEditor:()=>({noteId:owner,api:available?api:null})};
  const render=(sync=true)=>{cursor=0;if(sync)props.note={...props.note,markdown:source};tree=DocumentPropertiesPopover(props);};
  const toggle=()=>nodes(tree,n=>n.type==='button'&&n.props.className==='document-properties-toggle')[0];
  const field=label=>nodes(tree,n=>n.type==='input'&&n.props['aria-label']===label)[0];
  const begin=label=>{
    if (label==='状态') toggle().props.onContextMenu({preventDefault(){}});
    else toggle().props.onDoubleClick({preventDefault(){},target:{closest:()=>label==='标签'?{}:null}});
    render();
  };
  const edit=(label,value)=>{field(label).props.onChange({currentTarget:{value}});render();};
  const blur=()=>{nodes(tree,n=>n.props.className==='document-properties-edit')[0].props.onBlur({currentTarget:{contains:()=>false},relatedTarget:null});render();};
  const change=(label,value)=>{begin(label);edit(label,value);blur();};
  const click=(detail=0)=>toggle().props.onClick({detail});
  const flush=()=>{const pending=[...timers.values()];timers.clear();pending.forEach(fn=>fn());render();};
  render();
  return {props,render,toggle,blur,field,change,begin,edit,click,flush,unmount:()=>slots.forEach(s=>s?.cleanup?.()), get tree(){return tree;}, get source(){return source;},get writes(){return writes;},set available(v){available=v;},set apply(v){apply=v;},set owner(v){owner=v;}};
}
test('rapid property toggles read the current buffer even before React renders', () => {
  const source='\n\n---\nstatus: inactive\ntags: [one]\n---\n# Body\n'; const h=properties(source);
  h.click();h.click(); assert.equal(h.source,source);assert.equal(h.writes,2);
});
test('missing API keeps multiple edits and retries against successive snapshots without fake success', () => {
  const h=properties('---\nstatus: inactive\n---\nBody\n');h.available=false;
  h.change('标签','notes');h.change('别名','Draft');h.click();h.render();
  assert.equal(h.writes,0);assert.equal(h.toggle().props['aria-pressed'],false);
  assert.equal(nodes(h.tree,n=>n.props.role==='alert').length,1);
  h.available=true;nodes(h.tree,n=>n.type==='button'&&n.props.children==='重试')[0].props.onClick();h.render();
  assert.ok(h.source.includes('status: active'));assert.ok(h.source.includes('notes'));assert.ok(h.source.includes('Draft'));
  assert.equal(nodes(h.tree,n=>n.props.role==='alert').length,0);
});
test('rejected transaction stays retryable, unchanged values do not write', () => {
  const h=properties('---\nstatus: inactive\n---\nBody');h.change('状态','inactive');assert.equal(h.writes,0);
  h.apply=false;h.click();h.render();assert.equal(h.toggle().props['aria-pressed'],false);
  h.apply=true;nodes(h.tree,n=>n.type==='button'&&n.props.children==='重试')[0].props.onClick();h.render();assert.equal(h.toggle().props['aria-pressed'],true);
});
test('late blur from A cannot write document B', () => {
  const h=properties('---\ntags: [A]\n---\nBody');h.begin('标签');h.edit('标签','late');const late=h.blur;
  h.owner='B';h.props.note={id:'B',title:'B',markdown:'---\ntags: [B]\n---\nB'};h.render(false);
  late();assert.equal(h.writes,0);
});
test('plain document metadata insertion retains BOM, CRLF and body exactly', () => {
  const source='\uFEFF\r\n# Body\r\n\r\nText';const h=properties(source);h.click();
  assert.equal(h.source,'\uFEFF---\r\nstatus: active\r\n---\r\n'+source.slice(1));
});
test('pointer double-click enters inline editing without writing status or history', () => {
  const source='---\naliases: [Serein]\nstatus: inactive\n---\nBody';const h=properties(source);
  h.click(1);h.click(2);h.begin('别名');h.flush();
  assert.equal(h.field('别名').props.value,'Serein');assert.equal(h.source,source);assert.equal(h.writes,0);
  h.edit('别名','Updated');h.field('别名').props.onKeyDown({key:'Enter',nativeEvent:{isComposing:false},preventDefault(){},stopPropagation(){}});h.render();
  assert.ok(h.source.includes('aliases: [Updated]'));assert.ok(h.source.includes('status: inactive'));assert.equal(h.writes,1);
});
test('inline Escape and unchanged fallback title leave source intact', () => {
  const h=properties('# Body');h.begin('别名');assert.equal(h.field('别名').props.value,'Note');h.blur();assert.equal(h.writes,0);
  h.begin('别名');h.edit('别名','Discard');h.field('别名').props.onKeyDown({key:'Escape',nativeEvent:{isComposing:false},preventDefault(){},stopPropagation(){}});h.render();
  assert.equal(h.source,'# Body');assert.equal(h.writes,0);
});
test('pending single click cancels on unmount or changing documents', () => {
  const h=properties('# Body');h.click(1);h.unmount();h.flush();assert.equal(h.writes,0);
  const b=properties('# Body');b.click(1);b.owner='B';b.props.note={id:'B',title:'B',markdown:'# B'};b.render(false);b.flush();assert.equal(b.writes,0);
});
test('single pointer click toggles once after double-click discrimination', () => {
  const h=properties('---\nstatus: inactive\n---\nBody');h.click(1);assert.equal(h.writes,0);h.flush();assert.equal(h.writes,1);assert.equal(h.toggle().props['aria-pressed'],true);
});
