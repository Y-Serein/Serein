import test from "node:test";
import assert from "node:assert/strict";
import JSZip from "jszip";
import {
  addMindmapChild,
  addMindmapRelationship,
  deleteMindmapBranch,
  insertedMindmapLineFrom,
  moveMindmapNodeAsChild,
  moveMindmapNodeAfter,
  moveMindmapNodeBefore,
  outdentMindmapNode,
  parseMarkdownMindmap,
  renameMindmapNode,
  removeMindmapRelationship,
  setMindmapSummary,
  updateMindmapNodeBody,
  updateMindmapNodeContent,
} from "../.test-dist/features/mindmap/model.js";
import { layoutMarkdownMindmap, mindmapEdgePath } from "../.test-dist/features/mindmap/layout.js";
import { deriveMindmapRelationships, mindmapSummary, projectMindmapTopics } from "../.test-dist/features/mindmap/projection.js";
import { buildXmindArchive } from "../.test-dist/features/mindmap/xmindExport.js";
import { importXmindArchive } from "../.test-dist/features/mindmap/xmindImport.js";
import { inspectXmindArchive } from "../.test-dist/features/mindmap/xmindImport.js";
import { mindmapDecorations, exportedMindmapSvg } from "../.test-dist/features/mindmap/scene.js";
import { mapMindmapNodeIds, fitMindmapView, collapseMindmapToLevel, parseMindmapExpansionLevel, visibleMindmapSelection } from "../.test-dist/features/mindmap/viewState.js";
import { xmindMetadata, stripXmindMetadata } from "../.test-dist/features/mindmap/xmindMetadata.js";
import { renderMarkdownBody } from "../.test-dist/export/markdownExport.js";
import { markdownToDocxBytes } from "../.test-dist/export/docxExport.js";

function applyMutation(markdown, result) {
  assert.equal(result.ok, true);
  return [...result.mutation.changes]
    .sort((left, right) => right.from - left.from)
    .reduce((value, change) => value.slice(0, change.from) + change.insert + value.slice(change.to), markdown);
}

test("variable-size layout wraps long titles without overlap in both directions", () => {
  const map = parseMarkdownMindmap("# 中文根主题\n\n## " + "中文长标题 English title ".repeat(9) + "\n\n### Child A\n\n### Child B\n\n## Short\n\n### Child C");
  const root = projectMindmapTopics(map).root;
  for (const mode of ["right", "balanced", "timeline"]) {
    const layout = layoutMarkdownMindmap(root, mode, new Set(), false);
    const long = layout.nodes.find(item => item.node.text.startsWith("中文长标题"));
    assert.ok(long.topic.lines.length > 1);
    assert.ok(long.height > 50);
    for (let a = 0; a < layout.nodes.length; a++) for (let b = a + 1; b < layout.nodes.length; b++) {
      const one = layout.nodes[a], two = layout.nodes[b];
      assert.ok(one.x + one.width <= two.x || two.x + two.width <= one.x || one.y + one.height <= two.y || two.y + two.height <= one.y, `${mode}: ${one.node.text} overlaps ${two.node.text}`);
    }
  }
});

test("source transactions keep topic selection and folded identities after earlier edits", () => {
  const markdown = "# Root\n\n## Before\n\n## Selected\n\n### Nested\n\n## After";
  const before = parseMarkdownMindmap(markdown);
  const result = renameMindmapNode(before, before.nodes.find(node => node.text === "Before").id, "Much longer title");
  const after = parseMarkdownMindmap(applyMutation(markdown, result));
  const ids = mapMindmapNodeIds(before, after, result.mutation.changes);
  for (const title of ["Selected", "Nested", "After"]) {
    assert.equal(after.nodeById.get(ids.get(before.nodes.find(node => node.text === title).id)).text, title);
  }
  const removed = deleteMindmapBranch(before, before.nodes.find(node => node.text === "Selected").id);
  const deleted = parseMarkdownMindmap(applyMutation(markdown, removed));
  assert.equal(mapMindmapNodeIds(before, deleted, removed.mutation.changes).has(before.nodes.find(node => node.text === "Selected").id), false);
});

test("fit includes every node even on small viewports and large maps", () => {
  const bounds = { minX: -300, minY: -900, maxX: 1400, maxY: 900 };
  const view = fitMindmapView(bounds, 450, 340);
  assert.ok(view.x + bounds.minX * view.zoom >= 31);
  assert.ok(view.x + bounds.maxX * view.zoom <= 419);
  assert.ok(view.y + bounds.minY * view.zoom >= 31);
  assert.ok(view.y + bounds.maxY * view.zoom <= 309);
});

test("SVG preserves wrapped titles, full annotations, neutral and transparent backgrounds", () => {
  const map = parseMarkdownMindmap("# Root\n\n> [!summary] A complete summary longer than eighteen characters\n\n## Source\n[Target](#target)\n\n## Target");
  const layout = layoutMarkdownMindmap(projectMindmapTopics(map).root, "balanced", new Set(), false);
  const { bounds, relationships } = mindmapDecorations(layout, map);
  assert.ok(relationships.length === 1);
  assert.ok(bounds.minY <= relationships[0].cy - 18);
  const svg = exportedMindmapSvg(layout, map, "sage");
  assert.match(svg, /A complete summary longer than eighteen characters/);
  assert.match(svg, /font-size="20"/);
  assert.match(svg, /#fafcfb/);
  assert.doesNotMatch(svg, /…/);
  assert.doesNotMatch(exportedMindmapSvg(layout, map, "sage", true), /fill="#fafcfb"/);
});

test("imports a selected sheet while preserving images, metadata, duplicate relations and summary range on roundtrip", async () => {
  const zip = new JSZip();
  const image = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  zip.file("resources/sample.png", image, { base64: true });
  zip.file("content.json", JSON.stringify([
    { id: "sheet-a", title: "First", rootTopic: { id: "root-a", title: "Alpha" } },
    { id: "sheet-b", title: "Second", relationships: [{ end1Id: "one", end2Id: "two", title: "Review" }], rootTopic: {
      id: "root-b", title: "Beta", summaries: [{ topicId: "sum", range: "(1,1)" }], children: {
        attached: [
          { id: "one", title: "Same", image: { src: "xap:resources/sample.png" }, style: { properties: { "svg:fill": "#ff0000" } } },
          { id: "two", title: "Same" },
        ], detached: [{ id: "float", title: "Floating" }], summary: [{ id: "sum", title: "Only second" }],
      },
    } },
  ]));
  const bytes = await zip.generateAsync({ type: "uint8array" });
  assert.deepEqual((await inspectXmindArchive(bytes)).map(sheet => sheet.title), ["First", "Second"]);
  const imported = await importXmindArchive(bytes, "Combined", { sheetIndex: 1 });
  assert.equal(imported.importedImages, 1);
  assert.equal(imported.omittedRelationships, 0);
  assert.doesNotMatch(imported.markdown, /Alpha/);
  const map = parseMarkdownMindmap(imported.markdown);
  assert.equal(deriveMindmapRelationships(map).length, 1);
  const topic = map.nodes.find(node => xmindMetadata(node.bodyMarkdown)?.id === "one");
  const renamed = parseMarkdownMindmap(applyMutation(imported.markdown, renameMindmapNode(map, topic.id, "Renamed")));
  assert.equal(deriveMindmapRelationships(renamed).length, 1);
  const archive = await buildXmindArchive(renamed, "Second");
  const exported = await JSZip.loadAsync(archive);
  const [sheet] = JSON.parse(await exported.file("content.json").async("string"));
  assert.equal(sheet.id, "sheet-b");
  assert.equal(JSON.parse(await exported.file("metadata.json").async("string")).activeSheetId, "sheet-b");
  assert.equal(sheet.rootTopic.children.attached[0].id, "one");
  assert.equal(sheet.rootTopic.children.attached[0].title, "Renamed");
  assert.equal(sheet.rootTopic.children.attached[0].style.properties["svg:fill"], "#ff0000");
  assert.ok(exported.file(sheet.rootTopic.children.attached[0].image.src.replace(/^xap:/, "")));
  assert.equal(sheet.rootTopic.children.detached[0].id, "float");
  assert.equal(sheet.rootTopic.summaries[0].range, "(1,1)");
  assert.deepEqual([sheet.relationships[0].end1Id, sheet.relationships[0].end2Id], ["one", "two"]);
});

test("re-export retains all imported sheets instead of flattening them", async () => {
  const zip = new JSZip();
  zip.file("content.json", JSON.stringify(["Alpha", "Beta"].map((title, index) => ({ title, rootTopic: { id: `root-${index}`, title } }))));
  const imported = await importXmindArchive(await zip.generateAsync({ type: "uint8array" }), "Combined");
  const archive = await buildXmindArchive(parseMarkdownMindmap(imported.markdown), "Combined");
  const exported = await JSZip.loadAsync(archive);
  assert.deepEqual(JSON.parse(await exported.file("content.json").async("string")).map(sheet => sheet.title), ["Alpha", "Beta"]);
  const added = parseMarkdownMindmap(`${imported.markdown}\n## Added branch\nNew body.\n`);
  const withAdded = await JSZip.loadAsync(await buildXmindArchive(added, "Combined"));
  const extraSheet = JSON.parse(await withAdded.file("content.json").async("string")).at(-1);
  assert.equal(extraSheet.rootTopic.children.attached[0].title, "Added branch");
  assert.match(extraSheet.rootTopic.children.attached[0].notes.plain.content, /New body/);
});

test("metadata stays out of rendered notes while literal code examples remain intact", async () => {
  const literal = '<!-- serein-xmind {"id":"code-example"} -->';
  const annotation = '<!-- serein-xmind {"id":"actual-topic"} -->';
  const source = `\`\`\`html\n${literal}\n\`\`\`\n\n${annotation}\n`;
  assert.equal(xmindMetadata(source).id, "actual-topic");
  assert.match(stripXmindMetadata(source), /code-example/);
  assert.doesNotMatch(stripXmindMetadata(source), /actual-topic/);
  assert.match(renderMarkdownBody(source), /code-example/);
  assert.doesNotMatch(renderMarkdownBody(source), /actual-topic/);
  const docx = await JSZip.loadAsync(await markdownToDocxBytes(source, { title: "Notes" }));
  const documentXml = await docx.file("word/document.xml").async("string");
  assert.match(documentXml, /code-example/);
  assert.doesNotMatch(documentXml, /actual-topic/);
});

test("task notes, partial progress and non-task markers survive roundtrip", async () => {
  const zip = new JSZip();
  zip.file("content.json", JSON.stringify([{ rootTopic: { id: "root", title: "Root", children: { attached: [
    { id: "task", title: "Task", notes: { plain: { content: "Keep this note." } }, markers: [{ markerId: "task-oct" }, { markerId: "priority-1" }] },
    { id: "next", title: "Next" },
  ] } } }]));
  const imported = await importXmindArchive(await zip.generateAsync({ type: "uint8array" }), "Root");
  const map = parseMarkdownMindmap(imported.markdown);
  assert.equal(xmindMetadata(map.nodes.find(node => node.text === "Task").bodyMarkdown).id, "task");
  const exported = await JSZip.loadAsync(await buildXmindArchive(map, "Tasks"));
  const task = JSON.parse(await exported.file("content.json").async("string"))[0].rootTopic.children.attached[0];
  assert.match(task.notes.plain.content, /Keep this note/);
  assert.match(imported.markdown, /^ {6}> Keep this note\./m);
  assert.deepEqual(task.markers.map(marker => marker.markerId), ["priority-1", "task-oct"]);
});

test("XMind visible-scope export excludes folded descendants and rejects duplicate identities", async () => {
  const map = parseMarkdownMindmap("# Root\n\n## Visible\n\n### Folded\n");
  const projected = projectMindmapTopics(map).root;
  const pruned = { ...projected, children: projected.children.map(node => ({ ...node, children: [] })) };
  const exported = await JSZip.loadAsync(await buildXmindArchive(map, "Visible", {}, pruned));
  assert.doesNotMatch(await exported.file("content.json").async("string"), /Folded/);
  const zip = new JSZip();
  zip.file("content.json", JSON.stringify([{ rootTopic: { id: "same", title: "Root", children: { attached: [{ id: "same", title: "Child" }] } } }]));
  await assert.rejects(importXmindArchive(await zip.generateAsync({ type: "uint8array" }), "Root"), /duplicated/);
});

test("ZIP expansion and missing resources have explicit failure and partial success paths", async () => {
  const zip = new JSZip();
  zip.file("content.json", JSON.stringify([{ rootTopic: { title: "Root", image: { src: "xap:resources/missing.png" } } }]));
  const partial = await importXmindArchive(await zip.generateAsync({ type: "uint8array" }), "Root");
  assert.equal(partial.omittedImages, 1);
  assert.match(partial.markdown, /^# Root/);
  zip.file("content.json", " ".repeat(8 * 1024 * 1024 + 1));
  await assert.rejects(importXmindArchive(await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" }), "Root"), /size limit/);
});

test("derives a single tree from frontmatter title, headings, and nested lists", () => {
  const markdown = [
    "---",
    "title: Roadmap",
    "---",
    "",
    "Preface.",
    "",
    "# Product",
    "Product body.",
    "",
    "## Editor",
    "- [x] Rich edit",
    "  - Source edit",
    "",
    "# Delivery",
  ].join("\n");

  const map = parseMarkdownMindmap(markdown, "Fallback");
  assert.equal(map.root.text, "Roadmap");
  assert.deepEqual(map.root.children.map((node) => node.kind), ["paragraph", "heading", "heading"]);
  assert.equal(map.root.children[0].text, "Preface.");
  const product = map.nodes.find((node) => node.text === "Product");
  const editor = map.nodes.find((node) => node.text === "Editor");
  const richEdit = map.nodes.find((node) => node.text === "Rich edit");
  assert.ok(product && editor && richEdit);
  assert.equal(editor.parentId, product.id);
  assert.equal(richEdit.parentId, editor.id);
  assert.equal(richEdit.taskChecked, true);
  assert.equal(richEdit.children.find((node) => node.kind === "list")?.text, "Source edit");
  assert.match(map.root.bodyMarkdown, /Preface/);
  assert.match(product.bodyMarkdown, /Product body/);
});

test("exports an XMind workbook with topics, notes, task markers, summary, and relationship", async () => {
  const markdown = [
    "# 项目",
    "> [!summary] 第一阶段",
    "",
    "## 计划",
    "计划正文。 [评审](#评审)",
    "",
    "- [x] 完成任务",
    "",
    "## 评审",
    "评审正文。",
  ].join("\n");
  const map = parseMarkdownMindmap(markdown, "Fallback");
  const archive = await buildXmindArchive(map, "项目导图");
  assert.equal(new Uint8Array(archive)[0], 0x50);
  assert.equal(new Uint8Array(archive)[1], 0x4b);

  const zip = await JSZip.loadAsync(archive);
  assert.ok(zip.file("content.json"));
  assert.ok(zip.file("metadata.json"));
  assert.ok(zip.file("manifest.json"));
  const metadata = JSON.parse(await zip.file("metadata.json").async("string"));
  assert.equal(metadata.dataStructureVersion, "2");
  const [sheet] = JSON.parse(await zip.file("content.json").async("string"));
  assert.equal(sheet.title, "项目导图");
  assert.equal(sheet.rootTopic.title, "项目");
  const [plan, review] = sheet.rootTopic.children.attached;
  assert.deepEqual([plan.title, review.title], ["计划", "评审"]);
  assert.match(plan.notes.plain.content, /计划正文/);
  assert.equal(plan.children.attached[0].title, "完成任务");
  assert.ok(plan.children.attached[0].markers.length > 0);
  assert.equal(sheet.relationships[0].end1Id, plan.id);
  assert.equal(sheet.relationships[0].end2Id, review.id);
  assert.equal(sheet.relationships[0].title, "评审");
  assert.equal(sheet.rootTopic.summaries[0].range, "(0,1)");
  assert.equal(sheet.rootTopic.children.summary[0].title, "第一阶段");

  const imported = await importXmindArchive(new Uint8Array(archive), "Fallback");
  const importedMap = parseMarkdownMindmap(imported.markdown, "Fallback");
  assert.equal(imported.title, "项目");
  assert.equal(importedMap.root.text, "项目");
  assert.equal(importedMap.nodes.find((node) => node.text === "完成任务")?.taskChecked, true);
  assert.equal(mindmapSummary(importedMap.root), "第一阶段");
  assert.deepEqual(deriveMindmapRelationships(importedMap).map(({ fromId, toId }) => [
    importedMap.nodeById.get(fromId)?.text,
    importedMap.nodeById.get(toId)?.text,
  ]), [["计划", "评审"]]);
  assert.equal(imported.omittedRelationships, 0);
});

test("rejects invalid XMind workbooks before creating a draft", async () => {
  const zip = new JSZip();
  zip.file("content.json", JSON.stringify([{ title: "Empty" }]));
  await assert.rejects(importXmindArchive(await zip.generateAsync({ type: "uint8array" }), "Fallback"), /no readable root topic/);
});

test("imports every XMind sheet and detached topic into one editable Markdown tree", async () => {
  const zip = new JSZip();
  zip.file("content.json", JSON.stringify([
    { title: "Sheet A", rootTopic: { id: "a", title: "Alpha", markers: [{ markerId: "task-done" }], children: { attached: [{ id: "a1", title: "First" }] } } },
    { title: "Sheet B", rootTopic: { id: "b", title: "Beta", children: { detached: [{ id: "b1", title: "Floating" }] } } },
  ]));
  const imported = await importXmindArchive(await zip.generateAsync({ type: "uint8array" }), "Combined");
  const map = parseMarkdownMindmap(imported.markdown, "Fallback");
  assert.equal(map.root.text, "Combined");
  assert.deepEqual(projectMindmapTopics(map).root.children.map((node) => node.text), ["Alpha", "Beta"]);
  assert.equal(map.nodes.find((node) => node.text === "Floating")?.parentId, map.nodes.find((node) => node.text === "Beta")?.id);
  assert.match(imported.markdown, /> \[!xmind-task\] done/);
});

test("preserves supported XMind topic hyperlinks and reports links that cannot be converted", async () => {
  const zip = new JSZip();
  zip.file("content.json", JSON.stringify([{
    rootTopic: {
      id: "root", title: "Root", children: { attached: [
        { id: "one", title: "One", href: "https://example.com/guide" },
        { id: "two", title: "Two", href: "xmind:#one" },
        { id: "three", title: "Three", href: "xap:resources/attachment.pdf" },
      ] },
    },
  }]));
  const imported = await importXmindArchive(await zip.generateAsync({ type: "uint8array" }), "Fallback");
  assert.match(imported.markdown, /> \[XMind link]\(<https:\/\/example\.com\/guide>\)/);
  assert.match(imported.markdown, /> \[XMind link]\(<#serein-topic-one>\)/);
  assert.equal(imported.omittedHyperlinks, 1);
});

test("uses the first H1 as an editable root without duplicating it", () => {
  const markdown = "# Root\nRoot body.\n\n## Child\nChild body.";
  const map = parseMarkdownMindmap(markdown, "Fallback");
  assert.equal(map.root.text, "Root");
  assert.deepEqual(map.root.children.map((node) => node.kind), ["paragraph", "heading"]);
  assert.equal(map.root.children.find((node) => node.kind === "heading")?.text, "Child");

  const renamed = applyMutation(markdown, renameMindmapNode(map, "root", "Renamed"));
  assert.match(renamed, /^# Renamed$/m);
  assert.doesNotMatch(renamed, /^# Root$/m);
});

test("creates an H1 root when a filename fallback root is renamed", () => {
  const markdown = "Opening paragraph.\n\n- item";
  const map = parseMarkdownMindmap(markdown, "notes.md");
  const renamed = applyMutation(markdown, renameMindmapNode(map, "root", "Notes"));
  assert.match(renamed, /^# Notes\n\nOpening paragraph/);
});

test("updates only the selected node body and preserves child source", () => {
  const markdown = "# Root\n\n## Parent\nOld body.\n\n### Child\nChild body.";
  const map = parseMarkdownMindmap(markdown, "Fallback");
  const parent = map.nodes.find((node) => node.text === "Parent");
  assert.ok(parent);
  const updated = applyMutation(markdown, updateMindmapNodeBody(map, parent.id, "New body.\n\n"));
  assert.match(updated, /## Parent\nNew body\.\n\n### Child/);
  assert.match(updated, /Child body\./);
});

test("adds a child heading and deletes a complete branch without touching the next sibling", () => {
  const markdown = "# Root\n\n## A\nBody A.\n\n### A1\nBody A1.\n\n## B\nBody B.";
  const map = parseMarkdownMindmap(markdown, "Fallback");
  const a = map.nodes.find((node) => node.text === "A");
  assert.ok(a);

  const withChild = applyMutation(markdown, addMindmapChild(map, a.id, "A2"));
  assert.match(withChild, /### A2/);

  const deleted = applyMutation(markdown, deleteMindmapBranch(map, a.id));
  assert.doesNotMatch(deleted, /## A/);
  assert.doesNotMatch(deleted, /### A1/);
  assert.match(deleted, /## B\nBody B\./);
});

test("locates the inserted node after adding or moving a branch", () => {
  const markdown = "# Root\n\n## A\n\n## B";
  const map = parseMarkdownMindmap(markdown, "Fallback");
  const a = map.nodes.find((node) => node.text === "A");
  const b = map.nodes.find((node) => node.text === "B");
  assert.ok(a && b);

  const added = addMindmapChild(map, a.id, "New child");
  assert.equal(added.ok, true);
  const withChild = parseMarkdownMindmap(applyMutation(markdown, added), "Fallback");
  assert.equal(withChild.nodes.find((node) => node.lineFrom === insertedMindmapLineFrom(added.mutation.changes))?.text, "New child");

  const moved = moveMindmapNodeAfter(map, a.id, b.id);
  assert.equal(moved.ok, true);
  const afterMove = parseMarkdownMindmap(applyMutation(markdown, moved), "Fallback");
  assert.equal(afterMove.nodes.find((node) => node.lineFrom === insertedMindmapLineFrom(moved.mutation.changes))?.text, "A");
});

test("moves a heading branch under another heading and adjusts all heading levels", () => {
  const markdown = "# Root\n\n## A\n\n### A1\n\n## B";
  const map = parseMarkdownMindmap(markdown, "Fallback");
  const a = map.nodes.find((node) => node.text === "A");
  const b = map.nodes.find((node) => node.text === "B");
  assert.ok(a && b);

  const moved = applyMutation(markdown, moveMindmapNodeAsChild(map, a.id, b.id));
  assert.match(moved, /## B[\s\S]*### A[\s\S]*#### A1/);
});

test("reorders sibling branches without dropping their Markdown body", () => {
  const markdown = "# Root\n\n## A\nBody A.\n\n## B\nBody B.\n\n## C\nBody C.";
  const map = parseMarkdownMindmap(markdown, "Fallback");
  const a = map.nodes.find((node) => node.text === "A");
  const b = map.nodes.find((node) => node.text === "B");
  const c = map.nodes.find((node) => node.text === "C");
  assert.ok(a && b && c);

  const moved = applyMutation(markdown, moveMindmapNodeAfter(map, a.id, c.id));
  assert.match(moved, /## B\nBody B\.[\s\S]*## C\nBody C\.[\s\S]*## A\nBody A\./);

  const reordered = parseMarkdownMindmap(moved, "Fallback");
  const movedA = reordered.nodes.find((node) => node.text === "A");
  const movedB = reordered.nodes.find((node) => node.text === "B");
  assert.ok(movedA && movedB);
  const before = applyMutation(moved, moveMindmapNodeBefore(reordered, movedA.id, movedB.id));
  assert.match(before, /## A\nBody A\.[\s\S]*## B\nBody B\.[\s\S]*## C\nBody C\./);
});

test("rejects sibling drops that would silently change the Markdown tree", () => {
  const markdown = "# Root\n\n## A\n### Child\n\n## B\n- Item";
  const map = parseMarkdownMindmap(markdown, "Fallback");
  const child = map.nodes.find((node) => node.text === "Child");
  const b = map.nodes.find((node) => node.text === "B");
  const item = map.nodes.find((node) => node.text === "Item");
  assert.ok(child && b && item);
  assert.deepEqual(moveMindmapNodeBefore(map, child.id, b.id), { ok: false, reason: "invalid-target" });
  assert.deepEqual(moveMindmapNodeAfter(map, item.id, b.id), { ok: false, reason: "invalid-target" });
});

test("reorders list siblings while keeping a nested child with its parent", () => {
  const markdown = "# Root\n\n- One\n  - Child\n- Two\n- Three";
  const map = parseMarkdownMindmap(markdown, "Fallback");
  const one = map.nodes.find((node) => node.text === "One");
  const three = map.nodes.find((node) => node.text === "Three");
  assert.ok(one && three);

  const moved = applyMutation(markdown, moveMindmapNodeAfter(map, one.id, three.id));
  const reordered = parseMarkdownMindmap(moved, "Fallback");
  assert.deepEqual(reordered.root.children.filter((node) => node.kind === "list").map((node) => node.text), ["Two", "Three", "One"]);
  assert.equal(reordered.nodes.find((node) => node.text === "Child")?.parentId, reordered.nodes.find((node) => node.text === "One")?.id);
});

test("blocks moving a heading directly into a list item", () => {
  const markdown = "---\ntitle: Root\n---\n\n- item\n\n# Heading";
  const map = parseMarkdownMindmap(markdown, "Fallback");
  const heading = map.nodes.find((node) => node.text === "Heading");
  const item = map.nodes.find((node) => node.text === "item");
  assert.ok(heading && item);
  assert.deepEqual(moveMindmapNodeAsChild(map, heading.id, item.id), { ok: false, reason: "heading-into-list" });
});

test("outdents skipped heading levels to the actual grandparent level", () => {
  const markdown = "# Root\n\n## Parent\n\n#### Child";
  const map = parseMarkdownMindmap(markdown, "Fallback");
  const child = map.nodes.find((node) => node.text === "Child");
  assert.ok(child);
  const outdented = applyMutation(markdown, outdentMindmapNode(map, child.id));
  assert.match(outdented, /## Parent[\s\S]*## Child/);
  assert.doesNotMatch(outdented, /#### Child/);
});

test("derives paragraph, table, and code as ordered child nodes instead of one heading card", () => {
  const markdown = [
    "# Root",
    "",
    "## Product",
    "Product body.",
    "",
    "| Module | State |",
    "| --- | --- |",
    "| Table | Visible |",
    "",
    "```ts",
    "const view = \"mindmap\";",
    "```",
  ].join("\n");
  const map = parseMarkdownMindmap(markdown, "Fallback");
  const product = map.nodes.find((node) => node.text === "Product");
  assert.ok(product);
  assert.deepEqual(product.children.map((node) => node.kind), ["paragraph", "table", "code"]);
  assert.match(product.children[1].sourceMarkdown, /\| Module \| State \|/);
  assert.match(product.children[2].sourceMarkdown, /const view = "mindmap";/);

  const canvasLayout = layoutMarkdownMindmap(map.root, "right", new Set(), true);
  const exportLayout = layoutMarkdownMindmap(map.root, "right", new Set(), false);
  const code = product.children.find((node) => node.kind === "code");
  const table = product.children.find((node) => node.kind === "table");
  assert.ok(code && table);
  const canvasCode = canvasLayout.nodeById.get(code.id);
  const exportCode = exportLayout.nodeById.get(code.id);
  const canvasTable = canvasLayout.nodeById.get(table.id);
  const exportTable = exportLayout.nodeById.get(table.id);
  assert.ok(canvasCode && exportCode && canvasTable && exportTable);
  assert.ok(canvasCode.width > exportCode.width);
  assert.ok(canvasTable.width > exportTable.width);

  const projection = projectMindmapTopics(map);
  assert.deepEqual(projection.root.children.map((node) => node.kind), ["heading"]);
  assert.deepEqual(projection.contentByTopic.get(product.id)?.map((node) => node.kind), ["paragraph", "table", "code"]);
  assert.equal(layoutMarkdownMindmap(projection.root, "right", new Set()).nodeById.has(code.id), false);
});

test("stores summaries and relationships as ordinary Markdown and projects them from current source", () => {
  const markdown = "# Root\n\n## Plan\nPlan body.\n\n## Review\nReview body.";
  const map = parseMarkdownMindmap(markdown, "Fallback");
  const plan = map.nodes.find((node) => node.text === "Plan");
  const review = map.nodes.find((node) => node.text === "Review");
  assert.ok(plan && review);

  const withSummary = applyMutation(markdown, setMindmapSummary(map, "root", "First milestone"));
  const summaryMap = parseMarkdownMindmap(withSummary, "Fallback");
  assert.equal(mindmapSummary(summaryMap.root), "First milestone");
  assert.equal(projectMindmapTopics(summaryMap).contentByTopic.get("root")?.length, 0);
  assert.match(withSummary, /## Plan[\s\S]*## Review/);

  const summaryPlan = summaryMap.nodes.find((node) => node.text === "Plan");
  const summaryReview = summaryMap.nodes.find((node) => node.text === "Review");
  assert.ok(summaryPlan && summaryReview);
  const withRelation = applyMutation(withSummary, addMindmapRelationship(summaryMap, summaryPlan.id, summaryReview.id));
  const relationMap = parseMarkdownMindmap(withRelation, "Fallback");
  assert.match(withRelation, /\[Review\]\(#review\)/);
  assert.deepEqual(deriveMindmapRelationships(relationMap).map(({ fromId, toId }) => [
    relationMap.nodeById.get(fromId)?.text,
    relationMap.nodeById.get(toId)?.text,
  ]), [["Plan", "Review"]]);

  const relation = deriveMindmapRelationships(relationMap)[0];
  const withoutRelation = applyMutation(withRelation, removeMindmapRelationship(relationMap, relation.from, relation.to));
  assert.equal(deriveMindmapRelationships(parseMarkdownMindmap(withoutRelation, "Fallback")).length, 0);
  assert.match(withoutRelation, /Plan body\./);

  const updated = applyMutation(withRelation, setMindmapSummary(relationMap, "root", "Second milestone"));
  assert.equal(mindmapSummary(parseMarkdownMindmap(updated, "Fallback").root), "Second milestone");
  assert.equal((updated.match(/\[!summary\]/g) ?? []).length, 1);
  const removed = applyMutation(updated, setMindmapSummary(parseMarkdownMindmap(updated, "Fallback"), "root", ""));
  assert.equal(mindmapSummary(parseMarkdownMindmap(removed, "Fallback").root), null);
});

test("rejects ambiguous heading relations rather than linking to a duplicate target", () => {
  const markdown = "# Root\n\n## Source\n\n## Same\n\n## Same";
  const map = parseMarkdownMindmap(markdown, "Fallback");
  const source = map.nodes.find((node) => node.text === "Source");
  const same = map.nodes.find((node) => node.text === "Same");
  assert.ok(source && same);
  assert.deepEqual(addMindmapRelationship(map, source.id, same.id), { ok: false, reason: "invalid-target" });
});

test("keeps CRLF when creating and editing mind map annotations", () => {
  const markdown = "# Root\r\n\r\n## Source\r\n\r\n## Target\r\n";
  const map = parseMarkdownMindmap(markdown, "Fallback");
  const source = map.nodes.find((node) => node.text === "Source");
  const target = map.nodes.find((node) => node.text === "Target");
  assert.ok(source && target);
  const withSummary = applyMutation(markdown, setMindmapSummary(map, "root", "A summary"));
  const summaryMap = parseMarkdownMindmap(withSummary, "Fallback");
  const withUpdatedSummary = applyMutation(withSummary, setMindmapSummary(summaryMap, "root", "Another summary"));
  const nextMap = parseMarkdownMindmap(withUpdatedSummary, "Fallback");
  const nextSource = nextMap.nodes.find((node) => node.text === "Source");
  const nextTarget = nextMap.nodes.find((node) => node.text === "Target");
  assert.ok(nextSource && nextTarget);
  const related = applyMutation(withUpdatedSummary, addMindmapRelationship(nextMap, nextSource.id, nextTarget.id));
  assert.equal((related.match(/(?<!\r)\n/g) ?? []).length, 0);
  assert.equal(mindmapSummary(parseMarkdownMindmap(related, "Fallback").root), "Another summary");
});

test("updates a code node in place without changing its heading or adjacent table", () => {
  const markdown = [
    "# Root",
    "",
    "## Rules",
    "Explanation with `inline code`.",
    "",
    "| Key | Value |",
    "| --- | --- |",
    "| mode | safe |",
    "",
    "```ts",
    "const mode = \"safe\";",
    "```",
  ].join("\n");
  const map = parseMarkdownMindmap(markdown, "Fallback");
  const rules = map.nodes.find((node) => node.text === "Rules");
  const code = rules?.children.find((node) => node.kind === "code");
  assert.ok(rules && code);

  const updated = applyMutation(markdown, updateMindmapNodeContent(map, code.id, "```ts\nconst mode = \"direct\";\n```"));
  assert.match(updated, /## Rules/);
  assert.match(updated, /\| mode \| safe \|/);
  assert.match(updated, /const mode = "direct";/);
  assert.doesNotMatch(updated, /const mode = "safe";/);
});

test("title previews only its first direct code, ignoring internal metadata", () => {
  const markdown = '# Root\r\n\r\n<!-- serein-xmind {"id":"root-code"} -->\r\n\r\n````md\r\n  # literal title\r\n```js\r\nx < y\r\n```\r\n````\r\n\r\n## Paragraph first\r\ntext\r\n\r\n```js\r\nlater\r\n```\r\n\r\n## Quote first\r\n> ```js\r\n> # quoted literal\r\n> ```\r\n\r\n## List first\r\n- item\r\n  ```js\r\n  # list literal\r\n  ```\r\n\r\n## Direct\r\n~~~BASH\r\n\techo "hello"\r\n~~~~\r\n\r\n```text\r\nsecond\r\n```';
  const map = parseMarkdownMindmap(markdown);
  const { root, contentByTopic } = projectMindmapTopics(map);
  assert.equal(root.codePreview.language, "md");
  assert.equal(root.codePreview.text, '  # literal title\r\n```js\r\nx < y\r\n```');
  assert.equal(root.codePreview.closed, true);
  assert.equal(markdown.slice(root.codePreview.from, root.codePreview.to), root.codePreview.text);
  assert.equal(root.children.length, 4);
  for (const node of root.children.slice(0, 3)) assert.equal(node.codePreview, undefined);
  const direct = root.children[3];
  assert.equal(direct.codePreview.language, "BASH");
  assert.equal(direct.codePreview.text, '\techo "hello"');
  assert.equal(markdown.slice(direct.codePreview.from, direct.codePreview.to), direct.codePreview.text);
  assert.equal(contentByTopic.get(direct.id).length, 2);
  assert.equal(map.markdown, markdown);
});

test("empty and unclosed direct fences stay literal and do not write a repair", () => {
  for (const fence of ["```", "~~~~"]) {
    const empty = projectMindmapTopics(parseMarkdownMindmap(`# Root\n${fence}\n${fence}`)).root.codePreview;
    assert.equal(empty.text, ""); assert.equal(empty.closed, true);
    const markdown = `# Root\n${fence}text\n# literal\n  trailing  \n`;
    const map = parseMarkdownMindmap(markdown);
    const root = projectMindmapTopics(map).root;
    assert.equal(root.codePreview.closed, false);
    assert.equal(root.codePreview.text, '# literal\n  trailing  \n');
    assert.equal(root.children.length, 0);
    assert.equal(map.markdown, markdown);
  }
  const invalid = projectMindmapTopics(parseMarkdownMindmap('# Root\n```bad`info\ntext')).root;
  assert.equal(invalid.codePreview, undefined);
});

test("code fold is independent of branch fold and exports all literal lines", async () => {
  const code = Array.from({ length: 40 }, (_, i) => `  line ${i}: <tag> & ${"long ".repeat(30)}`).join("\n");
  const map = parseMarkdownMindmap(`# Root\n\n## Code\n\n\`\`\`text\n${code}\n\`\`\`\n\n### Child\n\n## Other\n\n\`\`\`js\nconst x = 1;\n\`\`\``);
  const root = projectMindmapTopics(map).root;
  const topic = root.children[0], codeId = topic.codePreview.id;
  const open = layoutMarkdownMindmap(root, "right", new Set(), false);
  assert.equal(open.nodeById.get(topic.id).topic.code.height, 240);
  const folded = layoutMarkdownMindmap(root, "right", new Set(), false, { collapsed: new Set([codeId]) });
  assert.equal(folded.nodes.length, open.nodes.length);
  assert.ok(folded.nodeById.get(topic.id).height < open.nodeById.get(topic.id).height);
  assert.equal(folded.nodeById.get(topic.id).height, folded.nodeById.get(topic.id).topic.titleHeight);
  assert.equal(folded.nodeById.get(topic.id).topic.code.height, 0);
  const branchFold = layoutMarkdownMindmap(root, "right", new Set([topic.id]), false);
  assert.equal(branchFold.nodeById.get(topic.id).topic.code.collapsed, false);
  for (const mode of ["right", "balanced", "timeline"]) {
    const full = layoutMarkdownMindmap(root, mode, new Set(), false, { full: true });
    for (const a of full.nodes) for (const b of full.nodes) {
      if (a === b) continue;
      assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
    }
    const svg = exportedMindmapSvg(full, map, "sage");
    assert.match(svg, /line 39: &lt;tag&gt; &amp;/);
    assert.match(svg, /xml:space="preserve"/);
  }
  const visible = exportedMindmapSvg(layoutMarkdownMindmap(root, "right", new Set(), false, { full: true, collapsed: new Set([codeId]) }), map, "sage");
  assert.doesNotMatch(visible, /line 39/);
  const zip = await JSZip.loadAsync(await buildXmindArchive(map, "code", {}, root));
  const sheets = JSON.parse(await zip.file("content.json").async("string"));
  assert.equal(sheets[0].rootTopic.children.attached[0].children.attached.length, 1);
  assert.match(sheets[0].rootTopic.children.attached[0].notes.plain.content, /line 39/);
});

test("code fold identities map through edits before and inside a block and undo", () => {
  const original = '# Root\n\n## Code\n\n```js\nlet x = 1;\n```';
  const before = parseMarkdownMindmap(original);
  const oldId = projectMindmapTopics(before).root.children[0].codePreview.id;
  const shifted = parseMarkdownMindmap(original.replace('# Root', '# A longer root'));
  const shiftedId = mapMindmapNodeIds(before, shifted).get(oldId);
  assert.equal(shiftedId, projectMindmapTopics(shifted).root.children[0].codePreview.id);
  const edited = parseMarkdownMindmap(shifted.markdown.replace('let x = 1', 'let x = 2'));
  const editedId = mapMindmapNodeIds(shifted, edited).get(shiftedId);
  assert.equal(editedId, projectMindmapTopics(edited).root.children[0].codePreview.id);
  assert.equal(mapMindmapNodeIds(edited, before).get(editedId), oldId);
});

test("batch code IDs include folded descendants but exclude later and nested body code", () => {
  const markdown = '# Root\n```text\nroot-code\n```\n\n## Parent\n```js\nparent-code\n```\n\n### Hidden child\n~~~bash\nhidden-code\n~~~\n\n## Paragraph first\ntext\n\n```js\nlater-code\n```\n\n## Quote first\n> ```js\n> quoted-code\n> ```';
  const map = parseMarkdownMindmap(markdown);
  const projection = projectMindmapTopics(map);
  assert.equal(projection.codeIds.size, 3);
  const parent = projection.root.children[0];
  const branchFold = new Set([parent.id]);
  const allCodes = new Set(projection.codeIds);
  const visible = layoutMarkdownMindmap(projection.root, 'right', branchFold, false, { collapsed: allCodes, full: true });
  assert.equal(visible.nodeById.has(parent.children[0].id), false);
  const branchExpanded = layoutMarkdownMindmap(projection.root, 'right', new Set(), false, { collapsed: allCodes, full: true });
  assert.equal(branchExpanded.nodeById.get(parent.children[0].id).topic.code.collapsed, true);
  const svg = exportedMindmapSvg(branchExpanded, map, 'sage');
  assert.doesNotMatch(svg, /root-code|parent-code|hidden-code/);
  const full = layoutMarkdownMindmap(projection.root, 'balanced', new Set(), false, { full: true });
  assert.match(exportedMindmapSvg(full, map, 'sage'), /hidden-code/);
  assert.equal(map.markdown, markdown);
  assert.equal(projectMindmapTopics(parseMarkdownMindmap('# No code\ntext')).codeIds.size, 0);
});

test("collapsed code keeps inline metadata in the title row without a body rectangle", () => {
  const markdown = '# Root title\n```custom_language_that_exceeds_the_inline_label_width\nroot-literal\n```\n\n## ' + '长标题 '.repeat(18) + '\n```js\nchild-literal\n```';
  const map = parseMarkdownMindmap(markdown), projection = projectMindmapTopics(map);
  const folded = layoutMarkdownMindmap(projection.root, 'right', new Set(), false, { collapsed: projection.codeIds, full: true });
  const svg = exportedMindmapSvg(folded, map, 'sage');
  assert.doesNotMatch(svg, /clipPath|root-literal|child-literal/);
  assert.match(svg, /custom_langu.*…/);
  assert.equal((svg.match(/data-code-details="true"/g) ?? []).length, 2);
  for (const item of folded.nodes) {
    assert.equal(item.height, item.topic.titleHeight);
    assert.equal(item.topic.code.height, 0);
    assert.match(svg, new RegExp(`y="${item.y + item.topic.titleHeight / 2 + 3}" text-anchor="end" font-size="10"`));
    assert.ok(item.topic.controlsWidth >= 164);
  }
  assert.ok(folded.nodes[1].topic.lines.length > 1);
  assert.equal(map.markdown, markdown);
});


test("horizontal axis keeps sibling semantics while alternating complete outlines", () => {
  const markdown = "# Root\n\n## Phase A\n\n### Team A\n\n- alpha\n  - leaf\n\n### Team B\n\n## Phase B\n\n### Build\n\n## Phase C\n\n### Ship";
  const map = parseMarkdownMindmap(markdown), root = projectMindmapTopics(map).root;
  const layout = layoutMarkdownMindmap(root, "timeline", new Set(), false);
  const heads = root.children.map(node => layout.nodeById.get(node.id));
  const centre = item => item.y + item.topic.titleHeight / 2;
  assert.equal(centre(layout.nodes[0]), 0);
  for (let i = 0; i < heads.length; i++) {
    assert.equal(centre(heads[i]), 0);
    assert.equal(heads[i].node.parentId, root.id);
    const branch = layout.nodeById.get(heads[i].node.children[0].id);
    assert.ok(i % 2 === 0 ? branch.y + branch.height < heads[i].y : branch.y > heads[i].y + heads[i].height);
    const edge = layout.edges.find(edge => edge.to === heads[i]);
    assert.equal(edge.from.node.id, root.id);
    assert.equal(edge.axisFrom, i ? heads[i - 1] : layout.nodes[0]);
    assert.match(mindmapEdgePath(edge), /^M [-.\d]+ 0 H [-.\d]+$/);
  }
  for (const edge of layout.edges) assert.doesNotMatch(mindmapEdgePath(edge), /NaN|Infinity/);
  assert.equal(map.markdown, markdown);
  assert.equal(layout.edges.length, layout.nodes.length - 1);
  const folded = layoutMarkdownMindmap(root, "timeline", new Set([heads[0].node.id]), false);
  assert.ok(folded.bounds.width < layout.bounds.width);
  assert.equal(folded.nodeById.has(heads[0].node.children[0].id), false);
  assert.match(exportedMindmapSvg(layout, map, "ocean"), /Phase B/);
  assert.equal(layoutMarkdownMindmap(root, "timeline", new Set([root.id]), false).nodes.length, 1);
});

test("level expansion counts structural edges, keeps source and manually reveals one more level", () => {
  const markdown = "# Root\r\n\r\n#### Level one\r\n\r\n###### Level two\r\n\r\n- Level three\r\n  - Level four\r\n    - Level five\r\n      - Leaf\r\n\r\n#### Other";
  const map = parseMarkdownMindmap(markdown), root = projectMindmapTopics(map).root;
  const depth = new Map();
  const visit = (node, d) => { depth.set(node.id, d); node.children.forEach(child => visit(child, d + 1)); };
  visit(root, 0);
  for (const mode of ["right", "balanced", "timeline"]) for (const level of [1, 2, 3]) {
    const collapsed = collapseMindmapToLevel(root, level);
    const layout = layoutMarkdownMindmap(root, mode, collapsed, false);
    assert.deepEqual(new Set(layout.nodes.map(item => item.node.id)), new Set([...depth].filter(([, d]) => d <= level).map(([id]) => id)));
    const deep = root.children[0].children[0].children[0].children[0];
    const visible = visibleMindmapSelection(map, collapsed, deep.id);
    assert.equal(depth.get(visible), level);
    collapsed.delete(visible);
    const next = layoutMarkdownMindmap(root, mode, collapsed, false);
    assert.ok(next.nodes.some(item => depth.get(item.node.id) === level + 1));
    assert.ok(next.nodes.every(item => depth.get(item.node.id) <= level + 1));
  }
  assert.equal(collapseMindmapToLevel(root, "all").size, 0);
  assert.equal(visibleMindmapSelection(map, new Set(), "missing"), root.id);
  assert.equal(map.markdown, markdown);
  const empty = projectMindmapTopics(parseMarkdownMindmap("")).root;
  assert.equal(collapseMindmapToLevel(empty, 3).size, 0);
  assert.equal(layoutMarkdownMindmap(empty, "timeline", new Set(), false).nodes.length, 1);
});

test("saved level preferences reject stale custom or invalid data and default to level two", () => {
  for (const [stored, expected] of [["1", 1], ["2", 2], ["3", 3], ["all", "all"], [null, 2], ["", 2], ["custom", 2], ["4", 2], ["02", 2]]) {
    const level = parseMindmapExpansionLevel(stored);
    assert.equal(level, expected);
    const map = parseMarkdownMindmap("# Root\n\n## One\n\n### Two\n\n#### Three");
    const root = projectMindmapTopics(map).root;
    const layout = layoutMarkdownMindmap(root, "right", collapseMindmapToLevel(root, level), false);
    assert.equal(layout.nodes.length, expected === "all" ? 4 : expected + 1);
  }
});
