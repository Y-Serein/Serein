import { xmindMetadata, stripXmindMetadata, xmindTopicAnchor } from "./xmindMetadata.js";
import { isMindmapStructureNode, mindmapHeadingSlug, type MarkdownMindmap, type MarkdownMindmapNode } from "./model.js";
import { mindmapCodePreview } from "./codePreview.js";

export type MindmapRelationship = { fromId: string; toId: string; label: string; from: number; to: number };

export function projectMindmapTopics(map: MarkdownMindmap) {
  const contentByTopic = new Map<string, MarkdownMindmapNode[]>();
  const codeIds = new Set<string>();
  const visit = (node: MarkdownMindmapNode): MarkdownMindmapNode => {
    const content = node.children.filter((child) => (
      !isMindmapStructureNode(child)
      && Boolean(stripXmindMetadata(child.sourceMarkdown ?? child.text))
      && !(child.kind === "quote" && /^[ \t]*>[ \t]*\[!summary\][ \t]+[^\r\n]+[ \t]*$/i.test((child.sourceMarkdown ?? "").trim()))
    ));
    contentByTopic.set(node.id, content);
    const first = node.children.find(child => !isMindmapStructureNode(child) && Boolean(stripXmindMetadata(child.sourceMarkdown ?? child.text)));
    const codePreview = first && (node.kind === "heading" || node.kind === "root") ? mindmapCodePreview(first) : undefined;
    if (codePreview) codeIds.add(codePreview.id);
    return { ...node, codePreview, children: node.children.filter(isMindmapStructureNode).map(visit) };
  };
  return { root: visit(map.root), contentByTopic, codeIds };
}

export function mindmapSummary(node: MarkdownMindmapNode) {
  return node.bodyMarkdown.match(/^[ \t]*>[ \t]*\[!summary\][ \t]+([^\r\n]+)[ \t]*$/im)?.[1]?.trim() ?? null;
}

export function deriveMindmapRelationships(map: MarkdownMindmap): MindmapRelationship[] {
  const targetBySlug = new Map<string, string | null>();
  for (const node of map.nodes) {
    const identity = xmindMetadata(node.bodyMarkdown)?.id;
    if (identity) targetBySlug.set(xmindTopicAnchor(identity).toLocaleLowerCase(), node.id);
    if (node.kind !== "heading" && !(node.kind === "root" && node.rootSource?.kind === "heading")) continue;
    const slug = mindmapHeadingSlug(node.text);
    if (!slug) continue;
    targetBySlug.set(slug, targetBySlug.has(slug) ? null : node.id);
  }
  const relationships: MindmapRelationship[] = [];
  for (const node of map.nodes) {
    if (!isMindmapStructureNode(node)) continue;
    for (const content of node.children) {
      if (content.kind !== "paragraph" && content.kind !== "quote") continue;
      const source = content.sourceMarkdown ?? "";
      for (const match of source.matchAll(/(?<!!)\[([^\]\n]+)\]\(<?#([^)>\n]+)>?\)/g)) {
        let slug: string;
        try { slug = decodeURIComponent(match[2]); } catch { continue; }
        const targetId = targetBySlug.get(slug.toLocaleLowerCase()) ?? targetBySlug.get(match[2].toLocaleLowerCase());
        if (targetId && targetId !== node.id && match.index !== undefined) relationships.push({
          fromId: node.id,
          toId: targetId,
          label: match[1],
          from: content.contentFrom + match.index,
          to: content.contentFrom + match.index + match[0].length,
        });
      }
    }
  }
  return relationships;
}

export function mindmapSummaries(node: MarkdownMindmapNode) {
  const ranges = xmindMetadata(node.bodyMarkdown)?.summaryRanges ?? [];
  return [...node.bodyMarkdown.matchAll(/^[ \t]*>[ \t]*\[!summary\][ \t]+([^\r\n]+)[ \t]*$/gim)]
    .map((match, index) => ({ label: match[1].trim(), ...ranges[index] }));
}
