import { ChevronDown, ChevronRight, Copy, Pencil } from "lucide-react";
import type { AppLanguage, appText } from "../../app/i18n";
import { writeDesktopClipboardText } from "../../services/clipboard";
import type { MindmapCodePreview as CodePreview } from "./codePreview";

type CodeLabels = (typeof appText)[AppLanguage]["editor"]["mindmap"];
const copyCode = async (text: string, labels: CodeLabels, onMessage: (message: string) => void) =>
  onMessage(!text ? labels.emptyCode : await writeDesktopClipboardText(text) ? labels.codeCopied : labels.codeCopyFailed);

export function MindmapCodeControls({ code, collapsed, labels, onToggle, onEdit, onMessage }: {
  code: CodePreview; collapsed: boolean; labels: CodeLabels;
  onToggle: () => void; onEdit: () => void; onMessage: (message: string) => void;
}) {
  return <div className="mindmap-code-heading" onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
    <button type="button" className="mindmap-code-toggle" aria-expanded={!collapsed}
      aria-label={collapsed ? labels.expandCode : labels.collapseCode} onClick={onToggle}>
      {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
      <span title={code.language || labels.plainCode}>{code.language || labels.plainCode}</span>
      <span className="mindmap-code-lines">{code.text ? code.text.split(/\r?\n/).length : 0} {labels.codeLines}</span>
    </button>
    {!code.closed ? <span className="mindmap-code-unclosed" title={labels.unclosedCode}>!</span> : null}
    <button type="button" aria-label={labels.editCode} title={labels.editCode} onClick={onEdit}><Pencil size={12} /></button>
    <button type="button" aria-label={labels.copyCode} title={labels.copyCode} onClick={() => void copyCode(code.text, labels, onMessage)}><Copy size={12} /></button>
  </div>;
}

export function MindmapCodePreview({ code, labels, height, onMessage, onPointerPresence }: {
  code: CodePreview; labels: CodeLabels;
  height: number; onMessage: (message: string) => void; onPointerPresence: (inside: boolean) => void;
}) {
  return <div className="mindmap-code-preview" draggable={false}
    onPointerEnter={() => onPointerPresence(true)} onPointerLeave={() => onPointerPresence(false)}
    onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
    onDragStart={event => { event.preventDefault(); event.stopPropagation(); }}
    onWheel={event => { if (!event.ctrlKey && !event.metaKey) event.stopPropagation(); }}>
    <pre tabIndex={0} aria-label={code.closed ? labels.contentKind.code : labels.unclosedCode}
      style={{ height }} onCopy={event => {
        const selection = window.getSelection();
        if (!selection?.rangeCount || !event.currentTarget.contains(selection.anchorNode) || !event.currentTarget.contains(selection.focusNode)) return;
        event.preventDefault(); void copyCode(selection.toString(), labels, onMessage);
      }} onKeyDown={event => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
          event.preventDefault();
          const range = document.createRange(); range.selectNodeContents(event.currentTarget.querySelector("code")!);
          const selection = window.getSelection(); selection?.removeAllRanges(); selection?.addRange(range);
        }
      }}><code>{code.text}</code></pre>
  </div>;
}
