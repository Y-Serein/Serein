import { lazy, Suspense, useState, type RefObject } from "react";
import type { AppLanguage, appText } from "../../app/i18n";
import type { DocumentViewMode } from "../../app/types";
import type { MarkdownTextBufferEditorApi } from "../../components/MarkdownTextBufferEditor";
import { EditorHost, type EditorHostProps } from "./EditorHost";

const MarkdownMindmapView = lazy(() => import("../mindmap/MarkdownMindmapView").then((module) => ({
  default: module.MarkdownMindmapView,
})));

type TextBundle = (typeof appText)[AppLanguage];

type EditorWorkspaceProps = Omit<EditorHostProps, "onApiChange"> & {
  t: TextBundle;
  hasActiveDocument: boolean;
  editorSurfaceRef: RefObject<HTMLElement>;
  viewMode: DocumentViewMode;
  onViewModeChange: (mode: DocumentViewMode) => void;
  onBuildExportImageMap: () => Promise<Record<string, string>>;
  onApiChange?: (api: MarkdownTextBufferEditorApi | null) => void;
};

export function EditorWorkspace({
  t,
  activeNote,
  hasActiveDocument,
  editorMode,
  theme,
  command,
  editorSurfaceRef,
  viewMode,
  onViewModeChange,
  onBuildExportImageMap,
  onApiChange,
  onMarkdownChange,
  onNotice,
  onOpenLink,
  onCreateWikiLink,
  onImportImages,
  imagePreviewMap,
  editorTabSize,
  editorScrollMode,
  showImageSourceOnFocus,
  normalizeWindowsImagePaths,
  showFrontmatterTagRow,
}: EditorWorkspaceProps) {
  const [editorApi, setEditorApi] = useState<MarkdownTextBufferEditorApi | null>(null);

  return (
    <main className={viewMode === "mindmap" ? "editor-column mindmap-active" : "editor-column"}>
      <section ref={editorSurfaceRef} className="editor-surface editor-buffer-surface" aria-label={t.aria.markdownEditor}>
        {!hasActiveDocument ? (
          <div className="editor-empty-state">{t.editor.emptyHint}</div>
        ) : (
          <EditorHost
            t={t}
            activeNote={activeNote}
            editorMode={editorMode}
            theme={theme}
            command={command}
            onMarkdownChange={onMarkdownChange}
            onNotice={onNotice}
            onOpenLink={onOpenLink}
            onCreateWikiLink={onCreateWikiLink}
            onImportImages={onImportImages}
            imagePreviewMap={imagePreviewMap}
            editorScrollMode={editorScrollMode}
            editorTabSize={editorTabSize}
            showImageSourceOnFocus={showImageSourceOnFocus}
            normalizeWindowsImagePaths={normalizeWindowsImagePaths}
            showFrontmatterTagRow={showFrontmatterTagRow}
            onApiChange={api => { setEditorApi(api); onApiChange?.(api); }}
          />
        )}
      </section>
      {hasActiveDocument && viewMode === "mindmap" ? (
        <Suspense fallback={<div className="editor-loading">{t.aria.loadingRichEditor}</div>}>
          <MarkdownMindmapView
            t={t}
            activeNote={activeNote}
            editorApi={editorApi}
            imagePreviewMap={imagePreviewMap}
            onViewModeChange={onViewModeChange}
            onOpenLink={onOpenLink}
            onBuildExportImageMap={onBuildExportImageMap}
          />
        </Suspense>
      ) : null}
    </main>
  );
}
