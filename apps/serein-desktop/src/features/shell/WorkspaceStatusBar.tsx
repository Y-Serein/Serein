import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronUp } from "lucide-react";
import type { DocumentViewMode } from "../../app/types";

type WorkspaceEditorStatusBarProps = {
  editorMode: DocumentViewMode;
  modeLabel: string;
  english: boolean;
  characters: number;
  words: number;
  lines: number;
};

export function WorkspaceEditorStatusBar({ editorMode, english, characters, words, lines }: WorkspaceEditorStatusBarProps) {
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [instant, setInstant] = useState(false);
  const panelId = useId();
  const label = english ? "Document statistics" : "文档统计";
  useLayoutEffect(() => { if (panelRef.current) panelRef.current.inert = !open; }, [open]);
  useEffect(() => { setOpen(false); }, [editorMode]);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target)) {
        setInstant(false);
        setOpen(false);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.stopPropagation();
      setInstant(true);
      setOpen(false);
      if (ref.current?.contains(document.activeElement)) triggerRef.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return <div className="workspace-editor-status" data-mode={editorMode}>
    <div ref={ref} className="document-statistics" data-open={open} data-instant={instant} onBlur={(event) => {
      if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) {
        setInstant(true);
        setOpen(false);
      }
    }}>
      <button ref={triggerRef} type="button" className="document-statistics-trigger" aria-label={label} title={label}
        aria-expanded={open} aria-controls={panelId} onClick={(event) => {
          setInstant(event.detail === 0);
          setOpen((current) => !current);
        }}>
        <span>{characters.toLocaleString()}{english ? " characters" : " 字"}</span>
        <ChevronUp size={12} aria-hidden="true" />
      </button>
      <div ref={panelRef} id={panelId} role="region" aria-label={label} aria-hidden={!open} className="document-statistics-panel">
        <strong>{english ? "Document statistics" : "文档统计"}</strong>
        <dl>
          <dt title={english ? "Letters and numbers, excluding code" : "正文中的文字和数字，不含代码"}>{english ? "Text characters" : "正文字数"}</dt><dd>{characters.toLocaleString()}</dd>
          <dt title={english ? "Language-aware word segmentation" : "按语言分词统计，不等于汉字数"}>{english ? "Words" : "分词数"}</dt><dd>{words.toLocaleString()}</dd>
          <dt>{english ? "Source lines" : "源码行数"}</dt><dd>{lines.toLocaleString()}</dd>
          <dt title={english ? "Estimated at 300 text characters per minute" : "按每分钟300个正文字符估算"}>{english ? "Reading time" : "预计阅读"}</dt><dd>{english ? "About " : "约 "}{Math.ceil(characters / 300)}{english ? " min" : " 分钟"}</dd>
        </dl>
      </div>
    </div>
  </div>;
}
