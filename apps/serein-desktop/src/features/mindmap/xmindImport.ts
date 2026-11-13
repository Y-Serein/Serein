import JSZip from "jszip";
import { mindmapHeadingSlug } from "./model.js";
import { xmindMetadataComment, xmindTopicAnchor, type XmindTopicMetadata } from "./xmindMetadata.js";

type XmindTopic = {
  [key: string]: unknown;
  image?: { src?: string };
  sereinMarkdown?: string;
  id?: string;
  title?: string;
  href?: string;
  notes?: { plain?: { content?: string } };
  markers?: { markerId?: string }[];
  children?: { attached?: XmindTopic[]; detached?: XmindTopic[]; summary?: XmindTopic[] };
  summaries?: { topicId?: string; range?: string }[];
};

type XmindSheet = {
  [key: string]: unknown;
  title?: string;
  rootTopic?: XmindTopic;
  relationships?: { end1Id?: string; end2Id?: string; title?: string }[];
};

export type ImportedXmind = { title: string; markdown: string; omittedRelationships: number; omittedHyperlinks: number; importedImages: number; omittedImages: number; retainedPresentation: number };

const MAX_CONTENT_BYTES = 8 * 1024 * 1024;
const MAX_TOPICS = 10000;

function topicTitle(value: unknown, fallback: string) {
  const title = typeof value === "string" ? value.replace(/[\r\n]+/g, " ").trim() : "";
  return title || fallback;
}

function headingText(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function topicChildren(topic: XmindTopic): XmindTopic[] {
  return [
    ...(Array.isArray(topic.children?.attached) ? topic.children.attached : []),
    ...(Array.isArray(topic.children?.detached) ? topic.children.detached : []),
  ];
}

function topicNote(topic: XmindTopic) {
  return typeof topic.notes?.plain?.content === "string" ? topic.notes.plain.content.trim() : "";
}

function summaryTitles(topic: XmindTopic) {
  const byId = new Map((topic.children?.summary ?? []).map((child) => [child.id, child.title]));
  return (topic.summaries ?? []).map((summary) => byId.get(summary.topicId)).filter((title): title is string => Boolean(title?.trim()));
}

function quoteNote(note: string) {
  return note.split(/\r?\n/).map((line) => line.startsWith("> [!summary]") ? line : `> ${line}`).join("\n");
}

function readModernSheets(value: unknown): XmindSheet[] {
  if (!Array.isArray(value)) throw new Error("XMind content.json must contain a sheet list.");
  const sheets = value.filter((sheet): sheet is XmindSheet => Boolean(sheet && typeof sheet === "object" && sheet.rootTopic && typeof sheet.rootTopic === "object"));
  if (sheets.length === 0) throw new Error("XMind contains no readable root topic.");
  return sheets;
}

function directChildren(element: Element, name: string) {
  return Array.from(element.childNodes)
    .filter((child): child is Element => child.nodeType === 1 && (child as Element).localName === name);
}

function firstChild(element: Element, name: string) {
  return directChildren(element, name)[0] ?? null;
}

function legacyTopic(element: Element, depth = 1): XmindTopic {
  if (depth > 64) throw new Error("XMind topic nesting exceeds 64 levels.");
  const children = firstChild(element, "children");
  const attached = children ? Array.from(children.childNodes)
    .filter((child): child is Element => child.nodeType === 1)
    .filter((child) => child.localName === "topics" && ["attached", "detached"].includes(child.getAttribute("type") ?? ""))
    .flatMap((group) => directChildren(group, "topic").map(child => legacyTopic(child, depth + 1))) : [];
  const notes = firstChild(element, "notes");
  const plain = notes ? firstChild(notes, "plain") : null;
  const markers = firstChild(element, "marker-refs");
  return {
    id: element.getAttribute("id") ?? undefined,
    title: firstChild(element, "title")?.textContent ?? "",
    href: element.getAttribute("xlink:href") ?? undefined,
    notes: plain ? { plain: { content: plain.textContent ?? "" } } : undefined,
    markers: markers ? directChildren(markers, "marker-ref").map((marker) => ({ markerId: marker.getAttribute("marker-id") ?? "" })) : [],
    children: { attached },
  };
}

function readLegacySheets(xml: string): XmindSheet[] {
  if (typeof DOMParser === "undefined") throw new Error("Legacy XMind XML needs a browser DOM parser.");
  const document = new DOMParser().parseFromString(xml, "application/xml");
  if (document.getElementsByTagName("parsererror").length) throw new Error("Invalid XMind XML.");
  if (document.getElementsByTagName("topic").length > MAX_TOPICS) throw new Error("XMind contains too many topics.");
  const sheets = directChildren(document.documentElement, "sheet");
  return sheets.map((sheet) => {
    const root = firstChild(sheet, "topic");
    return { title: firstChild(sheet, "title")?.textContent ?? "", rootTopic: root ? legacyTopic(root) : undefined };
  }).filter((sheet) => Boolean(sheet.rootTopic));
}

export async function inspectXmindArchive(bytes: Uint8Array) {
  const { sheets } = await readWorkbook(bytes);
  return sheets.map((sheet, index) => ({ index, title: topicTitle(sheet.title ?? sheet.rootTopic?.title, `Sheet ${index + 1}`) }));
}

function boundedEntry(entry: JSZip.JSZipObject, limit: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Uint8Array[] = [];
    // JSZip 3.10 exposes this stream at runtime but omits it from JSZipObject typings.
    const stream = (entry as JSZip.JSZipObject & { internalStream(type: "uint8array"): JSZip.JSZipStreamHelper<Uint8Array> }).internalStream("uint8array");
    stream.on("data", chunk => {
      size += chunk.length;
      if (size > limit) { stream.pause(); reject(new Error("XMind resource exceeds the import size limit.")); return; }
      chunks.push(chunk);
    }).on("error", reject).on("end", () => {
      const data = new Uint8Array(size); let offset = 0;
      for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.length; }
      resolve(data);
    }).resume();
  });
}

async function readWorkbook(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes);
  const entry = zip.file("content.json") ?? zip.file("content.xml");
  if (!entry) throw new Error("XMind archive has no content.json or content.xml.");
  const content = await boundedEntry(entry, MAX_CONTENT_BYTES);
  if (content.byteLength > MAX_CONTENT_BYTES) throw new Error("XMind content is too large to import safely.");
  const source = new TextDecoder("utf-8", { fatal: true }).decode(content);
  const sheets = entry.name === "content.json" ? readModernSheets(JSON.parse(source)) : readLegacySheets(source);
  if (sheets.length === 0) throw new Error("XMind contains no readable sheets.");

  return { zip, sheets };
}

export async function importXmindArchive(bytes: Uint8Array, fallbackTitle: string, options: { sheetIndex?: number } = {}): Promise<ImportedXmind> {
  const workbook = await readWorkbook(bytes);
  const { zip } = workbook;
  const sheets = options.sheetIndex === undefined ? workbook.sheets : workbook.sheets.filter((_, index) => index === options.sheetIndex);
  if (!sheets.length) throw new Error("The selected XMind sheet is unavailable.");
  let importedImages = 0, omittedImages = 0, retainedPresentation = 0, resourceBytes = 0;
  const imageByTopic = new Map<XmindTopic, string>();
  const metadataByTopic = new Map<XmindTopic, XmindTopicMetadata>();
  const prepare = async (topic: XmindTopic, depth: number, sheet?: XmindSheet, detached = false): Promise<void> => {
    if (depth > 64) throw new Error("XMind topic nesting exceeds 64 levels.");
    const { children, notes, summaries, image, title: originalTitle, sereinMarkdown, ...properties } = topic;
    const ranges = (summaries ?? []).map(summary => {
      const range = summary.range?.match(/^\((\d+),(\d+)\)$/);
      return { fromId: range ? children?.attached?.[Number(range[1])]?.id : undefined, toId: range ? children?.attached?.[Number(range[2])]?.id : undefined };
    });
    const { rootTopic, relationships, ...sheetProperties } = sheet ?? {};
    metadataByTopic.set(topic, { id: topic.id, properties, detached, summaryRanges: ranges, ...(sheet ? { sheet: sheetProperties } : {}) });
    if (topic.style || topic.styleId || topic.boundaries || topic.position) retainedPresentation++;
    if (image?.src) {
      try {
        const path = image.src.replace(/^xap:/, "").replace(/^\//, "");
        const extension = path.split(".").pop()?.toLowerCase();
        const mime = ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" } as Record<string, string>)[extension ?? ""];
        const entry = zip.file(path);
        if (!entry || !mime || path.split("/").includes("..")) throw new Error("Unsupported XMind image.");
        const data = await boundedEntry(entry, 4 * 1024 * 1024);
        resourceBytes += data.length;
        if (resourceBytes > 12 * 1024 * 1024) throw new Error("XMind image resources exceed the total import limit.");
        let binary = "";
        for (let offset = 0; offset < data.length; offset += 8192) binary += String.fromCharCode(...data.subarray(offset, offset + 8192));
        imageByTopic.set(topic, `data:${mime};base64,${btoa(binary)}`); importedImages++;
      } catch (error) {
        if (error instanceof Error && /size limit|total import limit/.test(error.message)) throw error;
        omittedImages++;
      }
    }
    for (const child of children?.attached ?? []) await prepare(child, depth + 1);
    for (const child of children?.detached ?? []) await prepare(child, depth + 1, undefined, true);
  };
  // Count before reading resources or serializing annotations.
  let preparedTopics = 0;
  const count = (topic: XmindTopic, depth: number) => {
    if (++preparedTopics > MAX_TOPICS || depth > 64) throw new Error("XMind contains too many or too deeply nested topics.");
    topicChildren(topic).forEach(child => count(child, depth + 1));
  };
  for (const sheet of sheets) { count(sheet.rootTopic!, 1); await prepare(sheet.rootTopic!, 1, sheet); }
  const title = topicTitle(sheets.length === 1 ? sheets[0].rootTopic?.title : fallbackTitle, fallbackTitle);
  const lines: string[] = [`# ${headingText(title)}`, ""];
  const topicById = new Map<string, { title: string; heading: boolean; anchor: string }>();
  let topicCount = 0;
  const relationEndpoints = new Set(sheets.flatMap((sheet) => (sheet.relationships ?? [])
    .flatMap((relation) => [relation.end1Id, relation.end2Id])
    .filter((id): id is string => Boolean(id))));
  const isHeading = (topic: XmindTopic, depth: number) => depth <= 6 && !(
    depth > 1
    && topicChildren(topic).length === 0
    && topic.markers?.some((marker) => marker.markerId?.startsWith("task-"))
    && !relationEndpoints.has(topic.id ?? "")
  );

  const collect = (topic: XmindTopic, depth: number) => {
    topicCount += 1;
    if (topicCount > MAX_TOPICS || depth > 64) throw new Error("XMind contains too many or too deeply nested topics.");
    const text = topicTitle(topic.title, "Untitled topic");
    const heading = isHeading(topic, depth);
    if (topic.id) {
      if (topicById.has(topic.id)) throw new Error("XMind topic identities are duplicated.");
      topicById.set(topic.id, { title: text, heading, anchor: xmindTopicAnchor(topic.id) });
    }
    for (const child of topicChildren(topic)) collect(child, depth + 1);
  };
  if (sheets.length === 1) collect(sheets[0].rootTopic!, 1);
  else {
    for (const sheet of sheets) collect(sheet.rootTopic!, 2);
  }

  const relationsBySource = new Map<string, string[]>();
  let omittedRelationships = 0;
  let omittedHyperlinks = 0;
  for (const sheet of sheets) {
    for (const relation of sheet.relationships ?? []) {
      const from = relation.end1Id ? topicById.get(relation.end1Id) : null;
      const to = relation.end2Id ? topicById.get(relation.end2Id) : null;
      const slug = to?.anchor ?? "";
      if (!from || !to || !slug || from === to || !relation.end1Id) {
        omittedRelationships += 1;
        continue;
      }
      const label = topicTitle(relation.title, to.title).replace(/[\[\]]/g, "");
      const links = relationsBySource.get(relation.end1Id) ?? [];
      links.push(`> [${label}](#${slug})`);
      relationsBySource.set(relation.end1Id, links);
    }
  }

  const appendAnnotations = (topic: XmindTopic, indent = 0) => {
    const firstLine = lines.length;
    const note = typeof topic.sereinMarkdown === "string" ? topic.sereinMarkdown.trim() : topicNote(topic);
    if (note) lines.push(typeof topic.sereinMarkdown === "string" ? note : quoteNote(note), "");
    const image = imageByTopic.get(topic);
    if (image && !note.includes(image)) lines.push(`![${topicTitle(topic.title, "Image").replace(/[\[\]]/g, "")}](${image})`, "");
    lines.push(xmindMetadataComment(metadataByTopic.get(topic) ?? {}), "");
    if (topic.href) {
      const href = topic.href.trim();
      let destination: string | null = null;
      if (/^(https?:\/\/|mailto:)/i.test(href) && !/[<>\s]/.test(href)) {
        destination = href;
      } else if (href.startsWith("xmind:#")) {
        const target = topicById.get(href.slice("xmind:#".length));
        if (target) destination = `#${target.anchor}`;
      }
      if (destination) {
        const link = `> [XMind link](<${destination}>)`;
        if (!note.includes(destination)) lines.push(link, "");
      } else {
        omittedHyperlinks += 1;
      }
    }
    const taskMarker = topic.markers?.find((marker) => marker.markerId?.startsWith("task-"))?.markerId;
    if (taskMarker && topicChildren(topic).length > 0) {
      lines.push(`> [!xmind-task] ${taskMarker === "task-done" ? "done" : taskMarker}`, "");
    }
    for (const summary of summaryTitles(topic)) {
      const annotation = `> [!summary] ${summary.replace(/[\r\n]+/g, " ").trim()}`;
      if (!note.includes(annotation)) lines.push(annotation, "");
    }
    for (const link of relationsBySource.get(topic.id ?? "") ?? []) {
      const targetAnchor = /\]\(#([^)]+)\)/.exec(link)?.[1];
      const target = [...topicById.values()].find(value => value.anchor === targetAnchor);
      const originalLink = target ? link.slice(2).replace(`#${targetAnchor}`, `#${mindmapHeadingSlug(target.title)}`) : link.slice(2);
      if (!note.includes(link.slice(2)) && !note.includes(originalLink)) lines.push(link, "");
    }
    if (indent) for (let index = firstLine; index < lines.length; index++) {
      lines[index] = lines[index].split("\n").map(line => line ? `${" ".repeat(indent)}${line}` : line).join("\n");
    }
  };

  const visit = (topic: XmindTopic, depth: number, listIndent = 0) => {
    const text = topicTitle(topic.title, "Untitled topic");
    const heading = isHeading(topic, depth);
    if (heading) {
      lines.push(`${"#".repeat(depth)} ${headingText(text)}`, "");
      appendAnnotations(topic);
    } else {
      const marker = topic.markers?.some((item) => item.markerId === "task-done") ? "- [x] "
        : topic.markers?.some((item) => item.markerId?.startsWith("task-")) ? "- [ ] " : "- ";
      lines.push(`${" ".repeat(listIndent)}${marker}${headingText(text)}`);
      appendAnnotations(topic, listIndent + marker.length);
    }
    const childIndent = heading ? 0 : listIndent + (topic.markers?.some(marker => marker.markerId?.startsWith("task-")) ? 6 : 2);
    for (const child of topicChildren(topic)) visit(child, depth + 1, childIndent);
  };

  if (sheets.length === 1) {
    const root = sheets[0].rootTopic!;
    appendAnnotations(root);
    for (const child of topicChildren(root)) visit(child, 2);
  } else {
    for (const sheet of sheets) visit(sheet.rootTopic!, 2);
  }

  return { title, markdown: `${lines.join("\n").trimEnd()}\n`, omittedRelationships, omittedHyperlinks, importedImages, omittedImages, retainedPresentation };
}
