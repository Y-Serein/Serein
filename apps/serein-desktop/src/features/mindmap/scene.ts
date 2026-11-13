import { mindmapEdgePath, type MindmapLayout } from "./layout.js";
import { deriveMindmapRelationships, mindmapSummaries } from "./projection.js";
import type { MarkdownMindmap } from "./model.js";
import { xmindMetadata } from "./xmindMetadata.js";
import { MINDMAP_FONT, measureTopicText, wrapTopicText } from "./typography.js";
import { CODE_CONTROLS_WIDTH, CODE_LINE_HEIGHT, MINDMAP_CODE_FONT } from "./codePreview.js";

export type MindmapTheme = "sage" | "ocean" | "clay";
export const THEME_COLORS = {
  sage: { root: "#24594c", line: "#7d9d91", paper: "#fafcfb", ink: "#213d34" },
  ocean: { root: "#315d85", line: "#819eb9", paper: "#fafcfb", ink: "#243b50" },
  clay: { root: "#83594c", line: "#b69c8e", paper: "#fafcfb", ink: "#493c35" },
};
export function escapeXml(value: string) { return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;"); }

export function relationshipGeometry(from: MindmapLayout["nodes"][number], to: MindmapLayout["nodes"][number]) {
  // Topics in one column need a side arc; a quadratic through their centres
  // degenerates to a vertical line across intervening topic labels.
  if (from.side === to.side && from.side !== "root" && Math.abs(from.x - to.x) < 120) {
    const left = from.side === "left";
    const x1 = from.x + (left ? from.width : 0), x2 = to.x + (left ? to.width : 0);
    const y1 = from.y + (from.topic?.titleHeight ?? from.height) / 2, y2 = to.y + (to.topic?.titleHeight ?? to.height) / 2;
    const cx = left ? Math.max(x1, x2) + 46 : Math.min(x1, x2) - 46;
    return { path: `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`, cx, cy: Math.min(y1, y2), labelX: (x1 + 6 * cx + x2) / 8, labelY: (y1 + y2) / 2 - 6 };
  }
  const x1 = from.x + from.width / 2, y1 = from.y + (from.topic?.titleHeight ?? from.height) / 2;
  const x2 = to.x + to.width / 2, y2 = to.y + (to.topic?.titleHeight ?? to.height) / 2;
  const cx = (x1 + x2) / 2, cy = Math.min(y1, y2) - Math.max(46, Math.abs(x2 - x1) * .12);
  return { path: `M ${x1} ${y1} Q ${cx} ${cy}, ${x2} ${y2}`, cx, cy, labelX: cx, labelY: (y1 + 2 * cy + y2) / 4 - 6 };
}

export function mindmapDecorations(layout: MindmapLayout, map: MarkdownMindmap) {
  const relationships = deriveMindmapRelationships(map).flatMap(relation => {
    const from = layout.nodeById.get(relation.fromId), to = layout.nodeById.get(relation.toId);
    return from && to ? [{ ...relation, ...relationshipGeometry(from, to) }] : [];
  });
  const summaries = layout.nodes.flatMap(item => {
    const source = map.nodeById.get(item.node.id);
    if (!source) return [];
    return mindmapSummaries(source).flatMap(({ label, fromId, toId }, summaryIndex) => {
    const group: MindmapLayout["nodes"] = [];
    const visit = (node: typeof item.node) => {
      const placed = layout.nodeById.get(node.id);
      if (!placed) return;
      group.push(placed); node.children.forEach(visit);
    };
    let children = item.node.children;
    if (fromId && toId) {
      const start = children.findIndex(node => xmindMetadata(node.bodyMarkdown)?.id === fromId);
      const end = children.findIndex(node => xmindMetadata(node.bodyMarkdown)?.id === toId);
      if (start >= 0 && end >= start) children = children.slice(start, end + 1);
      else return [];
    }
    children.forEach(visit);
    if (!group.length) group.push(item);
    const left = item.side === "left", direction = left ? -1 : 1;
    const x = left ? Math.min(...group.map(node => node.x)) - 24 : Math.max(...group.map(node => node.x + node.width)) + 24;
    const top = Math.min(...group.map(node => node.y)), bottom = Math.max(...group.map(node => node.y + node.height));
    const width = measureTopicText(label, `600 12px ${MINDMAP_FONT}`);
    return [{ id: `${item.node.id}:${summaryIndex}`, label, x, top, bottom, width, left, textX: x + direction * 12,
      path: `M ${x - direction * 8} ${top} H ${x} V ${bottom} H ${x - direction * 8}` }];
    });
  });
  const bounds = { ...layout.bounds };
  for (const relation of relationships) {
    const half = measureTopicText(relation.label, `600 12px ${MINDMAP_FONT}`) / 2;
    bounds.minY = Math.min(bounds.minY, relation.cy - 18);
    bounds.minX = Math.min(bounds.minX, relation.labelX - half);
    bounds.maxX = Math.max(bounds.maxX, relation.labelX + half);
  }
  for (const summary of summaries) {
    bounds.minX = Math.min(bounds.minX, summary.left ? summary.textX - summary.width : summary.x - 8);
    bounds.maxX = Math.max(bounds.maxX, summary.left ? summary.x + 8 : summary.textX + summary.width);
  }
  bounds.width = bounds.maxX - bounds.minX; bounds.height = bounds.maxY - bounds.minY;
  return { relationships, summaries, bounds };
}

export function exportedMindmapSvg(layout: MindmapLayout, map: MarkdownMindmap, theme: MindmapTheme, transparent = false) {
  const palette = THEME_COLORS[theme], { summaries, relationships, bounds } = mindmapDecorations(layout, map);
  const padding = 32, x = bounds.minX - padding, y = bounds.minY - padding;
  const width = Math.ceil(bounds.width + padding * 2), height = Math.ceil(bounds.height + padding * 2);
  const edges = layout.edges.map(edge => `<path d="${mindmapEdgePath(edge)}" stroke="${palette.line}"/>`).join("");
  const annotations = relationships.map(relation => `<path d="${relation.path}" stroke="${palette.root}" stroke-dasharray="5 5"/><text font-size="12" font-weight="600" x="${relation.labelX}" y="${relation.labelY}" text-anchor="middle" fill="${palette.ink}">${escapeXml(relation.label)}</text>`).join("")
    + summaries.map(summary => `<path d="${summary.path}" stroke="${palette.root}"/><text font-size="12" font-weight="600" x="${summary.textX}" y="${(summary.top + summary.bottom) / 2}" text-anchor="${summary.left ? "end" : "start"}" fill="${palette.root}">${escapeXml(summary.label)}</text>`).join("");
  const nodes = layout.nodes.map(item => {
    const root = item.node.kind === "root", topic = item.topic;
    if (!topic) return "";
    const taskOffset = item.node.taskChecked != null ? 24 : 0;
    const text = topic.lines.map((line, i) => `<tspan x="${item.x + topic.padding + taskOffset}" y="${item.y + topic.padding + (i + .78) * topic.lineHeight}">${escapeXml(line)}</tspan>`).join("");
    const shape = root ? `<rect x="${item.x}" y="${item.y}" width="${item.width}" height="${item.height}" rx="10" fill="${palette.root}"/>`
      : item.axis ? `<rect x="${item.x}" y="${item.y}" width="${item.width}" height="${item.height}" rx="5" fill="${palette.paper}" stroke="${palette.line}" stroke-width="1.5"/>`
      : `<path d="M ${item.x} ${item.y + item.height} H ${item.x + item.width}" stroke="${palette.line}" stroke-width="1.5"/>`;
    const task = item.node.taskChecked != null ? `<rect x="${item.x + topic.padding}" y="${item.y + item.height / 2 - 8}" width="16" height="16" rx="3" stroke="${palette.line}" fill="${item.node.taskChecked ? palette.root : palette.paper}"/>${item.node.taskChecked ? `<text x="${item.x + topic.padding + 3}" y="${item.y + item.height / 2 + 5}" fill="white">✓</text>` : ""}` : "";
    const preview = item.node.codePreview;
    let code = "";
    if (preview && topic.code) {
      const cx = item.x + topic.padding, cy = item.y + topic.titleHeight - topic.padding + 8;
      const cw = item.width - topic.padding * 2;
      const clip = `code-${layout.nodes.indexOf(item)}`;
      const language = preview.language || "text";
      const languageLines = wrapTopicText(language, 72, `10px ${MINDMAP_FONT}`);
      const label = `${languageLines[0]}${languageLines.length > 1 ? "…" : ""} · ${preview.text ? topic.code.lines.length : 0}${preview.closed ? "" : " · !"}`;
      const labelX = item.x + item.width - topic.padding - (topic.controlsWidth - CODE_CONTROLS_WIDTH - taskOffset);
      code = `<text data-code-details="true" x="${labelX}" y="${item.y + topic.titleHeight / 2 + 3}" text-anchor="end" font-size="10" fill="${root ? "#ffffffbf" : palette.ink}">${topic.code.collapsed ? "▸" : "▾"} ${escapeXml(label)}</text>`;
      if (!topic.code.collapsed) {
        const body = topic.code.lines.map((line, index) => `<tspan x="${cx + 10}" y="${cy + 10 + (index + .78) * CODE_LINE_HEIGHT}">${escapeXml(line)}</tspan>`).join("");
        code += `<defs><clipPath id="${clip}"><rect x="${cx}" y="${cy}" width="${cw}" height="${topic.code.height}"/></clipPath></defs><g clip-path="url(#${clip})"><rect x="${cx}" y="${cy}" width="${cw}" height="${topic.code.height}" rx="5" fill="#eef3ef"/><text xml:space="preserve" style="font-family:${escapeXml(MINDMAP_CODE_FONT)}" font-size="12" fill="${palette.ink}">${body}</text></g>`;
      }
    }
    return `<g>${shape}${task}<text font-size="${topic.fontSize}" font-weight="600" fill="${root ? "white" : palette.ink}">${text}</text>${code}</g>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}"><style>text{font-family:${escapeXml(MINDMAP_FONT)};stroke:none}path{fill:none;stroke-width:1.5;stroke-linecap:round}</style>${transparent ? "" : `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${palette.paper}"/>`}${edges}${annotations}${nodes}</svg>`;
}
