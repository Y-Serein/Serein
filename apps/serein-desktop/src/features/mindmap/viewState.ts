import { ChangeSet } from "@codemirror/state";
import type { MarkdownMindmap, MindmapTextChange } from "./model.js";

// Source positions are mapped through the existing text transaction, never persisted as IDs.
export function mapMindmapNodeIds(before: MarkdownMindmap, after: MarkdownMindmap, changes?: MindmapTextChange[]) {
  const inferredChanges = !changes;
  if (!changes) {
    let start = 0;
    while (start < before.markdown.length && start < after.markdown.length && before.markdown[start] === after.markdown[start]) start++;
    let oldEnd = before.markdown.length;
    let newEnd = after.markdown.length;
    while (oldEnd > start && newEnd > start && before.markdown[oldEnd - 1] === after.markdown[newEnd - 1]) { oldEnd--; newEnd--; }
    changes = [{ from: start, to: oldEnd, insert: after.markdown.slice(start, newEnd) }];
  }
  const transaction = ChangeSet.of(changes, before.markdown.length);
  const result = new Map<string, string>([["root", "root"]]);
  const used = new Set<string>(["root"]);
  const byText = new Map<string, Set<(typeof after.nodes)[number]>>();
  const byPosition = new Map<string, (typeof after.nodes)[number]>();
  const textKey = (node: (typeof after.nodes)[number]) => `${node.kind}\u0000${node.text}`;
  for (const node of after.nodes) {
    const group = byText.get(textKey(node)) ?? new Set();
    group.add(node); byText.set(textKey(node), group);
    byPosition.set(`${node.kind}:${node.lineFrom}`, node);
  }
  for (const old of before.nodes) {
    if (old.id === "root") continue;
    const from = transaction.mapPos(old.lineFrom, 1);
    const positioned = byPosition.get(`${old.kind}:${from}`);
    const candidate = positioned && !used.has(positioned.id) ? positioned : undefined;
    const sameText = byText.get(textKey(old));
    const match = (candidate?.text === old.text ? candidate : undefined)
      ?? (sameText?.size === 1 ? sameText.values().next().value : undefined)
      ?? (candidate && !changes!.some(change => change.from <= old.lineFrom && change.to > old.lineFrom) ? candidate : undefined);
    if (match) { result.set(old.id, match.id); used.add(match.id); byText.get(textKey(match))?.delete(match); }
  }
  // A snapshot can contain multiple edits. Its inferred single change span may
  // cover an unchanged fence start; recover only an unambiguous direct code
  // belonging to an already matched topic. Explicit transactions remain exact.
  if (inferredChanges) for (const old of before.nodes) {
    if (old.kind !== "code" || result.has(old.id) || !old.parentId) continue;
    const parentId = result.get(old.parentId);
    const oldCodes = before.nodeById.get(old.parentId)?.children.filter(node => node.kind === "code");
    const newCodes = parentId ? after.nodeById.get(parentId)?.children.filter(node => node.kind === "code") : [];
    if (oldCodes?.length === 1 && newCodes?.length === 1 && !used.has(newCodes[0].id)) {
      result.set(old.id, newCodes[0].id); used.add(newCodes[0].id);
    }
  }
  return result;
}


export type MindmapExpansionLevel = 1 | 2 | 3 | "all" | "custom";

export function parseMindmapExpansionLevel(value: string | null): Exclude<MindmapExpansionLevel, "custom"> {
  return value === "all" ? "all" : value === "1" || value === "2" || value === "3" ? Number(value) as 1 | 2 | 3 : 2;
}

// Centre = level zero; deeper parents stay folded for one-level manual reveals.
export function collapseMindmapToLevel(root: import("./model.js").MarkdownMindmapNode, level: Exclude<MindmapExpansionLevel, "custom">) {
  const collapsed = new Set<string>();
  if (level === "all") return collapsed;
  const visit = (node: typeof root, depth: number) => {
    if (depth >= level && node.children.length) collapsed.add(node.id);
    node.children.forEach(child => visit(child, depth + 1));
  };
  visit(root, 0);
  return collapsed;
}

export function visibleMindmapSelection(map: MarkdownMindmap, collapsed: ReadonlySet<string>, selectedId: string) {
  let selected = map.nodeById.get(selectedId) ?? map.root;
  let parent = selected.parentId;
  while (parent) {
    if (collapsed.has(parent)) selected = map.nodeById.get(parent)!;
    parent = map.nodeById.get(parent)?.parentId ?? null;
  }
  return selected.id;
}

export type CanvasView = { x: number; y: number; zoom: number };
export function fitMindmapView(bounds: { minX: number; minY: number; maxX: number; maxY: number }, width: number, height: number, maxZoom = 1) {
  const zoom = Math.max(.02, Math.min(maxZoom, Math.max(1, width - 64) / Math.max(1, bounds.maxX - bounds.minX), Math.max(1, height - 64) / Math.max(1, bounds.maxY - bounds.minY)));
  return { zoom, x: width / 2 - (bounds.minX + bounds.maxX) / 2 * zoom, y: height / 2 - (bounds.minY + bounds.maxY) / 2 * zoom };
}
