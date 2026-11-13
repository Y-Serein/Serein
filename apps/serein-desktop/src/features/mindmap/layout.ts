import { flextree } from "d3-flextree";
import { topicSize, type TopicSize } from "./typography.js";
import type { MarkdownMindmapNode } from "./model";
import type { CodeLayoutOptions } from "./codePreview.js";

export type MindmapLayoutMode = "right" | "balanced" | "timeline";

export type MindmapLayoutNode = {
  node: MarkdownMindmapNode;
  x: number;
  y: number;
  width: number;
  height: number;
  side: "root" | "left" | "right";
  axis?: boolean;
  topic?: TopicSize;
};

export type MindmapLayoutEdge = {
  id: string;
  from: MindmapLayoutNode;
  to: MindmapLayoutNode;
  routing?: "axis" | "up" | "down" | "outline";
  axisFrom?: MindmapLayoutNode;
};

export type MindmapLayout = {
  nodes: MindmapLayoutNode[];
  nodeById: Map<string, MindmapLayoutNode>;
  edges: MindmapLayoutEdge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };
};

const LEVEL_GAP_X = 58;
const CONTENT_NODE_WIDTH = 360;

function visualCharacterCount(value: string) {
  return [...value].reduce((count, character) => count + (/[^\u0000-\u00ff]/.test(character) ? 1.7 : 1), 0);
}

function wrappedLineCount(value: string, columns: number) {
  return value.split(/\r?\n/).reduce((total, line) => (
    total + Math.max(1, Math.ceil(visualCharacterCount(line) / columns))
  ), 0);
}

function nodeSize(node: MarkdownMindmapNode, includeBodyContent: boolean, codeOptions: CodeLayoutOptions) {
  if (["root", "heading", "list"].includes(node.kind)) return topicSize(node, undefined, codeOptions);
  const characters = visualCharacterCount(node.text);
  const source = node.sourceMarkdown ?? node.text;
  if (node.kind === "code") {
    const lines = Math.max(1, source.split(/\r?\n/).length - 2);
    return {
      width: includeBodyContent ? CONTENT_NODE_WIDTH : 320,
      height: Math.max(72, Math.min(includeBodyContent ? 230 : 180, 48 + lines * 17)),
    };
  }
  if (node.kind === "table") {
    const rows = source.split(/\r?\n/).filter((line) => line.trim()).length;
    return {
      width: includeBodyContent ? CONTENT_NODE_WIDTH : 330,
      height: Math.max(78, Math.min(includeBodyContent ? 238 : 190, 28 + rows * 29)),
    };
  }
  if (node.kind === "image") {
    return { width: includeBodyContent ? 276 : 238, height: includeBodyContent ? 190 : 154 };
  }

  const columns = node.kind === "quote" ? 34 : 38;
  const lines = wrappedLineCount(node.text, columns);
  return {
    width: Math.max(146, Math.min(node.kind === "quote" ? 310 : 286, 72 + Math.min(characters, columns) * 6.5)),
    height: Math.max(38, Math.min(154, 20 + lines * 19)),
  };
}

function visibleChildren(node: MarkdownMindmapNode, collapsed: ReadonlySet<string>) {
  return collapsed.has(node.id) ? [] : node.children;
}

function subtreeWeight(node: MarkdownMindmapNode, collapsed: ReadonlySet<string>): number {
  const children = visibleChildren(node, collapsed);
  if (!children.length) return 1;
  return children.reduce((total, child) => total + subtreeWeight(child, collapsed), 0);
}

function assignBalancedSides(root: MarkdownMindmapNode, collapsed: ReadonlySet<string>) {
  const sides = new Map<string, "left" | "right">();
  let leftWeight = 0;
  let rightWeight = 0;
  for (const child of visibleChildren(root, collapsed)) {
    const weight = subtreeWeight(child, collapsed);
    const side = rightWeight <= leftWeight ? "right" : "left";
    sides.set(child.id, side);
    if (side === "right") rightWeight += weight;
    else leftWeight += weight;
  }
  return sides;
}

// The variable-size tree algorithm is the same mature library used by markmap.
// Only direction and Markdown-node adaptation live here.
export function layoutMarkdownMindmap(
  root: MarkdownMindmapNode,
  mode: MindmapLayoutMode,
  collapsed: ReadonlySet<string>,
  includeBodyContent = true,
  codeOptions: CodeLayoutOptions = {},
): MindmapLayout {
  if (mode === "timeline") return layoutTimeline(root, collapsed, includeBodyContent, codeOptions);
  const children = visibleChildren(root, collapsed);
  const sides = mode === "balanced" ? assignBalancedSides(root, collapsed) : new Map(children.map(node => [node.id, "right" as const]));
  const rootSize = nodeSize(root, includeBodyContent, codeOptions);
  const positioned: MindmapLayoutNode[] = [{
    node: root, x: -rootSize.width / 2, y: -rootSize.height / 2,
    ...rootSize, topic: topicSize(root, undefined, codeOptions), side: "root",
  }];
  for (const side of ["right", "left"] as const) {
    const branchRoot = { ...root, children: children.filter(child => sides.get(child.id) === side) };
    if (!branchRoot.children.length) continue;
    const engine = flextree<MarkdownMindmapNode>({
      children: node => visibleChildren(node, collapsed),
      nodeSize: item => {
        const size = nodeSize(item.data, includeBodyContent, codeOptions);
        return [size.height, size.width + LEVEL_GAP_X];
      },
      spacing: (a, b) => a.parent === b.parent ? 16 : 28,
    });
    const tree = engine.hierarchy(branchRoot);
    engine(tree);
    for (const item of tree.descendants().slice(1)) {
      const size = nodeSize(item.data, includeBodyContent, codeOptions);
      positioned.push({
        node: item.data,
        x: side === "right" ? item.y - rootSize.width / 2 : -item.y + rootSize.width / 2 - size.width,
        y: item.x - size.height / 2,
        ...size,
        topic: ["root", "heading", "list"].includes(item.data.kind) ? topicSize(item.data, undefined, codeOptions) : undefined,
        side,
      });
    }
  }
  const nodeById = new Map(positioned.map(node => [node.node.id, node]));
  const edges = positioned.flatMap(node => {
    const parent = node.node.parentId ? nodeById.get(node.node.parentId) : null;
    return parent ? [{ id: `${parent.node.id}->${node.node.id}`, from: parent, to: node }] : [];
  });
  const minX = Math.min(...positioned.map(node => node.x));
  const minY = Math.min(...positioned.map(node => node.y));
  const maxX = Math.max(...positioned.map(node => node.x + node.width));
  const maxY = Math.max(...positioned.map(node => node.y + node.height));
  return { nodes: positioned, nodeById, edges, bounds: { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY } };
}


// The first-level topics share an axis. Each stage owns its complete outline
// width, including expanded code; folding never changes the document hierarchy.
function layoutTimeline(root: MarkdownMindmapNode, collapsed: ReadonlySet<string>, includeBodyContent: boolean, codeOptions: CodeLayoutOptions): MindmapLayout {
  const place = (node: MarkdownMindmapNode, x: number, y: number, side: "root" | "right"): MindmapLayoutNode => {
    const size = nodeSize(node, includeBodyContent, codeOptions);
    return { node, x, y, ...size, topic: ["root", "heading", "list"].includes(node.kind) ? topicSize(node, undefined, codeOptions) : undefined, side };
  };
  const rootNode = place(root, 0, 0, "root");
  rootNode.x = -rootNode.width / 2;
  rootNode.y = -(rootNode.topic?.titleHeight ?? rootNode.height) / 2;
  const nodes = [rootNode], edges: MindmapLayoutEdge[] = [];
  let columnX = rootNode.x + rootNode.width + LEVEL_GAP_X;
  let previous = rootNode;
  visibleChildren(root, collapsed).forEach((stage, index) => {
    const head = place(stage, columnX, 0, "right");
    head.y = -(head.topic?.titleHeight ?? head.height) / 2;
    head.axis = true;
    nodes.push(head);
    edges.push({ id: `${root.id}->${stage.id}`, from: rootNode, to: head, routing: "axis", axisFrom: previous });
    const branch: MindmapLayoutNode[] = [];
    let height = 0, width = head.width;
    const visit = (node: MarkdownMindmapNode, depth: number, parent: MindmapLayoutNode) => {
      const item = place(node, columnX + 28 * depth, height, "right");
      branch.push(item);
      height += item.height + 16;
      width = Math.max(width, item.x - columnX + item.width);
      edges.push({ id: `${parent.node.id}->${node.id}`, from: parent, to: item,
        routing: parent === head ? index % 2 === 0 ? "up" : "down" : "outline" });
      visibleChildren(node, collapsed).forEach(child => visit(child, depth + 1, item));
    };
    visibleChildren(stage, collapsed).forEach(child => visit(child, 1, head));
    const offset = index % 2 === 0 ? head.y - 32 - Math.max(0, height - 16) : head.y + head.height + 32;
    for (const item of branch) item.y += offset;
    nodes.push(...branch);
    columnX += width + LEVEL_GAP_X;
    previous = head;
  });
  const nodeById = new Map(nodes.map(item => [item.node.id, item]));
  const minX = Math.min(...nodes.map(item => item.x)), minY = Math.min(...nodes.map(item => item.y));
  const maxX = Math.max(...nodes.map(item => item.x + item.width)), maxY = Math.max(...nodes.map(item => item.y + item.height));
  return { nodes, nodeById, edges, bounds: { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY } };
}

export function mindmapEdgePath(edge: MindmapLayoutEdge) {
  if (edge.routing) {
    const from = edge.axisFrom ?? edge.from, to = edge.to;
    const toY = to.y + (to.topic?.titleHeight ?? to.height) / 2;
    if (edge.routing === "axis") return `M ${from.x + from.width} ${from.y + (from.topic?.titleHeight ?? from.height) / 2} H ${to.x}`;
    const x = from.x + 12;
    const y = edge.routing === "up" ? from.y : from.y + from.height;
    return `M ${x} ${y} V ${toY} H ${to.x}`;
  }
  const leftward = edge.to.side === "left";
  const fromX = leftward ? edge.from.x : edge.from.x + edge.from.width;
  const toX = leftward ? edge.to.x + edge.to.width : edge.to.x;
  const fromY = edge.from.y + (edge.from.topic?.titleHeight ?? edge.from.height) / 2;
  const toY = edge.to.y + (edge.to.topic?.titleHeight ?? edge.to.height) / 2;
  const bend = Math.max(48, Math.abs(toX - fromX) * 0.48);
  const controlFrom = leftward ? fromX - bend : fromX + bend;
  const controlTo = leftward ? toX + bend : toX - bend;
  return `M ${fromX} ${fromY} C ${controlFrom} ${fromY}, ${controlTo} ${toY}, ${toX} ${toY}`;
}
