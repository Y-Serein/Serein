import { useEffect, useRef, useState } from "react";
import type { Note } from "../../domain/model";
import type { MarkdownTextBufferEditorApi } from "../../components/MarkdownTextBufferEditor";
import { splitYamlFrontmatter, splitYamlPropertyValue, yamlFrontmatterPropertyChange, yamlListValueFromInput } from "../../shared/markdown";

type PropertyKey = "tags" | "aliases" | "status";
type PendingProperty = { key: PropertyKey; value: string; noteId: string };
type PropertyDraft = { noteId: string; topKey: "aliases" | "status"; top: string; tags: string; initialTop: string; initialTags: string; focus: PropertyKey };
type Props = {
  note: Note;
  english: boolean;
  readEditor: () => { noteId: string; api: MarkdownTextBufferEditorApi | null };
};

export function DocumentPropertiesPopover({ note, english, readEditor }: Props) {
  const currentNote = useRef(note.id);
  currentNote.current = note.id;
  const [pending, setPending] = useState<Partial<Record<PropertyKey, PendingProperty>>>({});
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  const [draft, setDraft] = useState<PropertyDraft | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelClick = () => {
    if (clickTimer.current !== null) clearTimeout(clickTimer.current);
    clickTimer.current = null;
  };
  useEffect(() => cancelClick, [note.id]);
  const value = (markdown: string, key: PropertyKey) => splitYamlFrontmatter(markdown)?.properties.find(item => item.key.toLowerCase() === key)?.value.trim() ?? "";
  const tags = splitYamlPropertyValue(value(note.markdown, "tags")).join(", ");
  const aliases = splitYamlPropertyValue(value(note.markdown, "aliases")).join(", ");
  const status = value(note.markdown, "status");
  const isActive = status.toLowerCase() === "active";
  const updatePending = (key: PropertyKey, item?: PendingProperty) => {
    const next = { ...pendingRef.current };
    if (item) next[key] = item; else delete next[key];
    pendingRef.current = next;
    setPending(next);
  };
  const commit = (key: PropertyKey, input: string, owner = note.id) => {
    const editor = readEditor();
    if (owner !== currentNote.current || owner !== editor.noteId) return;
    const snapshot = editor.api?.getSnapshot();
    if (!snapshot || snapshot.noteId !== owner) { updatePending(key, { key, value: input, noteId: owner }); return; }
    const sourceValue = value(snapshot.markdown, key);
    const displayed = key === "status" ? sourceValue : splitYamlPropertyValue(sourceValue).join(", ");
    if (input.trim() === displayed) { updatePending(key); return; }
    const source = snapshot.markdown;
    const nextValue = key === "status" ? input.trim() : yamlListValueFromInput(input);
    const newline = source.includes("\r\n") ? "\r\n" : "\n";
    const start = source.startsWith("\uFEFF") ? 1 : 0;
    const change = splitYamlFrontmatter(source)
      ? yamlFrontmatterPropertyChange(source, key, nextValue)
      : nextValue ? { from: start, to: start, insert: `---${newline}${key}: ${nextValue}${newline}---${newline}` } : null;
    if (!change) { updatePending(key); return; }
    const applied = editor.api!.applyChanges({ noteId: owner, baseMarkdown: snapshot.markdown, changes: [change], userEvent: "input.frontmatter" });
    updatePending(key, applied ? undefined : { key, value: input, noteId: owner });
  };
  const toggle = () => {
    const editor = readEditor();
    const snapshot = editor.api?.getSnapshot();
    // Read the live buffer so rapid clicks do not reuse the last React render.
    const current = pendingRef.current.status?.value ?? (snapshot?.noteId === note.id ? value(snapshot.markdown, "status") : status);
    commit("status", current.toLowerCase() === "active" ? "inactive" : "active");
  };
  const title = aliases || note.title || (english ? "Untitled" : "未命名");
  const subtitle = tags || (english ? "No tags" : "无标签");
  const beginEditing = (key: PropertyKey) => {
    cancelClick();
    const snapshot = readEditor().api?.getSnapshot();
    const source = snapshot?.noteId === note.id ? snapshot.markdown : note.markdown;
    const topKey = key === "status" ? "status" : "aliases";
    const top = pendingRef.current[topKey]?.value ?? (topKey === "status" ? value(source, "status") : splitYamlPropertyValue(value(source, "aliases")).join(", ") || title);
    const nextTags = pendingRef.current.tags?.value ?? splitYamlPropertyValue(value(source, "tags")).join(", ");
    const next = { noteId: note.id, topKey, top, tags: nextTags, initialTop: top, initialTags: nextTags, focus: key } satisfies PropertyDraft;
    draftRef.current = next; setDraft(next);
  };
  const finishEditing = (save: boolean) => {
    const current = draftRef.current;
    if (!current) return;
    draftRef.current = null; setDraft(null);
    if (!save) return;
    if (current.top !== current.initialTop) commit(current.topKey, current.top, current.noteId);
    if (current.tags !== current.initialTags) commit("tags", current.tags, current.noteId);
  };
  const editField = (key: "top" | "tags", label: string) => <input className="document-property-input" aria-label={label}
    value={draft![key]} autoFocus={key === "tags" ? draft!.focus === "tags" : draft!.focus !== "tags"}
    onFocus={event => event.currentTarget.select()}
    onChange={event => {
      const next = { ...draftRef.current!, [key]: event.currentTarget.value };
      draftRef.current = next; setDraft(next);
    }} onKeyDown={event => {
      if (event.nativeEvent.isComposing || (event.key !== "Enter" && event.key !== "Escape")) return;
      event.preventDefault(); event.stopPropagation(); finishEditing(event.key === "Enter");
    }} />;
  return <div className="document-properties-inline" data-active={isActive}>
    {draft ? <div className="document-properties-edit" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) finishEditing(true);
    }}>
      {editField("top", draft.topKey === "status" ? (english ? "Status" : "状态") : (english ? "Aliases" : "别名"))}
      {editField("tags", english ? "Tags" : "标签")}
    </div> : <button type="button" className="document-properties-toggle" aria-pressed={isActive}
      aria-label={english ? `Toggle document status: ${title}` : `切换文档状态：${title}`}
      title={english ? "Click to toggle · Double-click or F2 to edit · Right-click to edit status" : "单击切换 · 双击或 F2 编辑 · 右键编辑状态"}
      onClick={event => {
        cancelClick();
        // Keyboard activation is immediate. Pointer clicks wait for the native
        // double-click pair so entering edit mode does not write status/history.
        if (event.detail === 0) toggle();
        else if (event.detail === 1) clickTimer.current = setTimeout(() => { clickTimer.current = null; toggle(); }, 500);
      }}
      onDoubleClick={event => {
        event.preventDefault(); beginEditing((event.target as HTMLElement).closest(".document-properties-tags") ? "tags" : "aliases");
      }}
      onContextMenu={event => { event.preventDefault(); beginEditing("status"); }}
      onKeyDown={event => {
        if (event.key !== "F2") return;
        event.preventDefault(); beginEditing(event.shiftKey ? "status" : "aliases");
      }}>
      <span className="document-properties-name">{title}</span>
      <span className="document-properties-tags">{subtitle}</span>
    </button>}
    {Object.keys(pending).length ? <div className="document-properties-error" role="alert">
      <span>{english ? "Properties were not applied. Your input is kept." : "属性尚未写入，已保留本次输入。"}</span>
      <button type="button" onClick={() => Object.values(pendingRef.current).forEach(item => { if (item) commit(item.key, item.value, item.noteId); })}>{english ? "Retry" : "重试"}</button>
    </div> : null}
  </div>;
}
