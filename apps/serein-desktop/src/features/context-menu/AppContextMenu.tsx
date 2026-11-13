import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import {
  Bold,
  Clipboard,
  Code2,
  Copy,
  FileText,
  FolderOpen,
  Image,
  Italic,
  Link2,
  List,
  ListOrdered,
  PanelRight,
  Quote,
  RotateCcw,
  Save,
  Scissors,
  Search,
  Settings,
  Table2,
  Trash2,
  Type,
  Undo2,
} from "lucide-react";
import { cx, menuKeyboard } from "../../shared/ui";

export type ContextMenuIcon =
  | "bold"
  | "code"
  | "copy"
  | "cut"
  | "file"
  | "folder"
  | "image"
  | "italic"
  | "link"
  | "list"
  | "orderedList"
  | "panel"
  | "paste"
  | "quote"
  | "redo"
  | "save"
  | "search"
  | "settings"
  | "table"
  | "text"
  | "trash"
  | "undo";

export type AppContextMenuItem = {
  id: string;
  label: string;
  shortcut?: string;
  icon?: ContextMenuIcon;
  disabled?: boolean;
  danger?: boolean;
  separatorBefore?: boolean;
  onSelect: () => void;
};

type AppContextMenuProps = {
  x: number;
  y: number;
  items: AppContextMenuItem[];
  variant?: "default" | "editor";
  submenuLabels?: {
    paragraph: string;
    insert: string;
  };
  onClose: () => void;
};

const iconMap = {
  bold: Bold,
  code: Code2,
  copy: Copy,
  cut: Scissors,
  file: FileText,
  folder: FolderOpen,
  image: Image,
  italic: Italic,
  link: Link2,
  list: List,
  orderedList: ListOrdered,
  panel: PanelRight,
  paste: Clipboard,
  quote: Quote,
  redo: RotateCcw,
  save: Save,
  search: Search,
  settings: Settings,
  table: Table2,
  text: Type,
  trash: Trash2,
  undo: Undo2,
} satisfies Record<ContextMenuIcon, typeof Bold>;

const editorQuickActionIds = new Set(["edit.cut", "edit.copy", "edit.paste"]);


function MenuButton({ item, compact, onClose }: {
  item: AppContextMenuItem;
  compact?: boolean;
  onClose: () => void;
}) {
  const Icon = item.icon ? iconMap[item.icon] : null;
  return (
    <button
      key={item.id}
      type="button"
      role="menuitem"
      title={compact ? item.label : undefined}
      aria-label={compact ? item.label : undefined}
      className={cx(item.separatorBefore && "separated", item.danger && "danger", compact && "compact")}
      disabled={item.disabled}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={() => {
        if (item.disabled) return;
        item.onSelect();
        onClose();
      }}
    >
      <span className="context-menu-icon">{Icon ? <Icon size={14} /> : null}</span>
      {!compact ? <span>{item.label}</span> : null}
      {!compact && item.shortcut ? <kbd>{item.shortcut}</kbd> : null}
    </button>
  );
}

export function AppContextMenu({ x, y, items, variant = "default", submenuLabels, onClose }: AppContextMenuProps) {
  const panel = useRef<HTMLDivElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const [position, setPosition] = useState({ x, y });
  const [submenu, setSubmenu] = useState<"paragraph" | "insert" | null>(null);
  const quickItems = variant === "editor" ? items.filter(item => editorQuickActionIds.has(item.id)) : [];
  const formatItems = variant === "editor" ? items.filter(item => ["format.bold", "format.italic", "format.inlineCode"].includes(item.id)) : [];
  const paragraphItems = variant === "editor" ? items.filter(item => item.id.startsWith("paragraph.") && item.id !== "paragraph.table") : [];
  const insertItems = variant === "editor" ? items.filter(item => ["format.image", "format.link", "paragraph.table"].includes(item.id)) : [];
  const grouped = new Set([...quickItems, ...formatItems, ...paragraphItems, ...insertItems]);
  const listItems = items.filter(item => !grouped.has(item));
  useEffect(() => {
    previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const takeFocus = (event: KeyboardEvent) => {
      if (!panel.current || panel.current.contains(event.target as Node) || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const buttons = panel.current.querySelectorAll<HTMLElement>(':scope > [role="menuitem"], :scope > div > [role="menuitem"]');
      (event.key === "ArrowUp" || event.key === "End" ? buttons[buttons.length - 1] : buttons[0])?.focus();
    };
    document.addEventListener("keydown", takeFocus, true);
    return () => document.removeEventListener("keydown", takeFocus, true);
  }, []);
  useLayoutEffect(() => {
    if (!panel.current) return;
    const rect = { width: panel.current.offsetWidth, height: panel.current.offsetHeight };
    setPosition({ x: Math.max(8, Math.min(x, window.innerWidth - rect.width - 8)), y: Math.max(8, Math.min(y, window.innerHeight - rect.height - 8)) });
  }, [x, y]);
  useLayoutEffect(() => {
    const child = panel.current?.querySelector<HTMLElement>('.context-submenu-panel');
    const parent = child?.parentElement;
    if (!child || !parent) return;
    const top = position.y + parent.offsetTop;
    child.style.top = `${Math.max(8 - top, Math.min(-5, window.innerHeight - top - child.offsetHeight - 8))}px`;
  }, [submenu, position]);
  const close = () => { onClose(); previousFocus.current?.focus({ preventScroll: true }); };
  const renderSubmenu = (id: "paragraph" | "insert", label: string, entries: AppContextMenuItem[]) => entries.length ? (
    <div className="context-menu-submenu" onMouseEnter={() => setSubmenu(id)} onMouseLeave={() => setSubmenu(null)}>
      <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded={submenu === id}
        onClick={() => setSubmenu(value => value === id ? null : id)} onKeyDown={event => {
          if (event.key !== "ArrowRight" && event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault(); setSubmenu(id);
          const button = event.currentTarget;
          requestAnimationFrame(() => button.parentElement?.querySelector<HTMLElement>('[role="menu"] [role="menuitem"]:not([disabled])')?.focus());
        }}><span>{label}</span><span aria-hidden="true">›</span></button>
      {submenu === id ? <div role="menu" className="context-submenu-panel" aria-label={label} onKeyDown={event => {
        if (event.key === "ArrowLeft" || event.key === "Escape") {
          event.preventDefault(); event.stopPropagation(); setSubmenu(null);
          event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(':scope > button')?.focus();
        } else menuKeyboard(event, close);
      }}>{entries.map(item => <MenuButton key={item.id} item={item} onClose={close} />)}</div> : null}
    </div>
  ) : null;
  return <div className="context-menu-layer" onMouseDown={close} onContextMenu={event => event.preventDefault()}>
    <div ref={panel} className={cx("app-context-menu", variant === "editor" && "editor-context-menu")}
      role="menu" style={{ "--context-x": `${position.x}px`, "--context-y": `${position.y}px` } as CSSProperties}
      data-submenu-left={position.x > window.innerWidth / 2}
      onKeyDown={event => menuKeyboard(event, close)}
      onMouseDown={event => { event.preventDefault(); event.stopPropagation(); }} onContextMenu={event => event.preventDefault()}>
      {quickItems.length ? <div className="context-menu-quick-row">{quickItems.map(item => <MenuButton key={item.id} item={item} compact onClose={close} />)}</div> : null}
      {listItems.map(item => <MenuButton key={item.id} item={item} onClose={close} />)}
      {formatItems.length ? <div className="context-menu-tool-grid">{formatItems.map(item => <MenuButton key={item.id} item={item} compact onClose={close} />)}</div> : null}
      {renderSubmenu("paragraph", submenuLabels?.paragraph ?? "Paragraph", paragraphItems)}
      {renderSubmenu("insert", submenuLabels?.insert ?? "Insert", insertItems)}
    </div>
  </div>;
}
