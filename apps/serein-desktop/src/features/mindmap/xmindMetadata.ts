import { openingMarkdownFence, closingMarkdownFence } from "../../shared/markdown.js";

// Import-only annotations keep XMind identity and presentation in the same Markdown
// document. Source mode exposes them; they never form a second document database.
export type XmindTopicMetadata = {
  id?: string;
  sheet?: Record<string, unknown>;
  detached?: boolean;
  properties?: Record<string, unknown>;
  summaryRanges?: { fromId?: string; toId?: string }[];
};
export function xmindMetadataLine(line: string): XmindTopicMetadata | null {
  try {
    const match = /^[ \t]*<!-- serein-xmind (\{[^\r\n]*\}) -->[ \t]*$/.exec(line);
    const value = match && JSON.parse(match[1]);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
}
function metadataLines(markdown: string) {
  let fence: ReturnType<typeof openingMarkdownFence> = null;
  return markdown.split(/\r?\n/).map(line => {
    if (fence) { if (closingMarkdownFence(line, fence)) fence = null; return { line, metadata: null }; }
    fence = openingMarkdownFence(line);
    return { line, metadata: fence ? null : xmindMetadataLine(line) };
  });
}
export function xmindMetadata(markdown: string): XmindTopicMetadata | null {
  return metadataLines(markdown).find(item => item.metadata)?.metadata ?? null;
}
export function xmindMetadataComment(value: XmindTopicMetadata) {
  return `<!-- serein-xmind ${JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")} -->`;
}
export function removeXmindMetadata(markdown: string) {
  return metadataLines(markdown).filter(item => !item.metadata).map(item => item.line).join(markdown.includes("\r\n") ? "\r\n" : "\n");
}
export function stripXmindMetadata(markdown: string) { return removeXmindMetadata(markdown).trim(); }
export function xmindTopicAnchor(id: string) { return `serein-topic-${encodeURIComponent(id)}`; }
