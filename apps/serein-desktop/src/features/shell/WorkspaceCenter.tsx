import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { FileText, GitBranch, Code2, PanelRight, X } from "lucide-react";
import type { DocumentViewMode } from "../../app/types";
import { pathFileName } from "../../shared/markdown";
import { IconButton, cx } from "../../shared/ui";

type WorkspaceCenterProps = {
  title: string;
  viewMode: DocumentViewMode;
  modeLabels: Record<DocumentViewMode, string>;
  onModeChange: (mode: DocumentViewMode) => void;
  documentProperties: ReactNode;
  filePath: string | null;
  dirty: boolean;
  children: ReactNode;
  graphOpen: boolean;
  graphWidth: number;
  activeView: "markdown" | "graph";
  graphTitle: string;
  graphChildren: ReactNode;
  editorStatus: ReactNode;
  onViewChange: (view: "markdown" | "graph") => void;
  onClose: () => void;
  onCloseGraph: () => void;
  onGraphResizePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onFileContextMenu?: (event: ReactMouseEvent<HTMLElement>) => void;
};

function activateTabOnKeyboard(event: ReactKeyboardEvent<HTMLElement>, action: () => void) {
  if (event.target !== event.currentTarget || (event.key !== "Enter" && event.key !== " ")) return;
  event.preventDefault();
  action();
}

export function WorkspaceCenter({
  title,
  viewMode,
  modeLabels,
  onModeChange,
  documentProperties,
  filePath,
  dirty,
  children,
  graphOpen,
  graphWidth,
  activeView,
  graphTitle,
  graphChildren,
  editorStatus,
  onViewChange,
  onClose,
  onCloseGraph,
  onGraphResizePointerDown,
  onFileContextMenu,
}: WorkspaceCenterProps) {
  const nextMode: DocumentViewMode = viewMode === "rich" ? "plain" : viewMode === "plain" ? "mindmap" : "rich";
  const modeControl = <div className="editor-mode-control"><IconButton className="editor-mode-button"
    icon={viewMode === "rich" ? <PanelRight size={16} /> : viewMode === "plain" ? <Code2 size={16} /> : <GitBranch size={16} />}
    label={`${modeLabels[viewMode]} → ${modeLabels[nextMode]}`} onClick={() => onModeChange(nextMode)} /></div>;
  if (graphOpen) {
    return (
      <section
        className={cx("workspace-center", "split", activeView === "graph" ? "active-graph" : "active-markdown")}
        aria-label="Workspace editor"
        style={{ "--center-graph-width": `${graphWidth}px` } as CSSProperties}
      >
        <header className="workspace-compact-switcher" role="tablist" aria-label="Workspace views">
          <div
            role="tab"
            aria-selected={activeView === "markdown"}
            tabIndex={0}
            className={cx("workspace-tab", activeView === "markdown" && "active")}
            title={filePath ?? title}
            onClick={() => onViewChange("markdown")}
            onKeyDown={(event) => activateTabOnKeyboard(event, () => onViewChange("markdown"))}
            onContextMenu={onFileContextMenu}
          >
            <FileText size={14} aria-hidden="true" />
            <span>{filePath ? pathFileName(filePath) : title}</span>
            {dirty ? <i aria-label="Unsaved changes" /> : null}
            <IconButton
              icon={<X size={13} />}
              label="Close tab"
              onClick={(event) => {
                event.stopPropagation();
                onClose();
              }}
            />
          </div>
          <div
            role="tab"
            aria-selected={activeView === "graph"}
            tabIndex={0}
            className={cx("workspace-tab", activeView === "graph" && "active")}
            title={graphTitle}
            onClick={() => onViewChange("graph")}
            onKeyDown={(event) => activateTabOnKeyboard(event, () => onViewChange("graph"))}
          >
            <GitBranch size={14} aria-hidden="true" />
            <span>{graphTitle}</span>
            <IconButton
              icon={<X size={13} />}
              label="Close graph"
              onClick={(event) => {
                event.stopPropagation();
                onCloseGraph();
              }}
            />
          </div>
            <div className="workspace-header-properties">{documentProperties}</div>
      </header>
        <div className="workspace-pane markdown-pane">
          <header className="workspace-tabbar" role="tablist" aria-label="Document view">
            <div
              role="tab"
              aria-selected={activeView === "markdown"}
              tabIndex={0}
              className={cx("workspace-tab", activeView === "markdown" && "active")}
              title={filePath ?? title}
              onClick={() => onViewChange("markdown")}
              onKeyDown={(event) => activateTabOnKeyboard(event, () => onViewChange("markdown"))}
              onContextMenu={onFileContextMenu}
            >
              <FileText size={14} aria-hidden="true" />
              <span>{filePath ? pathFileName(filePath) : title}</span>
              {dirty ? <i aria-label="Unsaved changes" /> : null}
              <IconButton
                icon={<X size={13} />}
                label="Close tab"
                onClick={(event) => {
                  event.stopPropagation();
                  onClose();
                }}
              />
            </div>
            <div className="workspace-header-properties">{documentProperties}</div>
          </header>
          <div className="workspace-leaf markdown-leaf">
            {children}
            {modeControl}
            {editorStatus}
          </div>
        </div>
        <div
          className="center-graph-resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize graph view"
          onPointerDown={onGraphResizePointerDown}
        />
        <div className="workspace-pane graph-pane">
          <header className="workspace-tabbar" role="tablist" aria-label="Graph view">
            <div
              role="tab"
              aria-selected={activeView === "graph"}
              tabIndex={0}
              className={cx("workspace-tab", activeView === "graph" && "active")}
              title={graphTitle}
              onClick={() => onViewChange("graph")}
              onKeyDown={(event) => activateTabOnKeyboard(event, () => onViewChange("graph"))}
            >
              <GitBranch size={14} aria-hidden="true" />
              <span>{graphTitle}</span>
              <IconButton
                icon={<X size={13} />}
                label="Close graph"
                onClick={(event) => {
                  event.stopPropagation();
                  onCloseGraph();
                }}
              />
            </div>
          </header>
          <div className="workspace-leaf graph-leaf">{graphChildren}</div>
        </div>
      </section>
    );
  }

  return (
    <section className="workspace-center" aria-label="Workspace editor">
      <header className="workspace-tabbar" role="tablist" aria-label="Document view">
        <div
          role="tab"
          aria-selected={activeView === "markdown"}
          tabIndex={0}
          className={cx("workspace-tab", activeView === "markdown" && "active")}
          title={filePath ?? title}
          onClick={() => onViewChange("markdown")}
          onKeyDown={(event) => activateTabOnKeyboard(event, () => onViewChange("markdown"))}
          onContextMenu={onFileContextMenu}
        >
          <FileText size={14} aria-hidden="true" />
          <span>{filePath ? pathFileName(filePath) : title}</span>
          {dirty ? <i aria-label="Unsaved changes" /> : null}
          <IconButton
            icon={<X size={13} />}
            label="Close tab"
            onClick={(event) => {
              event.stopPropagation();
              onClose();
            }}
          />
        </div>
        <div className="workspace-header-properties">{documentProperties}</div>
      </header>
      <div className="workspace-leaf markdown-leaf">
        {children}
        {modeControl}
        {editorStatus}
      </div>
    </section>
  );
}
