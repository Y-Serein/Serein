import { openingMarkdownFence, closingMarkdownFence } from "../../shared/markdown.js";
import type { MarkdownMindmapNode } from "./model.js";

export type MindmapCodePreview = { id: string; language: string; text: string; closed: boolean; from: number; to: number };
export type CodeLayoutOptions = { collapsed?: ReadonlySet<string>; full?: boolean };
export const MINDMAP_CODE_FONT = 'Consolas, "Cascadia Code", "Microsoft YaHei", monospace';
export const CODE_LINE_HEIGHT = 18;
export const CODE_CONTROLS_WIDTH = 164;

// Container fences are body content, but are never a title's direct preview.
export function directMindmapFence(line: string) {
  if (!/^ {0,3}(?:`|~)/.test(line)) return null;
  return openingMarkdownFence(line);
}

export function mindmapCodePreview(node: MarkdownMindmapNode): MindmapCodePreview | undefined {
  if (node.kind !== "code" || !node.sourceMarkdown) return;
  const source = node.sourceMarkdown;
  const lines = source.split(/\r?\n/);
  const fence = directMindmapFence(lines[0]);
  if (!fence) return;
  const closeIndex = lines.findIndex((line, index) => index > 0 && /^ {0,3}(?:`|~)/.test(line) && closingMarkdownFence(line, fence));
  const newline = source.indexOf("\n");
  const contentFrom = newline < 0 ? source.length : newline + 1;
  const starts = [0, ...[...source.matchAll(/\n/g)].map(match => match.index! + 1)];
  const contentTo = closeIndex < 0 ? source.length : starts[closeIndex];
  // Keep literal whitespace and line endings for native selection/copy.
  const raw = source.slice(contentFrom, contentTo);
  const text = closeIndex >= 0 ? raw.replace(/\r?\n$/, "") : raw;
  return { id: node.id, language: fence.info.trim().split(/\s+/)[0] ?? "", text, closed: closeIndex >= 0,
    from: node.contentFrom + contentFrom, to: node.contentFrom + contentFrom + text.length };
}
