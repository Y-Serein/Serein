import type {ReactNode} from "react";
import {
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Search,
  Settings,
} from "lucide-react";
import { IconButton, PopoverMenu, cx } from "../../shared/ui";

type WorkspaceRibbonProps = {
  taskControl?: ReactNode;
  sidebarVisible: boolean;
  rightPanelVisible: boolean;
  graphOpen: boolean;
  labels: {
    aria: string;
    more: string;
    hideLeftSidebar: string;
    showLeftSidebar: string;
    openVault: string;
    quickOpen: string;
    search: string;
    graph: string;
    closeGraph: string;
    hideKnowledgePanel: string;
    showKnowledgePanel: string;
    newNote: string;
    commandPalette: string;
    settings: string;
  };
  onToggleSidebar: () => void;
  onToggleRightPanel: () => void;
  onCreateNote: () => void;
  onOpenVault: () => void;
  onOpenQuickOpen: () => void;
  onOpenCommandPalette: () => void;
  onOpenSettings: () => void;
  onOpenGraphPanel: () => void;
  onOpenSearchPanel: () => void;
};

export function WorkspaceRibbon({
  taskControl,
  sidebarVisible,
  rightPanelVisible,
  graphOpen,
  labels,
  onToggleSidebar,
  onToggleRightPanel,
  onCreateNote,
  onOpenVault,
  onOpenQuickOpen,
  onOpenCommandPalette,
  onOpenSettings,
  onOpenGraphPanel,
  onOpenSearchPanel,
}: WorkspaceRibbonProps) {
  return (
    <nav className="workspace-ribbon" aria-label={labels.aria}>
      <div className="ribbon-group">
        <IconButton
          className={cx("ribbon-button", sidebarVisible && "active")}
          aria-pressed={sidebarVisible}
          icon={sidebarVisible ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
          label={sidebarVisible ? labels.hideLeftSidebar : labels.showLeftSidebar}
          onClick={onToggleSidebar}
        />

        <IconButton
          className="ribbon-button"
          icon={<Search size={18} />}
          label={labels.search}
          onClick={() => onOpenSearchPanel()}
        />

        <IconButton
          className={cx("ribbon-button", rightPanelVisible && "active")}
          aria-pressed={rightPanelVisible}
          icon={rightPanelVisible ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
          label={rightPanelVisible ? labels.hideKnowledgePanel : labels.showKnowledgePanel}
          onClick={onToggleRightPanel}
        />
      </div>

      <div className="ribbon-group bottom">
        {taskControl}
        <PopoverMenu label={labels.more} side="top" trigger={<MoreHorizontal size={18} />}>
          {close => <>{[
            [labels.openVault, onOpenVault], [labels.quickOpen, onOpenQuickOpen],
            [graphOpen ? labels.closeGraph : labels.graph, onOpenGraphPanel], [labels.commandPalette, onOpenCommandPalette],
          ].map(([label, action]) => <button key={label as string} type="button" role="menuitem" onClick={() => { (action as () => void)(); close(); }}>{label as string}</button>)}</>}
        </PopoverMenu>
        <IconButton
          className="ribbon-button new-note-fab"
          icon={<Plus size={18} />}
          label={labels.newNote}
          onClick={onCreateNote}
        />

        <IconButton
          className="ribbon-button"
          icon={<Settings size={18} />}
          label={labels.settings}
          onClick={onOpenSettings}
        />
      </div>
    </nav>
  );
}
