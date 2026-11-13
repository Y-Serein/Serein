import JSZip from "jszip";
import { deriveMindmapRelationships, mindmapSummaries, projectMindmapTopics } from "./projection.js";
import { xmindMetadata, stripXmindMetadata, removeXmindMetadata } from "./xmindMetadata.js";
import { normalizeImageSource } from "../../export/markdownExport.js";
import type { MarkdownMindmap, MarkdownMindmapNode } from "./model.js";

function topicRef(node: MarkdownMindmapNode) { return `serein:${node.id}`; }
function topicBody(node: MarkdownMindmapNode) {
  const source = removeXmindMetadata(node.bodyMarkdown);
  if (node.kind !== "list") return source.trim();
  const prefix = " ".repeat((node.listIndent ?? 0) + (node.taskChecked != null ? 6 : (node.listMarker?.length ?? 1) + 1));
  return source.split(/\r?\n/).map(line => line.startsWith(prefix) ? line.slice(prefix.length) : line).join("\n").trim();
}
type ArchiveTopic = Record<string, unknown> & {
  id: string;
  children?: { attached?: ArchiveTopic[]; detached?: ArchiveTopic[] };
  summaries?: { topicId: string; range: string }[];
};
type ArchiveSheet = Record<string, unknown> & { id: string; rootTopic: ArchiveTopic };
function summariesForNode(node: MarkdownMindmapNode) {
  const attached = node.children.filter(child => !xmindMetadata(child.bodyMarkdown)?.detached);
  return mindmapSummaries(node).flatMap(summary => {
    const from = summary.fromId ? attached.findIndex(child => xmindMetadata(child.bodyMarkdown)?.id === summary.fromId) : 0;
    const to = summary.toId ? attached.findIndex(child => xmindMetadata(child.bodyMarkdown)?.id === summary.toId) : attached.length - 1;
    return from >= 0 && to >= from ? [{ label: summary.label, from, to, start: attached[from], end: attached[to] }] : [];
  });
}

export async function buildXmindArchive(map: MarkdownMindmap, sheetTitle: string, imageMap: Record<string, string> = {}, projected = projectMindmapTopics(map).root): Promise<ArrayBuffer> {
  const { Marker, Relationship, RootTopic, Summary, Topic, Workbook } = await import("xmind-generator");
  let imageIndex = 0;
  const configure = async <T extends ReturnType<typeof Topic>>(builder: T, node: MarkdownMindmapNode): Promise<T> => {
    builder.ref(topicRef(node));
    const body = topicBody(node);
    if (body) builder.note(body);
    if (node.taskChecked != null) builder.markers([node.taskChecked ? Marker.Task.done : Marker.Task.start]);
    const labels = xmindMetadata(node.bodyMarkdown)?.properties?.labels;
    if (Array.isArray(labels)) builder.labels(labels.filter((label): label is string => typeof label === "string"));
    const imageMatch = /!\[[^\]\n]*\]\(([^)\n]+)\)/.exec(body);
    if (imageMatch) {
      const src = normalizeImageSource(imageMatch[1]), data = imageMap[src] ?? src;
      if (/^data:image\/(png|jpeg|gif|webp);base64,/i.test(data)) builder.image({ data: data as `data:${string}`, name: `image-${imageIndex++}.${data.includes("image/jpeg") ? "jpg" : data.match(/^data:image\/(\w+)/)?.[1] ?? "png"}` });
      else throw new Error("A topic image could not be embedded. Save the document and reload its images before exporting.");
    }
    const childBuilders = [];
    for (const child of node.children) childBuilders.push(await configure(Topic(child.text), child));
    if (childBuilders.length) builder.children(childBuilders);
    const summaries = summariesForNode(node).map(summary => Summary(summary.label, { from: topicRef(summary.start), to: topicRef(summary.end) }));
    if (summaries.length) builder.summaries(summaries);
    return builder;
  };
  // Combined imports retain their individual sheet identities on re-export.
  const importedSheets = projected.children.filter(node => xmindMetadata(node.bodyMarkdown)?.sheet);
  const addedBranches = projected.children.filter(node => !xmindMetadata(node.bodyMarkdown)?.sheet);
  const roots = !xmindMetadata(projected.bodyMarkdown)?.sheet && importedSheets.length
    ? [...importedSheets, ...(addedBranches.length || stripXmindMetadata(projected.bodyMarkdown) ? [{ ...projected, children: addedBranches }] : [])]
    : [projected];
  const sheets = [];
  for (const node of roots) {
    const title = xmindMetadata(node.bodyMarkdown)?.sheet?.title;
    const root = await configure(RootTopic(node.text).sheetTitle(typeof title === "string" ? title : sheetTitle), node);
    const members = new Set<string>();
    const visit = (item: MarkdownMindmapNode) => { members.add(item.id); item.children.forEach(visit); }; visit(node);
    const relationships = deriveMindmapRelationships(map).filter(relation => members.has(relation.fromId) && members.has(relation.toId));
    if (relationships.length) root.relationships(relationships.map(relation => Relationship(relation.label, {
      from: topicRef(map.nodeById.get(relation.fromId)!), to: topicRef(map.nodeById.get(relation.toId)!),
    })));
    sheets.push(root);
  }
  const zip = await JSZip.loadAsync(await Workbook(sheets).archive());
  const content: ArchiveSheet[] = JSON.parse(await zip.file("content.json")!.async("string"));
  const idMap = new Map<string, string>();
  const usedIds = new Set<string>();
  const patch = (topic: ArchiveTopic, node: MarkdownMindmapNode) => {
    const metadata = xmindMetadata(node.bodyMarkdown);
    if (metadata?.id) { idMap.set(topic.id, metadata.id); topic.id = metadata.id; }
    if (usedIds.has(topic.id)) throw new Error("XMind topic identities are duplicated. Check the imported source annotations.");
    usedIds.add(topic.id);
    const { id, href, markers, ...properties } = metadata?.properties ?? {};
    Object.assign(topic, properties);
    if (typeof href === "string" && /^(https?:|mailto:|xmind:#)/i.test(href)) topic.href = href;
    if (Array.isArray(markers)) {
      if (node.taskChecked == null) topic.markers = markers;
      else {
        const originalTask = markers.find(marker => marker?.markerId?.startsWith("task-"));
        topic.markers = [...markers.filter(marker => !marker?.markerId?.startsWith("task-")),
          node.taskChecked ? { markerId: "task-done" } : originalTask && originalTask.markerId !== "task-done" ? originalTask : { markerId: "task-start" }];
      }
    }
    // Preserve original Markdown body on Serein roundtrip; other XMind readers use plain notes.
    topic.sereinMarkdown = topicBody(node);
    const attached = topic.children?.attached ?? [];
    node.children.forEach((child, index) => { if (attached[index]) patch(attached[index], child); });
    const ranges = summariesForNode(node);
    if (topic.summaries) topic.summaries.forEach((summary, index) => {
      summary.range = `(${ranges[index].from},${ranges[index].to})`;
    });
    const detached = attached.filter((_, index) => xmindMetadata(node.children[index].bodyMarkdown)?.detached);
    if (detached.length && topic.children) { topic.children.attached = attached.filter((_, index) => !xmindMetadata(node.children[index].bodyMarkdown)?.detached); topic.children.detached = detached; }
  };
  content.forEach((sheet, index) => {
    const metadata = xmindMetadata(roots[index].bodyMarkdown);
    if (metadata?.sheet) Object.assign(sheet, metadata.sheet);
    patch(sheet.rootTopic, roots[index]);
  });
  const remap = (value: unknown): void => {
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      const item = record[key];
      if (["end1Id", "end2Id", "topicId"].includes(key) && typeof item === "string") record[key] = idMap.get(item) ?? item;
      else remap(item);
    }
  }; remap(content);
  zip.file("content.json", JSON.stringify(content));
  const metadataEntry = zip.file("metadata.json");
  if (metadataEntry) {
    const metadata = JSON.parse(await metadataEntry.async("string"));
    metadata.activeSheetId = content[0].id;
    zip.file("metadata.json", JSON.stringify(metadata));
  }
  return zip.generateAsync({ type: "arraybuffer" });
}
