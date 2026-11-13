import { lazy, Suspense } from "react";
import type { EditorCommandSignal, Note } from "../../domain/model";
import type { EditorMode, ThemeStyle } from "../../app/types";
import type { AppLanguage, appText } from "../../app/i18n";
import type { MarkdownTextBufferEditorApi } from "../../components/MarkdownTextBufferEditor";

const MarkdownTextBufferEditor = lazy(() => import("../../components/MarkdownTextBufferEditor").then((module) => ({
  default: module.MarkdownTextBufferEditor,
})));

type TextBundle = (typeof appText)[AppLanguage];

export type EditorHostProps = {
  t: TextBundle;
  activeNote: Note;
  editorMode: EditorMode;
  theme: ThemeStyle;
  command: EditorCommandSignal | null;
  onMarkdownChange: (markdown: string) => void;
  onOpenLink: (href: string) => boolean;
  onCreateWikiLink: (target: string) => Promise<string | null>;
  onImportImages: (files: File[]) => Promise<Array<{ src: string; alt: string }>>;
  imagePreviewMap: Record<string, string>;
  editorTabSize: number;
  editorScrollMode: "direct" | "standard" | "soft";
  showImageSourceOnFocus: boolean;
  normalizeWindowsImagePaths: boolean;
  showFrontmatterTagRow: boolean;
  onApiChange?: (api: MarkdownTextBufferEditorApi | null) => void;
  onNotice?: (message: string) => void;
};

export function EditorHost(props: EditorHostProps) {
  return (
    <Suspense fallback={<div className="editor-loading">{props.t.aria.loadingRichEditor}</div>}>
      <MarkdownTextBufferEditor
        t={props.t}
        activeNote={props.activeNote}
        editorMode={props.editorMode}
        theme={props.theme}
        command={props.command}
        onChange={props.onMarkdownChange}
        onOpenLink={props.onOpenLink}
        onCreateWikiLink={props.onCreateWikiLink}
        onImportImages={props.onImportImages}
        imagePreviewMap={props.imagePreviewMap}
        editorScrollMode={props.editorScrollMode}
        editorTabSize={props.editorTabSize}
        showImageSourceOnFocus={props.showImageSourceOnFocus}
        normalizeWindowsImagePaths={props.normalizeWindowsImagePaths}
        showFrontmatterTagRow={props.showFrontmatterTagRow}
        onApiChange={props.onApiChange}
        onNotice={props.onNotice}
      />
    </Suspense>
  );
}
