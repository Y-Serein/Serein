import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Download,
  MoreHorizontal,
  LocateFixed,
  FileText,
  Focus,
  Link2,
  Minus,
  Pencil,
  Plus,
  Redo2,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { AppLanguage, appText } from "../../app/i18n";
import type { DocumentViewMode } from "../../app/types";
import type { MarkdownTextBufferEditorApi } from "../../components/MarkdownTextBufferEditor";
import type { Note } from "../../domain/model";
import { renderMarkdownBody } from "../../export/markdownExport";
import { cx } from "../../shared/ui";
import { layoutMarkdownMindmap, mindmapEdgePath, type MindmapLayoutMode } from "./layout";
import {
  addMindmapChild,
  addMindmapRelationship,
  addMindmapSibling,
  deleteMindmapBranch,
  indentMindmapNode,
  insertedMindmapLineFrom,
  isMindmapStructureNode,
  moveMindmapNodeAsChild,
  moveMindmapNodeAfter,
  moveMindmapNodeBefore,
  moveMindmapNodeDown,
  moveMindmapNodeUp,
  outdentMindmapNode,
  parseMarkdownMindmap,
  renameMindmapNode,
  removeMindmapRelationship,
  setMindmapSummary,
  toggleMindmapTask,
  updateMindmapNodeContent,
  uniqueMindmapHeadingTarget,
  type MarkdownMindmapNode,
  type MindmapMutationResult,
} from "./model";
import { deriveMindmapRelationships, mindmapSummary, projectMindmapTopics } from "./projection";
import { buildXmindArchive } from "./xmindExport";
import { exportedMindmapSvg, mindmapDecorations, THEME_COLORS, type MindmapTheme } from "./scene";
import { fitMindmapView, mapMindmapNodeIds, collapseMindmapToLevel, parseMindmapExpansionLevel, visibleMindmapSelection, type MindmapExpansionLevel, type CanvasView } from "./viewState";
import { saveMindmapExport, rasterizeMindmap, canvasPng, mindmapPdf, type MindmapExportFormat } from "./exportFile";
import { MindmapCodeControls, MindmapCodePreview } from "./MindmapCodePreview";
import { MINDMAP_FONT } from "./typography";
import { useMindmapViewport } from "./useMindmapViewport";
import { viewportTransform } from "./viewport";
import { xmindMetadata, xmindTopicAnchor } from "./xmindMetadata";

type TextBundle = (typeof appText)[AppLanguage];

type MarkdownMindmapViewProps = {
  t: TextBundle;
  activeNote: Note;
  editorApi: MarkdownTextBufferEditorApi | null;
  imagePreviewMap: Record<string, string>;
  onViewModeChange: (mode: DocumentViewMode) => void;
  onOpenLink: (href: string) => boolean;
  onBuildExportImageMap: () => Promise<Record<string, string>>;
};

type DropPosition = "before" | "child" | "after";

const MIN_ZOOM = 0.02;
const MAX_ZOOM = 3;
type CachedView = { map: ReturnType<typeof parseMarkdownMindmap>; selectedId: string; collapsed: Set<string>; collapsedCodes: Set<string>; view: CanvasView; layoutMode: MindmapLayoutMode; expansionLevel: MindmapExpansionLevel };
const viewCache = new Map<string, CachedView>();
const LAYOUT_STORAGE_KEY = "serein.mindmap.layout";
const THEME_STORAGE_KEY = "serein.mindmap.theme";
const EXPANSION_STORAGE_KEY = "serein.mindmap.expansionLevel";

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function storedLayoutMode(): MindmapLayoutMode {
  try {
    const value = window.localStorage.getItem(LAYOUT_STORAGE_KEY);
    return value === "balanced" || value === "timeline" ? value : "right";
  } catch {
    return "right";
  }
}

function storedTheme(): MindmapTheme {
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return value === "ocean" || value === "clay" ? value : "sage";
  } catch {
    return "sage";
  }
}

function storedExpansionLevel(): Exclude<MindmapExpansionLevel, "custom"> {
  try {
    return parseMindmapExpansionLevel(window.localStorage.getItem(EXPANSION_STORAGE_KEY));
  } catch {
    return 2;
  }
}

function bodySummaryText(node: MarkdownMindmapNode, labels: TextBundle["editor"]["mindmap"]) {
  const summary = node.bodySummary;
  const parts: string[] = [];
  if (summary.paragraphs) parts.push(labels.paragraphCount(summary.paragraphs));
  if (summary.images) parts.push(labels.imageCount(summary.images));
  if (summary.tables) parts.push(labels.tableCount(summary.tables));
  if (summary.codeBlocks) parts.push(labels.codeCount(summary.codeBlocks));
  if (summary.tasks) parts.push(labels.taskCount(summary.tasks));
  return parts.join(" · ");
}

function mutationReason(result: Extract<MindmapMutationResult, { ok: false }>, labels: TextBundle["editor"]["mindmap"]) {
  switch (result.reason) {
    case "heading-into-list": return labels.headingIntoListBlocked;
    case "heading-depth": return labels.headingDepthBlocked;
    case "no-sibling": return labels.noSibling;
    case "root": return labels.rootActionBlocked;
    case "stale": return labels.staleDocument;
    default: return labels.invalidMove;
  }
}

function exportBaseName(note: Note) {
  return (note.fileName ?? note.title ?? "mindmap").replace(/\.[^.]+$/, "").replace(/[\\/:*?"<>|]+/g, "-") || "mindmap";
}

function editSource(node: MarkdownMindmapNode) {
  return isMindmapStructureNode(node) ? node.text : node.sourceMarkdown ?? "";
}

function dropPositionForNode(
  event: ReactDragEvent<HTMLElement>,
  source: MarkdownMindmapNode | undefined,
  target: MarkdownMindmapNode,
): DropPosition {
  if (!source || source.parentId !== target.parentId || source.kind !== target.kind
    || (source.kind === "heading" && source.headingLevel !== target.headingLevel)
    || (source.kind === "list" && source.listIndent !== target.listIndent)) return "child";
  const rect = event.currentTarget.getBoundingClientRect();
  const ratio = (event.clientY - rect.top) / Math.max(1, rect.height);
  return ratio < 0.28 ? "before" : ratio > 0.72 ? "after" : "child";
}

function nearestNodeInDirection(
  layout: ReturnType<typeof layoutMarkdownMindmap>,
  selectedId: string,
  direction: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight",
) {
  const selected = layout.nodeById.get(selectedId);
  if (!selected) return null;
  const centerX = selected.x + selected.width / 2;
  const centerY = selected.y + selected.height / 2;
  let closest: (typeof layout.nodes)[number] | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const candidate of layout.nodes) {
    if (candidate.node.id === selectedId || !isMindmapStructureNode(candidate.node)) continue;
    const dx = candidate.x + candidate.width / 2 - centerX;
    const dy = candidate.y + candidate.height / 2 - centerY;
    const primary = direction === "ArrowLeft" ? -dx : direction === "ArrowRight" ? dx
      : direction === "ArrowUp" ? -dy : dy;
    if (primary <= 1) continue;
    const secondary = direction === "ArrowLeft" || direction === "ArrowRight" ? Math.abs(dy) : Math.abs(dx);
    const score = primary + secondary * 2;
    if (score < bestScore) {
      bestScore = score;
      closest = candidate;
    }
  }
  return closest;
}

export function MarkdownMindmapView({
  t,
  activeNote,
  editorApi,
  imagePreviewMap,
  onViewModeChange,
  onOpenLink,
  onBuildExportImageMap,
}: MarkdownMindmapViewProps) {
  const labels = t.editor.mindmap;
  const panRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const dragPanTimeRef = useRef(0);
  const pendingRevealRef = useRef<string | null>(null);
  const cachedView = viewCache.get(activeNote.id);
  const fitSignatureRef = useRef(cachedView?.layoutMode === storedLayoutMode() ? `${activeNote.id}:${cachedView.layoutMode}` : "");
  const pendingSelectionRef = useRef<{ noteId: string; baseMarkdown: string; lineFrom: number; edit: boolean } | null>(null);
  const skipBlurCommitRef = useRef(false);
  const [layoutMode, setLayoutMode] = useState<MindmapLayoutMode>(storedLayoutMode);
  const [preferredExpansionLevel, setPreferredExpansionLevel] = useState(storedExpansionLevel);
  const [theme, setTheme] = useState<MindmapTheme>(storedTheme);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsWidth, setDetailsWidth] = useState(300);
  const [exportScope, setExportScope] = useState<"full" | "visible" | "branch">("full");
  const [exportScale, setExportScale] = useState(2);
  const [transparentExport, setTransparentExport] = useState(false);
  const [pdfTiled, setPdfTiled] = useState(false);
  const [exporting, setExporting] = useState(false);
  const exportPendingRef = useRef(false);
  const [relationSourceId, setRelationSourceId] = useState<string | null>(null);
  const [summaryDraft, setSummaryDraft] = useState("");
  const map = useMemo(
    () => parseMarkdownMindmap(activeNote.markdown, activeNote.fileName ?? activeNote.title),
    [activeNote.fileName, activeNote.markdown, activeNote.title],
  );
  const projection = useMemo(() => projectMindmapTopics(map), [map]);
  const [expansionLevel, setExpansionLevel] = useState<MindmapExpansionLevel>(cachedView?.expansionLevel ?? preferredExpansionLevel);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => cachedView?.collapsed ?? collapseMindmapToLevel(projection.root, preferredExpansionLevel));
  const [collapsedCodes, setCollapsedCodes] = useState<Set<string>>(() => cachedView?.collapsedCodes ?? new Set());
  const [selectedId, setSelectedId] = useState(cachedView?.selectedId ?? "root");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [codePointerId, setCodePointerId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: DropPosition } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const { stageRef, worldRef, view: canvasView, setView: setCanvasView, read: readCanvasView, move: moveCanvasView, stop: stopCanvasMotion } =
    useMindmapViewport(cachedView?.view ?? { x: 0, y: 0, zoom: 1 });
  const stageSizeRef = useRef<{ width: number; height: number } | null>(null);

  const hasCollapsedCodes = [...projection.codeIds].some(id => collapsedCodes.has(id));
  const setAllCodesCollapsed = (value: boolean) => {
    setCollapsedCodes(current => {
      if (!value) return current.size ? new Set<string>() : current;
      if (current.size === projection.codeIds.size && [...projection.codeIds].every(id => current.has(id))) return current;
      return new Set(projection.codeIds);
    });
  };
  const layout = useMemo(
    () => layoutMarkdownMindmap(projection.root, layoutMode, collapsed, false, { collapsed: collapsedCodes }),
    [collapsed, collapsedCodes, layoutMode, projection.root],
  );
  const selectedNode = map.nodeById.get(selectedId) ?? map.root;
  const selectedIsStructure = isMindmapStructureNode(selectedNode);
  const selectedContent = projection.contentByTopic.get(selectedNode.id) ?? [];
  const relationships = useMemo(() => deriveMindmapRelationships(map), [map]);
  const decorations = useMemo(() => mindmapDecorations(layout, map), [layout, map]);
  const visibleRelationships = decorations.relationships;
  const summaries = decorations.summaries;
  const previousMapRef = useRef({ noteId: activeNote.id, map: cachedView?.map ?? map });
  const pendingChangesRef = useRef<import("./model").MindmapTextChange[] | undefined>();
  useLayoutEffect(() => {
    const previous = previousMapRef.current;
    if (previous.noteId !== activeNote.id) {
      const cached = viewCache.get(activeNote.id);
      const ids = cached ? mapMindmapNodeIds(cached.map, map) : null;
      setCollapsed(cached ? new Set([...cached.collapsed].flatMap(id => ids?.has(id) ? [ids.get(id)!] : [])) : collapseMindmapToLevel(projection.root, preferredExpansionLevel));
      setExpansionLevel(cached?.expansionLevel ?? preferredExpansionLevel);
      setCollapsedCodes(new Set(cached ? [...cached.collapsedCodes].flatMap(id => ids?.has(id) ? [ids.get(id)!] : []) : []));
      setSelectedId(cached ? ids?.get(cached.selectedId) ?? "root" : "root");
      if (cached) { setCanvasView(cached.view); fitSignatureRef.current = `${activeNote.id}:${layoutMode}`; }
      setEditingId(null); setRelationSourceId(null); setMessage(null);
    } else if (previous.map.markdown !== map.markdown) {
      const ids = mapMindmapNodeIds(previous.map, map, pendingChangesRef.current);
      setCollapsed(current => new Set([...current].flatMap(id => ids.has(id) ? [ids.get(id)!] : [])));
      setCollapsedCodes(current => new Set([...current].flatMap(id => ids.has(id) ? [ids.get(id)!] : [])));
      setSelectedId(current => ids.get(current) ?? "root");
      setEditingId(current => current ? ids.get(current) ?? null : null);
      setRelationSourceId(current => current ? ids.get(current) ?? null : null);
    }
    pendingChangesRef.current = undefined;
    previousMapRef.current = { noteId: activeNote.id, map };
  }, [activeNote.id, map]);
  const contentHtmlById = useMemo(
    () => new Map(selectedContent.flatMap((node) => (
      node.sourceMarkdown ? [[node.id, renderMarkdownBody(node.sourceMarkdown, imagePreviewMap)] as const] : []
    ))),
    [imagePreviewMap, selectedContent],
  );

  useEffect(() => {
    setSummaryDraft(mindmapSummary(selectedNode) ?? "");
  }, [selectedNode.id, selectedNode.bodyMarkdown]);

  useEffect(() => {
    const pending = pendingSelectionRef.current;
    if (!pending) return;
    if (pending.noteId !== activeNote.id) {
      pendingSelectionRef.current = null;
      return;
    }
    if (pending.baseMarkdown === map.markdown) return;
    pendingSelectionRef.current = null;
    const node = map.nodes.find((item) => item.lineFrom === pending.lineFrom && isMindmapStructureNode(item));
    if (!node) return;
    const ancestors = new Set<string>();
    let parent = node.parentId;
    while (parent) { ancestors.add(parent); parent = map.nodeById.get(parent)?.parentId ?? null; }
    if ([...ancestors].some(id => collapsed.has(id))) {
      setCollapsed(current => new Set([...current].filter(id => !ancestors.has(id))));
      setExpansionLevel("custom");
    }
    pendingRevealRef.current = node.id;
    setSelectedId(node.id);
    if (pending.edit) {
      skipBlurCommitRef.current = false;
      setEditDraft(node.text);
      setEditingId(node.id);
    }
  }, [activeNote.id, map]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, layoutMode);
    } catch {
      // The view preference is optional; private webviews may reject localStorage.
    }
  }, [layoutMode]);

  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // The palette is a local view preference.
    }
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(EXPANSION_STORAGE_KEY, String(preferredExpansionLevel));
    } catch {
      // Keep the current-session preference when persistent storage is unavailable.
    }
  }, [preferredExpansionLevel]);

  const fitCanvas = useCallback((readable = false) => {
    const stage = stageRef.current;
    if (!stage) return;
    if (!readable) fitSignatureRef.current = `${activeNote.id}:${layoutMode}`;
    // Fit uses the latest dimensions even if ResizeObserver has not delivered
    // them yet. A later notification must not interrupt this new fit target.
    stageSizeRef.current = { width: stage.clientWidth, height: stage.clientHeight };
    const overview = fitMindmapView(decorations.bounds, stage.clientWidth, stage.clientHeight);
    if (readable && overview.zoom < .85) {
      const root = layout.nodeById.get(projection.root.id)!;
      setCanvasView({ zoom: 1, x: layoutMode !== "balanced" ? 48 - root.x : stage.clientWidth / 2 - root.x - root.width / 2, y: stage.clientHeight / 2 - root.y - root.height / 2 });
    } else setCanvasView(overview, !readable);
  }, [activeNote.id, decorations.bounds, layout.nodeById, layoutMode, projection.root.id]);

  useEffect(() => {
    const signature = `${activeNote.id}:${layoutMode}`;
    if (fitSignatureRef.current === signature) return;
    const frame = window.requestAnimationFrame(() => {
      if (fitSignatureRef.current === signature) return;
      fitSignatureRef.current = signature; fitCanvas(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeNote.id, fitCanvas, layoutMode]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stageSizeRef.current = { width: stage.clientWidth, height: stage.clientHeight };
    const observer = new ResizeObserver(() => {
      const nextWidth = stage.clientWidth, nextHeight = stage.clientHeight;
      const { width, height } = stageSizeRef.current!;
      if (nextWidth === width && nextHeight === height) return;
      stageSizeRef.current = { width: nextWidth, height: nextHeight };
      setCanvasView(current => ({ ...current, x: current.x + (nextWidth - width) / 2, y: current.y + (nextHeight - height) / 2 }));
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const applyMutation = useCallback((result: MindmapMutationResult, selectInserted: "edit" | "select" | null = null) => {
    if (!result.ok) {
      setMessage(mutationReason(result, labels));
      return false;
    }
    if (!editorApi) {
      setMessage(labels.editorNotReady);
      return false;
    }
    const snapshot = editorApi.getSnapshot();
    if (snapshot.noteId !== activeNote.id || snapshot.markdown !== map.markdown) {
      setMessage(labels.staleDocument);
      return false;
    }
    const lineFrom = selectInserted ? insertedMindmapLineFrom(result.mutation.changes) : null;
    if (lineFrom !== null) {
      pendingSelectionRef.current = {
        noteId: activeNote.id,
        baseMarkdown: map.markdown,
        lineFrom,
        edit: selectInserted === "edit",
      };
    }
    pendingChangesRef.current = result.mutation.changes;
    const applied = editorApi.applyChanges({
      noteId: activeNote.id,
      baseMarkdown: map.markdown,
      changes: result.mutation.changes,
      userEvent: result.mutation.userEvent,
    });
    if (!applied) { pendingSelectionRef.current = null; pendingChangesRef.current = undefined; }
    setMessage(applied ? null : labels.staleDocument);
    return applied;
  }, [activeNote.id, editorApi, labels, map.markdown]);

  const beginInlineEdit = useCallback((node: MarkdownMindmapNode) => {
    skipBlurCommitRef.current = false;
    if (isMindmapStructureNode(node)) setSelectedId(node.id);
    setEditDraft(editSource(node));
    setEditingId(node.id);
  }, []);

  const cancelInlineEdit = useCallback((node: MarkdownMindmapNode) => {
    skipBlurCommitRef.current = true;
    setEditDraft(editSource(node));
    setEditingId(null);
  }, []);

  const commitInlineEdit = useCallback((node: MarkdownMindmapNode) => {
    if (skipBlurCommitRef.current) {
      skipBlurCommitRef.current = false;
      setEditingId(null);
      return;
    }
    const original = editSource(node);
    if (editDraft === original) {
      setEditingId(null);
      return;
    }
    const result = isMindmapStructureNode(node)
      ? renameMindmapNode(map, node.id, editDraft)
      : updateMindmapNodeContent(map, node.id, editDraft);
    if (applyMutation(result)) setEditingId(null);
  }, [applyMutation, editDraft, map]);

  const confirmDelete = useCallback((node: MarkdownMindmapNode) => {
    if (node.kind === "root") return;
    const summary = bodySummaryText(node, labels);
    const branchCount = node.children.filter(isMindmapStructureNode).length;
    const detail = [branchCount ? labels.childBranchCount(branchCount) : "", summary].filter(Boolean).join("，");
    if (!window.confirm(labels.deleteConfirm(node.text, detail))) return;
    applyMutation(deleteMindmapBranch(map, node.id));
  }, [applyMutation, labels, map]);

  const selectTopic = (node: MarkdownMindmapNode) => {
    if (relationSourceId) {
      if (relationSourceId === node.id) {
        setRelationSourceId(null);
        setMessage(null);
        return;
      }
      if (!uniqueMindmapHeadingTarget(map, node.id)) {
        setMessage(labels.relationTargetUnavailable);
        return;
      }
      const result = addMindmapRelationship(map, relationSourceId, node.id);
      if (applyMutation(result)) setRelationSourceId(null);
      return;
    }
    setSelectedId(node.id);
    const ancestors = new Set<string>();
    let parent = node.parentId;
    while (parent) { ancestors.add(parent); parent = map.nodeById.get(parent)?.parentId ?? null; }
    if ([...ancestors].some(id => collapsed.has(id))) {
      pendingRevealRef.current = node.id;
      setCollapsed(current => new Set([...current].filter(id => !ancestors.has(id))));
      setExpansionLevel("custom");
    } else {
      const placed = layout.nodeById.get(node.id);
      if (placed) revealCanvasNode(placed, true);
    }
    stageRef.current?.focus();
  };

  const zoomAroundCenter = useCallback((factor: number) => {
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;
    setCanvasView((current) => {
      const zoom = clamp(current.zoom * factor, MIN_ZOOM, MAX_ZOOM);
      const worldX = (centerX - current.x) / current.zoom;
      const worldY = (centerY - current.y) / current.zoom;
      return { x: centerX - worldX * zoom, y: centerY - worldY * zoom, zoom };
    }, true);
  }, []);

  const finishStagePan = useCallback((pointerId?: number) => {
    const pan = panRef.current;
    if (!pan || (pointerId !== undefined && pan.pointerId !== pointerId)) return;
    panRef.current = null;
    stopCanvasMotion();
    setIsPanning(false);
    const stage = stageRef.current;
    if (stage?.hasPointerCapture(pan.pointerId)) stage.releasePointerCapture(pan.pointerId);
  }, [stopCanvasMotion]);

  useEffect(() => {
    const onBlur = () => finishStagePan();
    const onVisibilityChange = () => { if (document.hidden) finishStagePan(); };
    const preventPanSelection = (event: Event) => {
      if (!panRef.current) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibilityChange);
    document.addEventListener("selectstart", preventPanSelection, true);
    document.addEventListener("dragstart", preventPanSelection, true);
    return () => {
      finishStagePan();
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      document.removeEventListener("selectstart", preventPanSelection, true);
      document.removeEventListener("dragstart", preventPanSelection, true);
    };
  }, [activeNote.id, finishStagePan]);

  const handleStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button, input, textarea, select, .mindmap-node")) return;
    if (panRef.current) return;
    // Blank-space panning owns this gesture; code selection and node dragging keep their own pointer paths.
    event.preventDefault();
    const stage = event.currentTarget;
    stage.focus({ preventScroll: true });
    const selection = stage.ownerDocument.getSelection();
    if (selection && (stage.contains(selection.anchorNode) || stage.contains(selection.focusNode))) {
      selection.removeAllRanges();
    }
    const current = stopCanvasMotion();
    event.currentTarget.setPointerCapture(event.pointerId);
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: current.x,
      originY: current.y,
    };
    setIsPanning(true);
  };

  const handleStagePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    if (!event.currentTarget.hasPointerCapture(event.pointerId)
      || (event.pointerType === "mouse" && !(event.buttons & 1))) {
      finishStagePan(event.pointerId);
      return;
    }
    moveCanvasView({ ...readCanvasView(),
      x: pan.originX + event.clientX - pan.startX,
      y: pan.originY + event.clientY - pan.startY,
    });
  };

  const endStagePan = (event: ReactPointerEvent<HTMLDivElement>) => {
    finishStagePan(event.pointerId);
  };

  const revealCanvasNode = (item: (typeof layout.nodes)[number], animate = false) => {
    const stage = stageRef.current;
    if (!stage) return;
    setCanvasView((current) => {
      const margin = 32;
      const left = current.x + item.x * current.zoom;
      const top = current.y + item.y * current.zoom;
      const right = left + item.width * current.zoom;
      const bottom = top + item.height * current.zoom;
      const deltaX = left < margin ? margin - left : right > stage.clientWidth - margin ? stage.clientWidth - margin - right : 0;
      const deltaY = top < margin ? margin - top : bottom > stage.clientHeight - margin ? stage.clientHeight - margin - bottom : 0;
      return deltaX || deltaY ? { ...current, x: current.x + deltaX, y: current.y + deltaY } : current;
    }, animate);
  };
  useEffect(() => {
    const id = pendingRevealRef.current;
    const placed = id && layout.nodeById.get(id);
    if (placed) { pendingRevealRef.current = null; revealCanvasNode(placed); }
  }, [layout]);

  const handleCanvasKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("input, textarea, select")) return;
    if (event.key === "Escape" && panRef.current) {
      event.preventDefault();
      finishStagePan();
      return;
    }
    if (event.key === "Escape" && relationSourceId) {
      event.preventDefault();
      setRelationSourceId(null);
      setMessage(null);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && (event.key.toLowerCase() === "z" || event.key.toLowerCase() === "y")) {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey || event.key.toLowerCase() === "y") editorApi?.redo();
      else editorApi?.undo();
      return;
    }
    if ((event.target as HTMLElement).closest(".mindmap-code-preview, button")) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const next = nearestNodeInDirection(layout, selectedNode.id, event.key);
      if (next) {
        setSelectedId(next.node.id);
        revealCanvasNode(next);
      }
      return;
    }
    if (event.key === "F2") {
      event.preventDefault();
      beginInlineEdit(selectedNode);
      return;
    }
    if (event.key === " " && (layout.nodeById.get(selectedNode.id)?.node.children.length ?? 0) > 0) {
      event.preventDefault();
      toggleBranch(selectedNode.id);
      return;
    }
    if (event.key === "Enter" && !selectedIsStructure) {
      event.preventDefault();
      beginInlineEdit(selectedNode);
    } else if (event.key === "Tab" && selectedIsStructure) {
      event.preventDefault();
      if (event.shiftKey) applyMutation(outdentMindmapNode(map, selectedNode.id), "select");
      else applyMutation(addMindmapChild(map, selectedNode.id, labels.newNode), "edit");
    } else if (event.key === "Enter" && selectedIsStructure) {
      event.preventDefault();
      applyMutation(selectedNode.kind === "root"
        ? addMindmapChild(map, selectedNode.id, labels.newNode)
        : addMindmapSibling(map, selectedNode.id, labels.newNode), "edit");
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      confirmDelete(selectedNode);
    }
  };

  const runExport = async (format: MindmapExportFormat) => {
    if (exportPendingRef.current) return;
    exportPendingRef.current = true; setExporting(true); setMessage(null);
    try {
      const baseName = exportBaseName(activeNote);
      const root = exportScope === "branch" ? layout.nodeById.get(selectedId)?.node ?? projection.root : projection.root;
      const exportMap = root === projection.root ? map : { ...map, root: map.nodeById.get(root.id)! };
      const exportLayout = layoutMarkdownMindmap({ ...root, parentId: null }, layoutMode, exportScope === "visible" ? collapsed : new Set(), false, { full: true, collapsed: exportScope === "visible" ? collapsedCodes : undefined });
      const visibleRoot = (node: MarkdownMindmapNode): MarkdownMindmapNode => ({ ...node, children: collapsed.has(node.id) ? [] : node.children.map(visibleRoot) });
      const imageMap = format === "xmind" ? await onBuildExportImageMap() : {};
      let blob: Blob;
      if (format === "xmind") {
        const archive = await buildXmindArchive(exportMap, baseName, imageMap, exportScope === "visible" ? visibleRoot(root) : root);
        blob = new Blob([archive], { type: "application/octet-stream" });
      } else {
        await document.fonts.ready;
        const svg = exportedMindmapSvg(exportLayout, map, theme, format !== "pdf" && transparentExport);
        if (format === "svg") blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
        else {
          const canvas = await rasterizeMindmap(svg, format === "pdf" ? 2 : exportScale);
          blob = format === "png" ? await canvasPng(canvas) : await mindmapPdf(canvas, pdfTiled);
        }
      }
      if (await saveMindmapExport(blob, `${baseName}-mindmap.${format}`, format)) setMessage(labels.exportSuccess);
    } catch (error) {
      setMessage(`${labels.exportFailed}: ${error instanceof Error ? error.message : String(error)}`);
    } finally { exportPendingRef.current = false; setExporting(false); }
  };

  const anchoredLayoutRef = useRef({ noteId: activeNote.id, layout, map, layoutMode, selectedId });
  useLayoutEffect(() => {
    const previous = anchoredLayoutRef.current;
    if (previous.noteId === activeNote.id && previous.layoutMode === layoutMode && previous.layout !== layout) {
      const mappedId = previous.map.markdown !== map.markdown
        ? mapMindmapNodeIds(previous.map, map).get(previous.selectedId) : selectedId;
      const before = previous.layout.nodeById.get(previous.selectedId);
      const after = mappedId ? layout.nodeById.get(mappedId) : null;
      if (before && after) setCanvasView(current => ({ ...current, x: current.x + (before.x - after.x) * current.zoom, y: current.y + (before.y - after.y) * current.zoom }));
    }
    anchoredLayoutRef.current = { noteId: activeNote.id, layout, map, layoutMode, selectedId };
  }, [activeNote.id, layout, layoutMode, map, selectedId]);

  useEffect(() => {
    viewCache.set(activeNote.id, { map, selectedId, collapsed, collapsedCodes, view: canvasView, layoutMode, expansionLevel });
    if (viewCache.size > 8) viewCache.delete(viewCache.keys().next().value!);
  }, [activeNote.id, map, selectedId, collapsed, collapsedCodes, canvasView, layoutMode, expansionLevel]);
  const cacheStateRef = useRef({ noteId: activeNote.id, map, selectedId, collapsed, collapsedCodes, layoutMode, expansionLevel });
  cacheStateRef.current = { noteId: activeNote.id, map, selectedId, collapsed, collapsedCodes, layoutMode, expansionLevel };
  useEffect(() => () => {
    const { noteId, ...state } = cacheStateRef.current;
    viewCache.set(noteId, { ...state, view: readCanvasView() });
  }, [readCanvasView]);


  const applyExpansionLevel = (level: Exclude<MindmapExpansionLevel, "custom">) => {
    stopCanvasMotion();
    const next = collapseMindmapToLevel(projection.root, level);
    const visibleId = visibleMindmapSelection(map, next, selectedId);
    setPreferredExpansionLevel(level);
    setExpansionLevel(level);
    setCollapsed(next);
    setSelectedId(visibleId);
    pendingRevealRef.current = visibleId;
  };
  const toggleBranch = (id: string) => {
    stopCanvasMotion();
    const next = new Set(collapsed);
    if (next.has(id)) next.delete(id); else next.add(id);
    const visibleId = visibleMindmapSelection(map, next, selectedId);
    setCollapsed(next);
    setExpansionLevel("custom");
    setSelectedId(visibleId);
    pendingRevealRef.current = visibleId;
  };

  const structuralActionDisabled = !selectedIsStructure;
  const rootActionDisabled = structuralActionDisabled || selectedNode.kind === "root";
  const relationSourceEligible = selectedNode.kind === "heading"
    || (selectedNode.kind === "root" && selectedNode.rootSource?.kind === "heading");
  const selectedRelationships = relationships.filter((relation) => relation.fromId === selectedNode.id || relation.toId === selectedNode.id);

  return (
    <section className={`mindmap-workbench mindmap-theme-${theme}`} aria-label={labels.aria} style={{ "--mindmap-theme-root": THEME_COLORS[theme].root, "--mindmap-theme-line": THEME_COLORS[theme].line, "--mindmap-ink": THEME_COLORS[theme].ink, "--mindmap-details-width": `${detailsWidth}px` } as CSSProperties}>
      <header className="mindmap-toolbar">
        <select className="mindmap-layout-select" aria-label={labels.layout} value={layoutMode} onChange={event => setLayoutMode(event.currentTarget.value as MindmapLayoutMode)}>
          <option value="timeline">{labels.timelineLayout}</option><option value="right">{labels.rightLayout}</option><option value="balanced">{labels.balancedLayout}</option>
        </select>
        <label className="mindmap-expansion-control" title={labels.levelHint}>
          <span>{labels.nodeLevel}</span>
          <select aria-label={labels.nodeLevel} value={expansionLevel} onChange={event => {
            const value = event.currentTarget.value;
            if (value === "all" || value === "1" || value === "2" || value === "3") applyExpansionLevel(value === "all" ? "all" : Number(value) as 1 | 2 | 3);
          }}>
            <option value="1">{labels.levelOne}</option><option value="2">{labels.levelTwo}</option><option value="3">{labels.levelThree}</option><option value="all">{labels.allLevels}</option>
            {expansionLevel === "custom" ? <option value="custom">{labels.customLevels}</option> : null}
          </select>
        </label>
        <select className="mindmap-theme-select" aria-label={labels.theme} value={theme} onChange={event => setTheme(event.currentTarget.value as MindmapTheme)}>
          <option value="sage">{labels.sageTheme}</option><option value="ocean">{labels.oceanTheme}</option><option value="clay">{labels.clayTheme}</option>
        </select>
        <div className="mindmap-toolbar-group mindmap-node-toolbar" role="group" aria-label={labels.nodeActions}>
          <span className="mindmap-selection-label" title={selectedNode.text}>{selectedNode.text}</span>
          <button type="button" title={labels.editNode} aria-label={labels.editNode} onClick={() => beginInlineEdit(selectedNode)}><Pencil size={14} /></button>
          <button
            type="button"
            title={labels.openInEditor}
            aria-label={labels.openInEditor}
            onClick={() => {
              onViewModeChange("rich");
              window.setTimeout(() => editorApi?.revealRange(selectedNode.lineFrom, selectedNode.lineTo), 0);
            }}
          ><FileText size={14} /></button>
          <button type="button" disabled={structuralActionDisabled} title={labels.addChild} aria-label={labels.addChild} onClick={() => applyMutation(addMindmapChild(map, selectedNode.id, labels.newNode), "edit")}><Plus size={14} /></button>
          <button type="button" disabled={rootActionDisabled} title={labels.addSibling} aria-label={labels.addSibling} onClick={() => applyMutation(addMindmapSibling(map, selectedNode.id, labels.newNode), "edit")}><Minus size={14} /></button>
          <details className="mindmap-actions-menu"><summary title={labels.more} aria-label={labels.more}><MoreHorizontal size={15} /></summary><div className="mindmap-menu-items" onClick={event => { if ((event.target as HTMLElement).closest("button:not(:disabled)")) event.currentTarget.closest("details")?.removeAttribute("open"); }}>
          <button type="button" disabled={rootActionDisabled} title={labels.moveUp} aria-label={labels.moveUp} onClick={() => applyMutation(moveMindmapNodeUp(map, selectedNode.id), "select")}><ArrowUp size={14} /></button>
          <button type="button" disabled={rootActionDisabled} title={labels.moveDown} aria-label={labels.moveDown} onClick={() => applyMutation(moveMindmapNodeDown(map, selectedNode.id), "select")}><ArrowDown size={14} /></button>
          <button type="button" disabled={rootActionDisabled} title={labels.indent} aria-label={labels.indent} onClick={() => applyMutation(indentMindmapNode(map, selectedNode.id), "select")}><ArrowRight size={14} /></button>
          <button type="button" disabled={rootActionDisabled} title={labels.outdent} aria-label={labels.outdent} onClick={() => applyMutation(outdentMindmapNode(map, selectedNode.id), "select")}><ArrowLeft size={14} /></button>
          <button type="button" disabled={selectedNode.kind === "root"} className="mindmap-toolbar-danger" title={labels.deleteBranch} aria-label={labels.deleteBranch} onClick={() => confirmDelete(selectedNode)}><Trash2 size={14} /></button>
          <button
            type="button"
            disabled={!relationSourceEligible && !relationSourceId}
            className={cx(relationSourceId && "active")}
            title={relationSourceId ? labels.cancelRelation : labels.relation}
            aria-label={relationSourceId ? labels.cancelRelation : labels.relation}
            onClick={() => {
              setRelationSourceId(relationSourceId ? null : selectedNode.id);
              setMessage(relationSourceId ? null : labels.relationPickTarget);
            }}
          ><Link2 size={14} /></button>
          </div></details>
        </div>
        <div className="mindmap-toolbar-group" role="group" aria-label={labels.history}>
          <button type="button" title={labels.undo} onClick={() => editorApi?.undo()}><Undo2 size={14} /></button>
          <button type="button" title={labels.redo} onClick={() => editorApi?.redo()}><Redo2 size={14} /></button>
        </div>
        <div className="mindmap-toolbar-group" role="group" aria-label={labels.zoom}>
          <button type="button" title={labels.zoomOut} onClick={() => zoomAroundCenter(0.88)}><ZoomOut size={14} /></button>
          <button type="button" title={labels.actualSize} onClick={() => { const stage = stageRef.current; const item = layout.nodeById.get(selectedId); if (stage && item) setCanvasView({ zoom: 1, x: stage.clientWidth / 2 - item.x - item.width / 2, y: stage.clientHeight / 2 - item.y - item.height / 2 }, true); }}>{Math.round(canvasView.zoom * 100)}%</button>
          <button type="button" title={labels.zoomIn} onClick={() => zoomAroundCenter(1.14)}><ZoomIn size={14} /></button>
          <button type="button" title={labels.fit} onClick={() => fitCanvas()}><Focus size={14} /></button>
          <button type="button" title={labels.focusSelected} onClick={() => { const item = layout.nodeById.get(selectedId); if (item) revealCanvasNode(item, true); }}><LocateFixed size={14} /></button>
        </div>
        <div className="mindmap-toolbar-group" role="group" aria-label={labels.details}>
          <button type="button" className={cx(detailsOpen && "active")} title={detailsOpen ? labels.hideDetails : labels.showDetails} onClick={() => setDetailsOpen((current) => !current)}>{labels.details}</button>
        </div>
        {projection.codeIds.size ? <div className="mindmap-toolbar-group mindmap-code-actions" role="group" aria-label={labels.content}>
          <button type="button" aria-expanded={!hasCollapsedCodes} title={hasCollapsedCodes ? labels.expandAllDetails : labels.collapseAllDetails}
            onClick={() => setAllCodesCollapsed(!hasCollapsedCodes)}>{hasCollapsedCodes ? <ChevronDown size={14} /> : <ChevronRight size={14} />}<span>{hasCollapsedCodes ? labels.expandAllDetails : labels.collapseAllDetails}</span></button>
        </div> : null}
        <details className="mindmap-export-menu">
          <summary><Download size={14} />{exporting ? labels.exporting : labels.export}</summary>
          <div className="mindmap-export-options">
            <label>{labels.exportScope}<select value={exportScope} onChange={event => setExportScope(event.currentTarget.value as typeof exportScope)}><option value="full">{labels.exportFull}</option><option value="visible">{labels.exportVisible}</option><option value="branch">{labels.exportBranch}</option></select></label>
            <label>{labels.exportScale}<select value={exportScale} onChange={event => setExportScale(Number(event.currentTarget.value))}><option value={1}>1×</option><option value={2}>2×</option><option value={3}>3×</option></select></label>
            <label><span>{labels.transparent}</span><input type="checkbox" checked={transparentExport} onChange={event => setTransparentExport(event.currentTarget.checked)} /></label>
            <label>{labels.pdfPages}<select value={pdfTiled ? "tiled" : "single"} onChange={event => setPdfTiled(event.currentTarget.value === "tiled")}><option value="single">{labels.pdfSingle}</option><option value="tiled">{labels.pdfTiled}</option></select></label>
            <div className="mindmap-export-formats">{(["svg", "png", "pdf", "xmind"] as const).map(format => <button key={format} type="button" disabled={exporting} onClick={() => void runExport(format)}>{format === "xmind" ? "XMind" : format.toUpperCase()}</button>)}</div>
          </div>
        </details>
      </header>

      <div className={cx("mindmap-main", detailsOpen && "details-open")}>
        <div
          ref={stageRef}
          className={cx("mindmap-stage", isPanning && "panning", relationSourceId && "relation-picking")}
          tabIndex={0}
          onKeyDown={handleCanvasKeyDown}
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={endStagePan}
          onPointerCancel={endStagePan}
          onLostPointerCapture={endStagePan}
          onDragOver={event => {
            if (!draggedId) return;
            event.preventDefault();
            const now = performance.now();
            if (now - dragPanTimeRef.current < 40) return;
            const rect = event.currentTarget.getBoundingClientRect();
            const dx = event.clientX < rect.left + 48 ? 22 : event.clientX > rect.right - 48 ? -22 : 0;
            const dy = event.clientY < rect.top + 48 ? 22 : event.clientY > rect.bottom - 48 ? -22 : 0;
            if (dx || dy) { dragPanTimeRef.current = now; const current = readCanvasView(); moveCanvasView({ ...current, x: current.x + dx, y: current.y + dy }); }
          }}
          onDrop={() => { setDraggedId(null); setDropTarget(null); }}
        >
          <div
            ref={worldRef}
            className="mindmap-world"
            style={{ transform: viewportTransform(canvasView) }}
          >
            <svg className="mindmap-edges" aria-hidden="true">
              {layout.edges.map((edge) => <path key={edge.id} d={mindmapEdgePath(edge)} />)}
              {visibleRelationships.map((relation, index) => {
                return <g key={`${relation.fromId}-${relation.toId}-${index}`}><path className="mindmap-relation-path" d={relation.path} /><text className="mindmap-relation-label" x={relation.labelX} y={relation.labelY} textAnchor="middle">{relation.label}</text></g>;
              })}
              {summaries.map((summary) => (
                <g key={summary.id} className="mindmap-summary-path">
                  <path d={summary.path} />
                  <text x={summary.textX} y={(summary.top + summary.bottom) / 2} textAnchor={summary.left ? "end" : "start"}>{summary.label}</text>
                </g>
              ))}
            </svg>
          {layout.nodes.map((item) => {
            const node = item.node;
            const selected = node.id === selectedNode.id;
            const editing = editingId === node.id;
            const structure = isMindmapStructureNode(node);
            const hasChildren = node.children.length > 0;
            return (
              <article
                data-node-id={node.id}
                aria-label={node.text}
                key={node.id}
                className={cx(
                  "mindmap-node",
                  item.axis && "mindmap-node-axis",
                  node.codePreview && "mindmap-node-with-code",
                  `mindmap-node-${node.kind}`,
                  !structure && "mindmap-node-content",
                  selected && "selected",
                  editing && "editing",
                  dropTarget?.id === node.id && draggedId !== node.id && `drop-${dropTarget.position}`,
                )}
                style={{
                  "--mindmap-node-zoom": 1,
                  "--mindmap-title-height": `${(item.topic?.titleHeight ?? item.height)}px`,
                  "--mindmap-header-height": `${((item.topic?.titleHeight ?? item.height) - (item.topic?.padding ?? 10) * 2)}px`,
                  "--mindmap-topic-font": `${(item.topic?.fontSize ?? 14)}px`,
                  "--mindmap-topic-line": `${(item.topic?.lineHeight ?? 21)}px`,
                  padding: `${(item.topic?.padding ?? 10)}px`,
                  fontFamily: MINDMAP_FONT,
                  left: item.x,
                  top: item.y,
                  width: item.width,
                  height: item.height,
                } as CSSProperties}
                draggable={!editing && !relationSourceId && structure && node.kind !== "root" && codePointerId !== node.id}
                onClick={(event) => {
                  event.stopPropagation();
                  if (!(event.target as HTMLElement).closest("button, input, textarea, a")) selectTopic(node);
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  if ((event.target as HTMLElement).closest("button, input, textarea")) return;
                  beginInlineEdit(node);
                }}
                onDragStart={(event) => {
                  if (!structure || node.kind === "root") {
                    event.preventDefault();
                    return;
                  }
                  stopCanvasMotion();
                  setDraggedId(node.id);
                  setSelectedId(node.id);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", node.id);
                }}
                onDragEnd={() => {
                  stopCanvasMotion();
                  setDraggedId(null);
                  setDropTarget(null);
                }}
                onDragOver={(event) => {
                  if (!structure || !draggedId || draggedId === node.id) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  const position = dropPositionForNode(event, map.nodeById.get(draggedId), node);
                  setDropTarget((current) => current?.id === node.id && current.position === position
                    ? current : { id: node.id, position });
                }}
                onDragLeave={(event) => {
                  if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
                  setDropTarget((current) => current?.id === node.id ? null : current);
                }}
                onDrop={(event) => {
                  if (!structure) return;
                  event.preventDefault();
                  const sourceId = draggedId || event.dataTransfer.getData("text/plain");
                  const position = dropPositionForNode(event, map.nodeById.get(sourceId), node);
                  setDraggedId(null);
                  setDropTarget(null);
                  if (!sourceId || sourceId === node.id) return;
                  const result = position === "before" ? moveMindmapNodeBefore(map, sourceId, node.id)
                    : position === "after" ? moveMindmapNodeAfter(map, sourceId, node.id)
                      : moveMindmapNodeAsChild(map, sourceId, node.id);
                  applyMutation(result, "select");
                }}
              >
                {structure ? (
                  <>
                    {node.taskChecked !== null && node.taskChecked !== undefined ? (
                      <button
                        type="button"
                        className={cx("mindmap-task-toggle", node.taskChecked && "checked")}
                        aria-label={node.taskChecked ? labels.markIncomplete : labels.markComplete}
                        onClick={(event) => {
                          event.stopPropagation();
                          applyMutation(toggleMindmapTask(map, node.id));
                        }}
                      >
                        {node.taskChecked ? "✓" : ""}
                      </button>
                    ) : null}
                    <div className="mindmap-node-copy">
                      {editing ? (
                        <input
                          autoFocus
                          value={editDraft}
                          aria-label={labels.nodeTitle}
                          onChange={(event) => setEditDraft(event.currentTarget.value)}
                          onBlur={() => commitInlineEdit(node)}
                          onKeyDown={(event) => {
                            event.stopPropagation();
                            if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                            if (event.key === "Enter") event.currentTarget.blur();
                            if (event.key === "Escape") cancelInlineEdit(node);
                          }}
                        />
                      ) : <strong>{(item.topic?.lines ?? [node.text]).map((line, index) => <span key={index}>{line}</span>)}</strong>}
                      {node.codePreview && item.topic?.code ? <MindmapCodeControls
                        code={node.codePreview} collapsed={item.topic.code.collapsed} labels={labels}
                        onToggle={() => {
                          anchoredLayoutRef.current.selectedId = node.id;
                          setSelectedId(node.id);
                          setCollapsedCodes(current => {
                            const next = new Set(current);
                            if (next.has(node.codePreview!.id)) next.delete(node.codePreview!.id);
                            else next.add(node.codePreview!.id);
                            return next;
                          });
                        }}
                        onEdit={() => {
                          onViewModeChange("rich");
                          window.setTimeout(() => editorApi?.revealRange(node.codePreview!.from), 0);
                        }} onMessage={setMessage} /> : null}
                      {projection.contentByTopic.get(node.id)?.some(content => content.id !== node.codePreview?.id) ? <button type="button" className="mindmap-content-count" title={labels.details} onClick={() => { setSelectedId(node.id); setDetailsOpen(true); }}><FileText size={12} /></button> : null}
                    </div>
                    {hasChildren ? (
                      <button
                        type="button"
                        className="mindmap-collapse-toggle"
                        title={collapsed.has(node.id) ? labels.expand : labels.collapse}
                        aria-label={collapsed.has(node.id) ? labels.expand : labels.collapse}
                        aria-expanded={!collapsed.has(node.id)}
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleBranch(node.id);
                        }}
                      >
                        {collapsed.has(node.id) ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                        <span>{node.children.length}</span>
                      </button>
                    ) : null}
                    {node.codePreview && item.topic?.code && !item.topic.code.collapsed ? <MindmapCodePreview
                      code={node.codePreview} labels={labels} height={item.topic.code.height}
                      onPointerPresence={inside => setCodePointerId(inside ? node.id : null)} onMessage={setMessage} /> : null}
                  </>
                ) : null}
              </article>
            );
          })}
          </div>
        </div>
        {detailsOpen ? (
          <aside className="mindmap-details" aria-label={labels.details}>
            <div className="mindmap-details-resizer" role="separator" aria-orientation="vertical" aria-label={labels.details} tabIndex={0}
              onKeyDown={event => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); setDetailsWidth(current => clamp(current + (event.key === "ArrowLeft" ? 16 : -16), 240, 480)); } }}
              onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); }}
              onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) { const rect = event.currentTarget.parentElement?.parentElement?.getBoundingClientRect(); if (rect) setDetailsWidth(clamp(rect.right - event.clientX, 240, Math.min(480, rect.width * .65))); } }} />
            <div className="mindmap-details-heading">
              <span>{labels.details}</span>
              <strong title={selectedNode.text}>{selectedNode.text}</strong>
            </div>
            {(selectedNode.kind === "root" || selectedNode.kind === "heading") ? (
              <div className="mindmap-detail-section">
                <label htmlFor="mindmap-summary-input">{labels.summary}</label>
                <div className="mindmap-summary-editor">
                  <input
                    id="mindmap-summary-input"
                    value={summaryDraft}
                    placeholder={labels.summaryPlaceholder}
                    onChange={(event) => setSummaryDraft(event.currentTarget.value)}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                      if (event.key === "Enter" && summaryDraft !== (mindmapSummary(selectedNode) ?? "")) {
                        applyMutation(setMindmapSummary(map, selectedNode.id, summaryDraft));
                      }
                      if (event.key === "Escape") setSummaryDraft(mindmapSummary(selectedNode) ?? "");
                    }}
                  />
                  <button type="button" disabled={summaryDraft === (mindmapSummary(selectedNode) ?? "")} onClick={() => applyMutation(setMindmapSummary(map, selectedNode.id, summaryDraft))}>{labels.saveSummary}</button>
                </div>
              </div>
            ) : null}
            {selectedRelationships.length ? (
              <div className="mindmap-detail-section">
                <span className="mindmap-detail-label">{labels.relatedTopics}</span>
                <div className="mindmap-related-list">
                  {selectedRelationships.map((relation, index) => {
                    const otherId = relation.fromId === selectedNode.id ? relation.toId : relation.fromId;
                    const other = map.nodeById.get(otherId);
                    return other ? (
                      <span key={`${otherId}-${index}`} className="mindmap-related-item">
                        <button type="button" onClick={() => selectTopic(other)}>{other.text}</button>
                        <button type="button" title={labels.removeRelation} aria-label={`${labels.removeRelation}: ${other.text}`} onClick={() => applyMutation(removeMindmapRelationship(map, relation.from, relation.to))}><Trash2 size={12} /></button>
                      </span>
                    ) : null;
                  })}
                </div>
              </div>
            ) : null}
            <div className="mindmap-detail-section mindmap-detail-content">
              <span className="mindmap-detail-label">{labels.content}</span>
              {selectedContent.length ? selectedContent.map((content) => (
                <article key={content.id} className="mindmap-detail-block">
                  <div className="mindmap-detail-block-heading">
                    <span>{labels.contentKind[content.kind as keyof typeof labels.contentKind]}</span>
                    <button type="button" onClick={() => beginInlineEdit(content)}>{labels.editNode}</button>
                  </div>
                  {editingId === content.id ? (
                    <textarea
                      className="mindmap-detail-editor"
                      autoFocus
                      value={editDraft}
                      aria-label={labels.bodyMarkdown}
                      spellCheck={content.kind !== "code" && content.kind !== "table"}
                      onChange={(event) => setEditDraft(event.currentTarget.value)}
                      onBlur={() => commitInlineEdit(content)}
                      onKeyDown={(event) => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") event.currentTarget.blur();
                        if (event.key === "Escape") cancelInlineEdit(content);
                      }}
                    />
                  ) : (
                    <div className="mindmap-node-body" onClick={event => {
                      const anchor = (event.target as HTMLElement).closest("a");
                      if (!anchor) return;
                      event.preventDefault();
                      const href = anchor.getAttribute("href") ?? "";
                      const target = map.nodes.find(node => { const id = xmindMetadata(node.bodyMarkdown)?.id; return id && href === `#${xmindTopicAnchor(id)}`; });
                      if (target) selectTopic(target);
                      else onOpenLink(href);
                    }} dangerouslySetInnerHTML={{ __html: contentHtmlById.get(content.id) ?? "" }} />
                  )}
                </article>
              )) : <p className="mindmap-detail-empty">{labels.noBody}</p>}
            </div>
          </aside>
        ) : null}
      </div>
      {message ? <p className="mindmap-message" role="status">{message}</p> : null}
    </section>
  );
}
