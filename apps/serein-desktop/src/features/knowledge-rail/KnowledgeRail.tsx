import { useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { Pin, PinOff, ChevronDown } from "lucide-react";
import type { KnowledgePanelTab, VaultIndexStatus } from "../../app/store/appStore";
import type { AppLanguage, appText } from "../../app/i18n";
import type { Note } from "../../domain/model";
import type { VaultBacklink, VaultIndex, VaultIndexedFile, VaultLink, VaultUnlinkedMention } from "../../vault";
import type { LocalGraph } from "../../vault";
import { createGlobalGraph, listVaultTags } from "../../vault";
import { normalizeFilePath } from "../../shared/markdown";
import { Button, SegmentedTabs, PopoverMenu, cx } from "../../shared/ui";
import { BacklinksPanel } from "./panels/BacklinksPanel";
import { GraphPanel } from "./panels/GraphPanel";
import { OutgoingLinksPanel } from "./panels/OutgoingLinksPanel";
import { PropertiesPanel } from "./panels/PropertiesPanel";
import { TagsPanel } from "./panels/TagsPanel";

type TextBundle = (typeof appText)[AppLanguage];

type KnowledgeRailProps = {
  t: TextBundle;
  mode: "docked" | "floating";
  tab: KnowledgePanelTab;
  vaultMode: boolean;
  vaultIndex: VaultIndex | null;
  vaultIndexStatus: VaultIndexStatus;
  vaultIndexError: string | null;
  activeNote: Note;
  activeIndexedFile: VaultIndexedFile | null | undefined;
  activeBacklinks: VaultBacklink[];
  activeOutgoingLinks: VaultLink[];
  activeResolvedLinks: VaultLink[];
  activeUnresolvedLinks: VaultLink[];
  activeUnlinkedMentions: VaultUnlinkedMention[];
  localGraph: LocalGraph;
  tagFeaturesEnabled: boolean;
  floatingPanelPosition?: { x: number; y: number };
  onTabChange: (tab: KnowledgePanelTab) => void;
  onToggleFloating: () => void;
  onFloatingPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onGraphNodeClick: (path: string) => void;
  onSourceLocationClick: (path: string, line: number, text?: string | null) => void;
  onCreateUnresolvedLink: (link: VaultLink) => void;
  onOpenAmbiguousLink: (link: VaultLink) => void;
};

export function KnowledgeRail({
  t,
  mode,
  tab,
  vaultMode,
  vaultIndex,
  vaultIndexStatus,
  vaultIndexError,
  activeNote,
  activeIndexedFile,
  activeBacklinks,
  activeOutgoingLinks,
  activeResolvedLinks,
  activeUnresolvedLinks,
  activeUnlinkedMentions,
  localGraph,
  tagFeaturesEnabled,
  floatingPanelPosition,
  onTabChange,
  onToggleFloating,
  onFloatingPointerDown,
  onGraphNodeClick,
  onSourceLocationClick,
  onCreateUnresolvedLink,
  onOpenAmbiguousLink,
}: KnowledgeRailProps) {
  const panelRef = useRef<HTMLElement>(null);
  const [compactTabs, setCompactTabs] = useState(true);
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const observer = new ResizeObserver(entries => setCompactTabs(entries[0].contentRect.width < 420));
    observer.observe(panel); return () => observer.disconnect();
  }, []);
  const tabs = [
    { id: "backlinks" as const, label: t.knowledge.backlinks },
    { id: "outgoing" as const, label: t.knowledge.outgoing },
    { id: "properties" as const, label: t.knowledge.properties },
    { id: "graph" as const, label: t.knowledge.graph },
    ...(tagFeaturesEnabled ? [{ id: "tags" as const, label: t.knowledge.tags }] : []),
  ];
  const [graphTag, setGraphTag] = useState("");
  const [graphIsolatedOnly, setGraphIsolatedOnly] = useState(false);
  const [graphShowUnresolved, setGraphShowUnresolved] = useState(true);
  const tags = useMemo(() => (
    tagFeaturesEnabled ? listVaultTags(vaultIndex, activeIndexedFile) : []
  ), [activeIndexedFile, tagFeaturesEnabled, vaultIndex]);
  const globalGraph = useMemo(() => createGlobalGraph(vaultIndex, {
    tag: tagFeaturesEnabled ? graphTag || null : null,
    isolatedOnly: graphIsolatedOnly,
    showUnresolved: graphShowUnresolved,
  }), [graphIsolatedOnly, graphShowUnresolved, graphTag, tagFeaturesEnabled, vaultIndex]);
  useEffect(() => {
    if (tagFeaturesEnabled) return;
    if (graphTag) setGraphTag("");
    if (tab === "tags") onTabChange("backlinks");
  }, [graphTag, onTabChange, tab, tagFeaturesEnabled]);
  const indexMessages = [
    vaultIndexStatus === "indexing" ? t.knowledge.indexing : null,
    vaultIndexStatus === "error" ? vaultIndexError : null,
    vaultIndex?.truncated ? t.knowledge.indexPartial : null,
    vaultIndex?.skippedFiles ? t.knowledge.skippedFiles(vaultIndex.skippedFiles) : null,
  ].filter((message): message is string => Boolean(message));
  const currentPath = activeNote.filePath ? normalizeFilePath(activeNote.filePath) : null;
  const backlinkCount = activeBacklinks.length;
  const outgoingCount = activeResolvedLinks.length;
  const panel = (
    <section ref={panelRef} className={cx("knowledge-panel", mode)}>
      {mode === "floating" ? (
        <div
          className="floating-panel-titlebar"
          onPointerDown={onFloatingPointerDown}
          onDoubleClick={onToggleFloating}
        >
          <strong>{t.knowledge.title}</strong>
          <Button variant="ghost" icon={<Pin size={14} />} onClick={onToggleFloating}>{t.knowledge.dock}</Button>
        </div>
      ) : null}

      {compactTabs ? <div className="knowledge-view-picker">
        <PopoverMenu label={t.knowledge.tabsAria} trigger={<><span>{tabs.find(item => item.id === tab)?.label}</span><ChevronDown size={13} /></>}>
          {close => <>{tabs.map(item => <button key={item.id} type="button" role="menuitemradio" aria-checked={tab === item.id}
            onClick={() => { onTabChange(item.id); close(); }}><span>{item.label}</span><span aria-hidden="true">{tab === item.id ? '✓' : ''}</span></button>)}</>}
        </PopoverMenu>
      </div> : <SegmentedTabs className="knowledge-tabs" label={t.knowledge.tabsAria} value={tab} items={tabs} onChange={onTabChange} />}
      <div className="knowledge-toolbar">
        <div className="knowledge-summary" aria-label={t.knowledge.relationshipSummary(backlinkCount, outgoingCount)}>
          <span>{backlinkCount}</span>
          <small>{t.knowledge.backlinks}</small>
          <span>{outgoingCount}</span>
          <small>{t.knowledge.outgoing}</small>
        </div>
        {mode !== "floating" ? <Button
          className="panel-mode-button"
          variant="ghost"
          icon={<PinOff size={14} />}
          onClick={onToggleFloating}
        >
          {t.knowledge.float}
        </Button> : null}
      </div>

      {vaultMode && indexMessages.length ? (
        <div className="index-status" role={vaultIndexStatus === "error" ? "alert" : "status"}>
          {indexMessages.map((message) => <span key={message}>{message}</span>)}
        </div>
      ) : null}

      {tab === "backlinks" ? (
        <BacklinksPanel
          t={t}
          vaultMode={vaultMode}
          activeBacklinks={activeBacklinks}
          activeUnlinkedMentions={activeUnlinkedMentions}
          onSourceLocationClick={onSourceLocationClick}
        />
      ) : null}

      {tab === "outgoing" ? (
        <OutgoingLinksPanel
          t={t}
          vaultMode={vaultMode}
          activeResolvedLinks={activeResolvedLinks}
          activeUnresolvedLinks={activeUnresolvedLinks}
          onGraphNodeClick={onGraphNodeClick}
          onCreateUnresolvedLink={onCreateUnresolvedLink}
          onOpenAmbiguousLink={onOpenAmbiguousLink}
        />
      ) : null}

      {tab === "properties" ? (
        <PropertiesPanel
          t={t}
          markdown={activeNote.markdown}
          activeIndexedFile={activeIndexedFile}
        />
      ) : null}

      {tab === "graph" ? (
        <GraphPanel
          t={t}
          vaultMode={vaultMode}
          vaultIndexStatus={vaultIndexStatus}
          currentPath={currentPath}
          graphTag={graphTag}
          graphIsolatedOnly={graphIsolatedOnly}
          graphShowUnresolved={graphShowUnresolved}
          tagFeaturesEnabled={tagFeaturesEnabled}
          tags={tags}
          globalGraph={globalGraph}
          localGraph={localGraph}
          onGraphTagChange={setGraphTag}
          onGraphIsolatedOnlyChange={setGraphIsolatedOnly}
          onGraphShowUnresolvedChange={setGraphShowUnresolved}
          onGraphNodeClick={onGraphNodeClick}
        />
      ) : null}

      {tagFeaturesEnabled && tab === "tags" ? (
        <TagsPanel
          t={t}
          tags={tags}
          selectedTag={graphTag}
          onSelectTag={(nextTag) => {
            setGraphTag(nextTag);
            onTabChange("graph");
          }}
        />
      ) : null}

      <footer className="note-metadata">
        <details>
          <summary title={activeNote.filePath ?? ""}>{activeNote.fileName ?? t.knowledge.unsavedNote}</summary>
          <div className="note-details">
            <span>{activeNote.filePath ?? t.knowledge.unsavedNote}</span>
            <span>{activeNote.fileExt ? `.${activeNote.fileExt}` : "Markdown"}</span>
            <span>{activeResolvedLinks.length}/{activeOutgoingLinks.length} {t.knowledge.links}</span>
            {tagFeaturesEnabled && activeIndexedFile?.tags.length ? <span>{activeIndexedFile.tags.map(tag => `#${tag}`).join(', ')}</span> : null}
            {!activeIndexedFile ? <span>{t.knowledge.currentFileNotIndexed}</span> : null}
          </div>
        </details>
      </footer>
    </section>
  );

  if (mode === "floating") {
    return (
      <aside
        className="floating-knowledge-panel"
        aria-label={t.aria.floatingKnowledgePanel}
        style={{
          "--floating-panel-x": `${floatingPanelPosition?.x ?? 920}px`,
          "--floating-panel-y": `${floatingPanelPosition?.y ?? 112}px`,
        } as CSSProperties}
      >
        {panel}
      </aside>
    );
  }

  return <aside className="right-rail" aria-label={t.aria.knowledgePanels}>{panel}</aside>;
}
