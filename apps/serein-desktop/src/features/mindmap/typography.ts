import type { MarkdownMindmapNode } from "./model.js";
import { stripXmindMetadata } from "./xmindMetadata.js";
import { CODE_CONTROLS_WIDTH, CODE_LINE_HEIGHT, MINDMAP_CODE_FONT, type CodeLayoutOptions } from "./codePreview.js";

export const MINDMAP_FONT = '"Segoe UI", "Microsoft YaHei", sans-serif';
export type TextMeasure = (text: string, font: string) => number;
export type TopicSize = { width: number; height: number; titleHeight: number; lines: string[]; fontSize: number; lineHeight: number; padding: number; controlsWidth: number; code?: { collapsed: boolean; height: number; lines: string[] } };

export function expandCodeTabs(line: string) {
  let column = 0;
  return [...line].map(char => {
    const width = char === "\t" ? 4 - column % 4 : 1;
    column += width;
    return char === "\t" ? " ".repeat(width) : char;
  }).join("");
}

let context: CanvasRenderingContext2D | null | undefined;
export const measureTopicText: TextMeasure = (text, font) => {
  if (typeof document !== "undefined") {
    context ??= document.createElement("canvas").getContext("2d");
    if (context) {
      context.font = font;
      return context.measureText(text).width;
    }
  }
  const size = Number(font.match(/(\d+)px/)?.[1] ?? 14);
  return [...text].reduce((width, char) => width + size * (/[^\u0000-\u00ff]/.test(char) ? 1 : .56), 0);
};

export function wrapTopicText(text: string, width: number, font: string, measure: TextMeasure = measureTopicText) {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = "";
    for (const char of paragraph) {
      if (line && measure(line + char, font) > width) {
        lines.push(line.trimEnd());
        line = char.trimStart();
      } else line += char;
    }
    lines.push(line || " ");
  }
  return lines;
}

export function topicSize(node: MarkdownMindmapNode, measure: TextMeasure = measureTopicText, options: CodeLayoutOptions = {}): TopicSize {
  const root = node.kind === "root";
  const primary = node.kind === "heading" && (node.headingLevel ?? 2) <= 2;
  const fontSize = root ? 20 : primary ? 16 : 14;
  const lineHeight = root ? 28 : primary ? 23 : 21;
  const padding = root ? 16 : 10;
  const controlsWidth = (node.children.length ? 30 : 0) + (stripXmindMetadata(node.bodyMarkdown) ? 18 : 0)
    + (node.taskChecked != null ? 24 : 0) + (node.codePreview ? CODE_CONTROLS_WIDTH : 0);
  const maxWidth = (root ? 320 : 280) + (node.codePreview ? CODE_CONTROLS_WIDTH : 0);
  const font = `600 ${fontSize}px ${MINDMAP_FONT}`;
  const lines = wrapTopicText(node.text, maxWidth - padding * 2 - controlsWidth, font, measure);
  const textWidth = Math.max(...lines.map((line) => measure(line, font)));
  const titleHeight = lines.length * lineHeight + padding * 2;
  let width = Math.max(root ? 160 : 90, Math.min(maxWidth, Math.ceil(textWidth + padding * 2 + controlsWidth)));
  let code: TopicSize["code"];
  if (node.codePreview) {
    const codeLines = node.codePreview.text.split(/\r?\n/).map(expandCodeTabs);
    const collapsed = options.collapsed?.has(node.codePreview.id) ?? false;
    const codeWidth = Math.max(...codeLines.map(line => measure(line, `12px ${MINDMAP_CODE_FONT}`)), 0) + padding * 2 + 24;
    width = Math.max(width, collapsed ? 250 : options.full ? Math.max(300, Math.ceil(codeWidth)) : Math.min(460, Math.max(300, Math.ceil(codeWidth))));
    code = { collapsed, lines: codeLines, height: collapsed ? 0 : (options.full ? codeLines.length * CODE_LINE_HEIGHT + 20 : Math.min(240, codeLines.length * CODE_LINE_HEIGHT + 20)) };
  }
  return {
    width,
    height: titleHeight + (code && !code.collapsed ? code.height + 8 : 0), titleHeight, code,
    lines, fontSize, lineHeight, padding, controlsWidth,
  };
}
