import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  WheelEvent as ReactWheelEvent,
} from "react";
import { ArrowUp, MoreHorizontal, Clock3, FileText, Folder, FolderOpen, RotateCcw, Search, Trash2, Edit3 } from "lucide-react";
import type { LeftPanelTab, VaultIndexStatus } from "../../app/store/appStore";
import type { AppLanguage, appText } from "../../app/i18n";
import type { VaultTreeEntry } from "../../app/types";
import type { Note } from "../../domain/model";
import { findVaultTreeEntry } from "../../explorer/tree";
import { FILE_BROWSER_STORAGE_KEY, fileNameParts, readFileBrowserPreferences, sortedEntries, type FileBrowserPreferences } from "./fileBrowser";
import { extractMarkdownHeadings, normalizeFilePath, parentVaultDir } from "../../shared/markdown";
import type { OutlineItem } from "../../shared/markdown";
import type { VaultIndex, VaultIndexedFile, VaultSearchResult } from "../../vault";
import { searchVaultIndexAsync } from "../../vault";
import { Button, IconButton, SegmentedTabs, PopoverMenu, cx } from "../../shared/ui";

import type { SidebarSession } from "./sidebarSession";

type TextBundle = (typeof appText)[AppLanguage];

type VaultSidebarProps = {
  session: SidebarSession;
  t: TextBundle;
  english?: boolean;
  workspaceControl?: (renderRoot: (name?: string) => ReactNode) => ReactNode;
  tab: LeftPanelTab;
  vaultMode: boolean;
  vaultRoot: string | null;
  vaultTree: VaultTreeEntry | null;
  vaultIndex: VaultIndex | null;
  vaultIndexStatus: VaultIndexStatus;
  activeIndexedFile: VaultIndexedFile | null | undefined;
  vaultError: string | null;
  onRetryVaultRefresh?: () => void;
  vaultRecoveryBlocked: boolean;
  tagFeaturesEnabled: boolean;
  expandedDirs: Set<string>;
  selectedVaultDir: string;
  selectedEntryPath?: string | null;
  activeFilePath: string | null;
  activeNote: Note;
  notes: Note[];
  outline: OutlineItem[];
  searchFocusSignal: number;
  searchFocusQuery: string;
  searchNavigationSignal: number;
  searchNavigationDirection: 1 | -1;
  onTabChange: (tab: LeftPanelTab) => void;
  onDispatchCommand: (commandId: string) => void;
  onOpenMarkdownFile: (path: string, options?: { targetLine?: number | null; targetText?: string | null }) => void;
  onOpenCurrentSourceLocation: (line: number, text?: string | null) => void;
  onVaultError: (message: string | null) => void;
  onRequestVaultIndex: () => void;
  onSearchVaultTags: (query: string) => Promise<VaultSearchResult[]>;
  onVaultDirectoryClick: (entry: VaultTreeEntry) => void;
  onRenameVaultEntry: (entry: VaultTreeEntry) => void;
  onDeleteVaultEntry: (entry: VaultTreeEntry) => void;
  onEntryContextMenu: (entry: VaultTreeEntry, event: ReactMouseEvent<HTMLElement>) => void;
  onClearVaultState: () => void;
  onOutlineClick: (index: number) => void;
  onSelectNote: (noteId: string) => void;
  onReturnToEditor: () => void;
};

const SEARCH_HISTORY_STORAGE_KEY = "serein.sidebar.searchHistory.v1";
const MAX_SEARCH_HISTORY_ITEMS = 20;

function containOutlineWheel(event: ReactWheelEvent<HTMLElement>) {
  if (event.deltaY === 0) return;
  const scroller = event.currentTarget.closest<HTMLElement>(".left-rail-scroll");
  if (!scroller) return;

  const atTop = scroller.scrollTop <= 0;
  const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
  if ((event.deltaY < 0 && atTop) || (event.deltaY > 0 && atBottom)) {
    event.preventDefault();
  }
  event.stopPropagation();
}

function normalizeSearchHistoryItem(query: string) {
  return query.replace(/\r\n?/g, "\n").split("\n").map((line) => line.trim()).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

function readSearchHistory() {
  try {
    const raw = window.localStorage.getItem(SEARCH_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string")
      .map(normalizeSearchHistoryItem)
      .filter(Boolean)
      .slice(0, MAX_SEARCH_HISTORY_ITEMS);
  } catch {
    return [];
  }
}

function writeSearchHistory(items: string[]) {
  try {
    window.localStorage.setItem(SEARCH_HISTORY_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Search history is a convenience feature; storage failures should not block search.
  }
}

function protectTextInputShortcut(event: ReactKeyboardEvent<HTMLInputElement>) {
  if (!(event.ctrlKey || event.metaKey)) return false;
  const key = event.key.toLowerCase();
  if (["a", "c", "x", "v", "z", "y"].includes(key)) {
    event.stopPropagation();
    return true;
  }
  if (key === "f") {
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  return false;
}

function highlightedSearchText(text: string, query: string): ReactNode {
  const needle = normalizeSearchHistoryItem(query);
  if (!needle) return text;

  const lowerText = text.toLocaleLowerCase();
  const lowerNeedle = needle.toLocaleLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let matchIndex = lowerText.indexOf(lowerNeedle, cursor);
  let key = 0;

  while (matchIndex >= 0 && parts.length < 25) {
    if (matchIndex > cursor) parts.push(text.slice(cursor, matchIndex));
    const end = matchIndex + needle.length;
    parts.push(<mark key={`hit-${key}`} className="search-match">{text.slice(matchIndex, end)}</mark>);
    cursor = end;
    key += 1;
    matchIndex = lowerText.indexOf(lowerNeedle, cursor);
  }

  if (!parts.length) return text;
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

type SidebarSearchResult = Omit<VaultSearchResult, "path"> & {
  path: string | null;
  line?: number;
  matchedText?: string;
  resultKey: string;
};

function searchPrefixFromQuery(query: string) {
  const prefix = query.trim()[0] ?? "";
  return ["@", "/", "#", ":", "："].includes(prefix) ? prefix : "";
}

function localSearchSnippet(line: string, matchIndex: number, matchLength: number) {
  const start = Math.max(0, matchIndex - 48);
  const end = Math.min(line.length, matchIndex + matchLength + 72);
  const snippet = line.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "..." : ""}${snippet}${end < line.length ? "..." : ""}`;
}

function searchCurrentDocument(note: Note, query: string, limit = 80): SidebarSearchResult[] {
  const cleanQuery = normalizeSearchHistoryItem(query);
  if (!cleanQuery) return [];

  const lowerQuery = cleanQuery.toLocaleLowerCase();
  const lines = note.markdown.split(/\r?\n/);
  const title = note.title || note.fileName || "Current document";
  const relativePath = note.fileName ?? title;
  const results: SidebarSearchResult[] = [];

  for (let index = 0; index < lines.length && results.length < limit; index += 1) {
    const line = lines[index];
    const matchIndex = line.toLocaleLowerCase().indexOf(lowerQuery);
    if (matchIndex < 0) continue;

    results.push({
      path: note.filePath ?? null,
      relativePath,
      title,
      matchType: "content",
      snippet: localSearchSnippet(line, matchIndex, cleanQuery.length),
      line: index + 1,
      matchedText: line.slice(matchIndex, matchIndex + cleanQuery.length),
      resultKey: `current:${note.id}:${index + 1}:${matchIndex}`,
    });
  }

  return results;
}

function sidebarSearchResultFromVault(result: VaultSearchResult): SidebarSearchResult {
  return {
    ...result,
    resultKey: `${result.path}:${result.line ?? 0}:${result.matchedText ?? result.snippet}`,
  };
}

function VaultEntry({
  entry,
  depth,
  flat = false,
  sort = "original",
  t,
  expandedDirs,
  selectedVaultDir,
  selectedEntryPath,
  activeFilePath,
  onOpenMarkdownFile,
  onVaultError,
  onVaultDirectoryClick,
  onRenameVaultEntry,
  onDeleteVaultEntry,
  onEntryContextMenu,
}: {
  entry: VaultTreeEntry;
  depth: number;
  flat?: boolean;
  sort?: FileBrowserPreferences["sort"];
  t: TextBundle;
  expandedDirs: Set<string>;
  selectedVaultDir: string;
  selectedEntryPath: string | null;
  activeFilePath: string | null;
  onOpenMarkdownFile: (path: string) => void;
  onVaultError: (message: string | null) => void;
  onVaultDirectoryClick: (entry: VaultTreeEntry) => void;
  onRenameVaultEntry: (entry: VaultTreeEntry) => void;
  onDeleteVaultEntry: (entry: VaultTreeEntry) => void;
  onEntryContextMenu: (entry: VaultTreeEntry, event: ReactMouseEvent<HTMLElement>) => void;
}) {
  const isDirectory = entry.kind === "directory";
  const expanded = entry.relativePath === ""
    || (expandedDirs.has(entry.relativePath) && (entry.loaded || entry.loading || entry.children.length > 0));
  const selected = selectedEntryPath !== null
    ? entry.relativePath === selectedEntryPath
    : (isDirectory ? !activeFilePath && entry.relativePath === selectedVaultDir : entry.path === activeFilePath);

  const [nameStart, nameEnd] = fileNameParts(entry.name);
  return (
    <div className="workspace-entry">
      <div
        className={cx(
          "workspace-row",
          entry.kind,
          !isDirectory && selected && "active",
          isDirectory && selected && "selected",
        )}
        style={{ "--tree-depth": depth } as CSSProperties}
        onContextMenu={(event) => onEntryContextMenu(entry, event)}
      >
        <button
          type="button"
          className="workspace-name"
          aria-label={entry.name}
          title={entry.relativePath || entry.name}
          onClick={() => {
            if (isDirectory) {
              onVaultDirectoryClick(entry);
              return;
            }

            try {
              onOpenMarkdownFile(entry.path);
            } catch (error) {
              console.error("Failed to open vault file", error);
              onVaultError(t.errors.openVaultFileFailed);
            }
          }}
        >
          <span className="workspace-disclosure" aria-hidden="true">
            {isDirectory ? (entry.loading ? "..." : (expanded ? <FolderOpen size={14} /> : <Folder size={14} />)) : <FileText size={14} />}
          </span>
          <span className="workspace-label" title={entry.name}><span className="workspace-label-start">{nameStart}</span>{nameEnd && <span className="workspace-label-end">{nameEnd}</span>}</span>
        </button>
        {entry.relativePath ? (
          <div className="workspace-actions">
            <IconButton icon={<Edit3 size={13} />} label={t.prompts.renameAction} onClick={() => onRenameVaultEntry(entry)} />
            <IconButton icon={<Trash2 size={13} />} label={t.prompts.deleteAction} onClick={() => onDeleteVaultEntry(entry)} />
          </div>
        ) : null}
      </div>
      {entry.loadError ? (
        <p className="workspace-entry-note" style={{ "--tree-depth": depth } as CSSProperties}>{entry.loadError}</p>
      ) : null}
      {entry.truncated ? (
        <p className="workspace-entry-note" style={{ "--tree-depth": depth } as CSSProperties}>{t.sidebar.resultLimitReached}</p>
      ) : null}
      {!flat && isDirectory && expanded && entry.children.length ? (
        <div className="workspace-children">
          {sortedEntries(entry.children, sort).map((child) => (
            <VaultEntry
              key={child.path}
              entry={child}
              depth={depth + 1}
              sort={sort}
              t={t}
              expandedDirs={expandedDirs}
              selectedVaultDir={selectedVaultDir}
              selectedEntryPath={selectedEntryPath}
              activeFilePath={activeFilePath}
              onOpenMarkdownFile={onOpenMarkdownFile}
              onVaultError={onVaultError}
              onVaultDirectoryClick={onVaultDirectoryClick}
              onRenameVaultEntry={onRenameVaultEntry}
              onDeleteVaultEntry={onDeleteVaultEntry}
              onEntryContextMenu={onEntryContextMenu}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function VaultSidebar({
  session,
  t,
  english = false,
  workspaceControl,
  tab,
  vaultMode,
  vaultRoot,
  vaultTree,
  vaultIndex,
  vaultIndexStatus,
  activeIndexedFile,
  vaultError,
  onRetryVaultRefresh,
  vaultRecoveryBlocked,
  tagFeaturesEnabled,
  expandedDirs,
  selectedVaultDir,
  selectedEntryPath = null,
  activeFilePath,
  activeNote,
  notes,
  outline,
  searchFocusSignal,
  searchFocusQuery,
  searchNavigationSignal,
  searchNavigationDirection,
  onTabChange,
  onDispatchCommand,
  onOpenMarkdownFile,
  onOpenCurrentSourceLocation,
  onVaultError,
  onRequestVaultIndex,
  onSearchVaultTags,
  onVaultDirectoryClick,
  onRenameVaultEntry,
  onDeleteVaultEntry,
  onEntryContextMenu,
  onClearVaultState,
  onOutlineClick,
  onSelectNote,
  onReturnToEditor,
}: VaultSidebarProps) {
  const [visiblePosition, setVisiblePosition] = useState(session.visiblePosition ?? { noteId: activeNote.id, position: 0 });
  const activeOutlineRef = useRef<HTMLButtonElement>(null);
  const headingPositions = useMemo(() => extractMarkdownHeadings(activeNote.markdown), [activeNote.markdown]);
  let activeHeading = headingPositions.length ? 0 : -1;
  const position = visiblePosition.noteId === activeNote.id ? visiblePosition.position : 0;
  headingPositions.forEach((heading, index) => { if (heading.start <= position) activeHeading = index; });
  useEffect(() => {
    const update = (event: Event) => {
      const detail = (event as CustomEvent<{ noteId: string; position: number }>).detail;
      if (detail.noteId === activeNote.id) setVisiblePosition(detail);
    };
    window.addEventListener('serein-editor-position', update);
    return () => window.removeEventListener('serein-editor-position', update);
  }, [activeNote.id]);
  useEffect(() => { if (tab === 'outline') activeOutlineRef.current?.scrollIntoView({ block: 'nearest' }); }, [activeHeading, tab]);
  const [browser, setBrowser] = useState(readFileBrowserPreferences);
  const browserScroll = useRef<HTMLDivElement>(null);
  const browserPositions = useRef(session.positions);
  const scrollKey = tab === "files" ? browser.view : tab;
  useLayoutEffect(() => {
    if (browserScroll.current) browserScroll.current.scrollTop = session.positions[scrollKey];
  }, [scrollKey, session]);
  useLayoutEffect(() => { session.visiblePosition = visiblePosition; }, [session, visiblePosition]);
  useEffect(() => {
    try { window.localStorage.setItem(FILE_BROWSER_STORAGE_KEY, JSON.stringify(browser)); }
    catch { /* Browsing remains usable when preferences cannot be persisted. */ }
  }, [browser]);
  const changeFileView = (view: FileBrowserPreferences["view"]) => {
    if (view === browser.view) return;
    browserPositions.current[browser.view] = browserScroll.current?.scrollTop ?? 0;
    setBrowser(value => ({ ...value, view }));
    requestAnimationFrame(() => { if (browserScroll.current) browserScroll.current.scrollTop = browserPositions.current[view]; });
  };
  const listingFolder = browser.view === "list" ? findVaultTreeEntry(vaultTree, selectedVaultDir) ?? vaultTree : vaultTree;
  const [searchQuery, setSearchQuery] = useState(session.query);
  const [searchHistory, setSearchHistory] = useState<string[]>(() => readSearchHistory());
  const [searchHistoryDeleteMode, setSearchHistoryDeleteMode] = useState(false);
  const [selectedSearchResultIndex, setSelectedSearchResultIndex] = useState(-1);
  const selectedResultIndexRef = useRef(-1);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const selectedSearchResultRef = useRef<HTMLButtonElement | null>(null);
  const handledSearchNavigationSignalRef = useRef(session.navigationSignal);
  const requestedSearchIndexKeyRef = useRef("");
  const tagSearchRequestIdRef = useRef(0);
  const [retrySearch, setRetrySearch] = useState(0);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchOwner, setSearchOwner] = useState<{ query: string; index: VaultIndex | null } | null>(null);
  const [tagOwner, setTagOwner] = useState<{ query: string; index: VaultIndex | null } | null>(null);
  const [searchResults, setSearchResults] = useState<VaultSearchResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [tagSearchResults, setTagSearchResults] = useState<VaultSearchResult[]>([]);
  const [tagSearchLoading, setTagSearchLoading] = useState(false);
  const normalizedSearchQuery = searchQuery.trim();
  const searchPrefix = searchPrefixFromQuery(normalizedSearchQuery);
  const isLocalDocumentSearch = searchPrefix === "";
  const isGlobalVaultSearch = searchPrefix !== "";
  const tagSearchDisabled = searchPrefix === "@" && !tagFeaturesEnabled;
  const effectiveSearchQuery = searchPrefix ? normalizedSearchQuery.slice(1).trim() : normalizedSearchQuery;
  const vaultSearchQuery = searchPrefix === "：" ? `:${effectiveSearchQuery}` : searchQuery;
  const hasSidebarSearchIntent = effectiveSearchQuery.length > 0;
  const currentDocumentResults = useMemo(() => (
    isLocalDocumentSearch && hasSidebarSearchIntent
      ? searchCurrentDocument(activeNote, effectiveSearchQuery)
      : []
  ), [activeNote, effectiveSearchQuery, hasSidebarSearchIntent, isLocalDocumentSearch]);
  const currentResults = searchOwner?.query === searchQuery && searchOwner.index === vaultIndex ? searchResults : [];
  const currentTagResults = tagOwner?.query === searchQuery && tagOwner.index === vaultIndex ? tagSearchResults : [];
  const vaultSearchResults = (currentResults.length ? currentResults : currentTagResults).map(sidebarSearchResultFromVault);
  const effectiveSearchResults = isLocalDocumentSearch ? currentDocumentResults : vaultSearchResults;
  const searchScopeLabels = useMemo(() => ({
    title: t.knowledge.searchTitle,
    path: t.knowledge.searchPath,
    tag: t.knowledge.searchTag,
    content: t.knowledge.searchContent,
  }), [t.knowledge.searchContent, t.knowledge.searchPath, t.knowledge.searchTag, t.knowledge.searchTitle]);
  const searchScopes = useMemo(() => [
    ...(tagFeaturesEnabled ? [{ prefix: "@", label: "@", title: t.knowledge.searchTag }] : []),
    { prefix: "/", label: "/", title: t.knowledge.searchPath },
    { prefix: "#", label: "#", title: t.knowledge.searchTitle },
    { prefix: ":", label: ":", title: t.knowledge.searchVault },
  ], [tagFeaturesEnabled, t.knowledge.searchPath, t.knowledge.searchTag, t.knowledge.searchTitle, t.knowledge.searchVault]);
  const activeSearchPrefix = useMemo(() => {
    return searchPrefix === "：" ? ":" : searchPrefix;
  }, [searchPrefix]);
  const highlightedQuery = effectiveSearchQuery;
  const rememberSearchQuery = useCallback((query: string) => {
    const normalized = normalizeSearchHistoryItem(query);
    if (!normalized) return;
    setSearchHistory((current) => {
      const next = [normalized, ...current.filter((item) => item.toLocaleLowerCase() !== normalized.toLocaleLowerCase())]
        .slice(0, MAX_SEARCH_HISTORY_ITEMS);
      writeSearchHistory(next);
      return next;
    });
  }, []);
  const deleteSearchHistoryItem = useCallback((query: string) => {
    setSearchHistory((current) => {
      const next = current.filter((item) => item !== query);
      writeSearchHistory(next);
      return next;
    });
  }, []);
  const clearSearchHistory = useCallback(() => {
    setSearchHistory([]);
    setSearchHistoryDeleteMode(false);
    writeSearchHistory([]);
  }, []);
  const setSearchScope = (prefix: string) => {
    setSearchQuery((current) => {
      const trimmed = current.trimStart();
      const currentPrefix = searchPrefixFromQuery(trimmed);
      const cleanQuery = currentPrefix ? trimmed.slice(1).trimStart() : current;
      return prefix ? `${prefix}${cleanQuery}` : cleanQuery;
    });
  };
  const sidebarTabs = useMemo(() => [
    { id: "files" as const, label: t.sidebar.files },
    ...(tab === "search" ? [{ id: "search" as const, label: t.sidebar.search }] : []),
    { id: "outline" as const, label: t.sidebar.outline },
  ], [t.sidebar.files, t.sidebar.outline, t.sidebar.search, tab]);

  useEffect(() => {
    if (tab !== "search") return undefined;
    const focusQuery = normalizeSearchHistoryItem(searchFocusQuery);
    if (focusQuery && searchFocusSignal !== session.focusSignal) {
      setSearchQuery(focusQuery);
      rememberSearchQuery(focusQuery);
    }

    session.focusSignal = searchFocusSignal;
    const frame = window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [rememberSearchQuery, searchFocusQuery, searchFocusSignal, tab, session]);

  const resultKey = (result: SidebarSearchResult) => JSON.stringify([result.path || activeNote.id, result.line, result.matchedText ?? result.snippet]);
  const resultKeys = effectiveSearchResults.map(resultKey);
  const resultSignature = JSON.stringify(resultKeys);
  const selectSearchResult = (value: number | ((current: number) => number)) => {
    const index = typeof value === "function" ? value(selectedResultIndexRef.current) : value;
    selectedResultIndexRef.current = index;
    setSelectedSearchResultIndex(index);
    if (resultKeys[index]) session.selectedResult = resultKeys[index];
  };
  useLayoutEffect(() => {
    if (session.query !== searchQuery) session.selectedResult = null;
    session.query = searchQuery;
  }, [searchQuery, session]);
  useEffect(() => {
    const remembered = session.selectedResult ? resultKeys.indexOf(session.selectedResult) : -1;
    selectSearchResult(remembered >= 0 ? remembered : resultKeys.length ? 0 : -1);
  }, [resultSignature, searchQuery, session]);

  useEffect(() => {
    if (!isGlobalVaultSearch || searchPrefix === "@" || tagSearchDisabled || tab !== "search" || !vaultIndex || !hasSidebarSearchIntent) {
      setSearchResults([]);
      setSearchLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    let cancelled = false;
    setSearchLoading(true);
    setSearchError(null);
    const timeoutId = window.setTimeout(() => {
      searchVaultIndexAsync(vaultIndex, vaultSearchQuery, {
        limit: 60,
        draftFile: activeIndexedFile,
        includeTags: tagFeaturesEnabled,
        signal: controller.signal,
      })
        .then((results) => {
          if (cancelled) return;
          setSearchOwner({ query: searchQuery, index: vaultIndex });
          setSearchResults(results);
        })
        .catch((error) => {
          if (cancelled || controller.signal.aborted) return;
          console.warn("Vault search failed", error);
          setSearchResults([]);
          setSearchError(searchQuery);
        })
        .finally(() => {
          if (!cancelled) setSearchLoading(false);
        });
    }, 180);

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timeoutId);
    };
  }, [
    retrySearch,
    searchQuery,
    activeIndexedFile,
    hasSidebarSearchIntent,
    isGlobalVaultSearch,
    searchPrefix,
    vaultSearchQuery,
    tab,
    tagFeaturesEnabled,
    tagSearchDisabled,
    vaultIndex,
  ]);

  useEffect(() => {
    if (tab !== "search" || !vaultMode || !isGlobalVaultSearch || !hasSidebarSearchIntent) {
      requestedSearchIndexKeyRef.current = "";
      return;
    }
    if (searchPrefix === "@") return;
    if (vaultIndexStatus === "indexing") return;

    const requestKey = `${vaultRoot ?? ""}\n${vaultSearchQuery.trim()}`;
    if (requestedSearchIndexKeyRef.current === requestKey) return;
    if (vaultIndexStatus === "ready" && vaultIndex) return;

    requestedSearchIndexKeyRef.current = requestKey;
    onRequestVaultIndex();
  }, [
    hasSidebarSearchIntent,
    isGlobalVaultSearch,
    onRequestVaultIndex,
    searchPrefix,
    tab,
    vaultIndex,
    vaultIndexStatus,
    vaultMode,
    vaultRoot,
    vaultSearchQuery,
  ]);

  useEffect(() => {
    const tagQuery = searchPrefix === "@" ? normalizedSearchQuery : "";
    const cleanTagQuery = tagQuery.startsWith("@") ? tagQuery.slice(1).trim() : "";
    if (!tagFeaturesEnabled || tab !== "search" || !vaultMode || !tagQuery || !hasSidebarSearchIntent || cleanTagQuery.length < 2) {
      tagSearchRequestIdRef.current += 1;
      setTagSearchResults([]);
      setTagSearchLoading(false);
      return;
    }
    if (currentResults.length > 0) {
      setTagSearchResults([]);
      setTagSearchLoading(false);
      return;
    }

    const requestId = tagSearchRequestIdRef.current + 1;
    tagSearchRequestIdRef.current = requestId;
    setTagSearchLoading(true);
    setSearchError(null);
    const timeoutId = window.setTimeout(() => {
      if (tagSearchRequestIdRef.current !== requestId) return;
      onSearchVaultTags(tagQuery)
        .then((results) => {
          if (tagSearchRequestIdRef.current !== requestId) return;
          setTagOwner({ query: searchQuery, index: vaultIndex });
          setTagSearchResults(results);
        })
        .catch((error) => {
          if (tagSearchRequestIdRef.current !== requestId) return;
          console.warn("Vault tag search failed", error);
          setTagSearchResults([]);
          setSearchError(searchQuery);
        })
        .finally(() => {
          if (tagSearchRequestIdRef.current === requestId) setTagSearchLoading(false);
        });
    }, 280);

    return () => { tagSearchRequestIdRef.current += 1; window.clearTimeout(timeoutId); };
  }, [
    hasSidebarSearchIntent,
    normalizedSearchQuery,
    onSearchVaultTags,
    searchPrefix,
    currentResults.length,
    retrySearch,
    searchQuery,
    vaultIndex,
    tab,
    tagFeaturesEnabled,
    vaultMode,
  ]);

  useEffect(() => {
    if (tab !== "search" || selectedSearchResultIndex < 0) return;
    selectedSearchResultRef.current?.scrollIntoView({ block: "nearest" });
  }, [selectedSearchResultIndex, tab]);

  const openSearchResult = useCallback((result: SidebarSearchResult) => {
    rememberSearchQuery(searchQuery);
    const targetText = result.matchedText ?? result.snippet;
    if (!result.path || (activeFilePath && normalizeFilePath(result.path) === normalizeFilePath(activeFilePath))) {
      if (result.line) onOpenCurrentSourceLocation(result.line, targetText);
      return;
    }

    onOpenMarkdownFile(result.path, {
      targetLine: result.line ?? null,
      targetText,
    });
  }, [activeFilePath, onOpenCurrentSourceLocation, onOpenMarkdownFile, rememberSearchQuery, searchQuery]);

  const openSelectedSearchResult = useCallback((index: number) => {
    const result = effectiveSearchResults[index];
    if (!result) return;
    openSearchResult(result);
  }, [effectiveSearchResults, openSearchResult]);

  useEffect(() => {
    if (searchNavigationSignal <= handledSearchNavigationSignalRef.current) return;
    handledSearchNavigationSignalRef.current = searchNavigationSignal;
    session.navigationSignal = searchNavigationSignal;
    if (tab !== "search") return;
    if (!effectiveSearchResults.length) {
      searchInputRef.current?.focus();
      return;
    }

    const base = selectedSearchResultIndex < 0
      ? (searchNavigationDirection > 0 ? -1 : 0)
      : selectedSearchResultIndex;
    const nextIndex = (base + searchNavigationDirection + effectiveSearchResults.length) % effectiveSearchResults.length;
    selectSearchResult(nextIndex);
    openSelectedSearchResult(nextIndex);
  }, [
    effectiveSearchResults.length,
    openSelectedSearchResult,
    searchNavigationDirection,
    searchNavigationSignal,
    selectedSearchResultIndex,
    tab,
  ]);

  const rootSelected = selectedEntryPath !== null
    ? selectedEntryPath === ""
    : !activeFilePath && selectedVaultDir === "";
  const renderRoot = (name?: string) => (
    <button type="button" className={cx("workspace-root-name", rootSelected && vaultTree && "selected")}
      title={name || vaultTree?.name || t.sidebar.openLocalFolder}
      aria-pressed={!!vaultTree && rootSelected}
      onClick={() => vaultTree ? onVaultDirectoryClick(vaultTree) : onDispatchCommand("file.openVault")}
      onContextMenu={event => { if (vaultTree) onEntryContextMenu(vaultTree, event); }}>
      <FolderOpen size={14} aria-hidden="true" />
      <span>{name || vaultTree?.name || t.sidebar.vault}</span>
    </button>
  );

  return (
    <aside className="left-rail">
        <SegmentedTabs
          className="sidebar-tabs"
          label={t.aria.sidebarSections}
          value={tab}
          items={sidebarTabs}
          onChange={onTabChange}
        />
      <div className="sidebar-workspace">
        {workspaceControl ? workspaceControl(renderRoot) : <div className="workspace-root">{renderRoot()}</div>}
      </div>
      <div className="left-rail-scroll" ref={browserScroll} onScroll={event => { session.positions[scrollKey] = event.currentTarget.scrollTop; }}>




        {tab === "files" && vaultMode ? (
          <>
            {vaultError ? <p className="workspace-error" role="alert">{vaultError}{onRetryVaultRefresh ? <> <button type="button" className="ui-button" onClick={onRetryVaultRefresh}>{t.prompts.retryDiskAction}</button></> : null}</p> : null}
            {browser.view === "list" && listingFolder?.relativePath && <div className="file-browser-location">
              <button type="button" title={english ? "Parent folder" : "上级目录"} aria-label={english ? "Parent folder" : "上级目录"} onClick={() => {
                const parent = findVaultTreeEntry(vaultTree, parentVaultDir(listingFolder.relativePath));
                if (parent) onVaultDirectoryClick(parent);
              }}><ArrowUp size={14} /></button><span title={listingFolder.relativePath}>{listingFolder.name}</span>
            </div>}
            <nav className="workspace-tree" aria-label={t.sidebar.vaultFiles} data-file-view={browser.view}>
              {listingFolder ? (
                <>
                  {listingFolder.loadError && <p className="workspace-entry-note" style={{ "--tree-depth": 0 } as CSSProperties}>{listingFolder.loadError}</p>}
                  {listingFolder.truncated && <p className="workspace-entry-note" style={{ "--tree-depth": 0 } as CSSProperties}>{t.sidebar.resultLimitReached}</p>}
                  {sortedEntries(listingFolder.children, browser.sort).map(child => <VaultEntry
                    key={child.path}
                    entry={child}
                    depth={0}
                    flat={browser.view === "list"}
                    sort={browser.sort}
                    t={t}
                    expandedDirs={expandedDirs}
                    selectedVaultDir={selectedVaultDir}
                    selectedEntryPath={selectedEntryPath}
                    activeFilePath={activeFilePath}
                    onOpenMarkdownFile={onOpenMarkdownFile}
                    onVaultError={onVaultError}
                    onVaultDirectoryClick={onVaultDirectoryClick}
                    onRenameVaultEntry={onRenameVaultEntry}
                    onDeleteVaultEntry={onDeleteVaultEntry}
                    onEntryContextMenu={onEntryContextMenu}
                  />)}
                  {!listingFolder.children.length && !listingFolder.loadError && !listingFolder.truncated && <p className="workspace-empty muted" role="status">{listingFolder.loading ? t.sidebar.loadingVault : t.sidebar.emptyVault}</p>}
                </>
              ) : (
                <p className="muted">{t.sidebar.loadingVault}</p>
              )}
              {vaultRecoveryBlocked ? (
                <Button variant="ghost" className="workspace-clear" icon={<RotateCcw size={14} />} onClick={onClearVaultState}>
                  {t.sidebar.clearVaultState}
                </Button>
              ) : null}
            </nav>
          </>
        ) : null}

        {tab === "files" && !vaultMode ? (
          <div className="placeholder-list">
            <Button variant="primary" icon={<FolderOpen size={15} />} onClick={() => onDispatchCommand("file.openVault")}>{t.sidebar.openLocalFolder}</Button>
            <Button icon={<FileText size={15} />} onClick={() => onDispatchCommand("file.open")}>{t.sidebar.openStandaloneMarkdown}</Button>
          </div>
        ) : null}

        {tab === "outline" ? (
          <div
            className="outline-list sidebar-outline"
            role="tabpanel"
            onWheel={containOutlineWheel}
          >
            {outline.length ? outline.map((item, index) => (
              <button
                key={`${item.text}-${index}`}
                type="button"
                ref={index === activeHeading ? activeOutlineRef : undefined}
                aria-current={index === activeHeading ? "location" : undefined}
                className={`outline-item level-${item.level}${index === activeHeading ? ' current-heading' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onOutlineClick(index)}
              >
                {item.text}
              </button>
            )) : <p className="muted">{t.sidebar.noHeadings}</p>}
          </div>
        ) : null}

        {tab === "search" ? (
          <div className="sidebar-plugin-panel" role="tabpanel">
            <label className="sidebar-search-box">
              <Search size={14} aria-hidden="true" />
              <input
                ref={searchInputRef}
                aria-label={t.knowledge.searchPlaceholder}
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                  if (protectTextInputShortcut(event)) return;
                  if ((event.key === "ArrowDown" || event.key === "ArrowUp") && effectiveSearchResults.length) {
                    event.preventDefault();
                    const direction = event.key === "ArrowDown" ? 1 : -1;
                    selectSearchResult((current) => {
                      const base = current < 0 ? 0 : current;
                      return (base + direction + effectiveSearchResults.length) % effectiveSearchResults.length;
                    });
                    return;
                  }
                  if (event.key === "Enter" && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
                    const query = normalizeSearchHistoryItem(searchQuery);
                    if (!query) return;
                    event.preventDefault();
                    if (effectiveSearchResults.length) {
                      openSelectedSearchResult(selectedSearchResultIndex >= 0 ? selectedSearchResultIndex : 0);
                    } else {
                      rememberSearchQuery(query);
                    }
                    return;
                  }
                  if (event.key === "Escape") {
                    event.preventDefault();
                    if (searchHistoryDeleteMode) {
                      setSearchHistoryDeleteMode(false);
                      return;
                    }
                    if (searchQuery) {
                      setSearchQuery("");
                      return;
                    }
                    onReturnToEditor();
                  }
                }}
                placeholder={t.knowledge.searchPlaceholder}
              />
            </label>
            <div className="sidebar-search-scopes" aria-label={t.knowledge.searchPlaceholder}>
              {searchScopes.map((scope) => (
                <button
                  key={scope.prefix || "all"}
                  type="button"
                  className={cx(activeSearchPrefix === scope.prefix && "selected")}
                  aria-label={scope.title}
                  data-tooltip={scope.title}
                  onClick={() => setSearchScope(scope.prefix)}
                >
                  {scope.label}
                </button>
              ))}
            </div>
            {!hasSidebarSearchIntent && searchHistory.length ? (
              <section className="sidebar-search-history" aria-label={t.knowledge.searchHistory}>
                <header>
                  <span>{t.knowledge.searchHistory}</span>
                  <div>
                    <button
                      type="button"
                      className={cx(searchHistoryDeleteMode && "active")}
                      onClick={() => setSearchHistoryDeleteMode((enabled) => !enabled)}
                    >
                      {searchHistoryDeleteMode ? t.knowledge.searchHistoryDone : t.knowledge.searchHistoryDelete}
                    </button>
                    {searchHistoryDeleteMode ? (
                      <button type="button" onClick={clearSearchHistory}>{t.knowledge.clearSearchHistory}</button>
                    ) : null}
                  </div>
                </header>
                <div className="sidebar-search-history-list">
                  {searchHistory.map((item) => (
                    <button
                      key={item}
                      type="button"
                      className={cx("search-history-item", searchHistoryDeleteMode && "delete-mode")}
                      onClick={() => {
                        if (searchHistoryDeleteMode) {
                          deleteSearchHistoryItem(item);
                          return;
                        }
                        setSearchQuery(item);
                        rememberSearchQuery(item);
                      }}
                      title={item}
                    >
                      {searchHistoryDeleteMode ? <Trash2 size={13} aria-hidden="true" /> : <Clock3 size={13} aria-hidden="true" />}
                      <span>{item}</span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
            {searchError === searchQuery ? <div className="search-error" role="alert">
              <p>{english ? "Search could not be completed." : "搜索未完成，请重试。"}</p>
              <Button onClick={() => setRetrySearch(value => value + 1)}>{english ? "Retry search" : "重新搜索"}</Button>
            </div> : null}
            <div className="link-list sidebar-search-results" aria-live="polite">
              {effectiveSearchResults.length ? effectiveSearchResults.map((result, index) => (
                <button
                  key={result.resultKey}
                  ref={index === selectedSearchResultIndex ? selectedSearchResultRef : null}
                  type="button"
                  className={cx("link-item search-result-item", index === selectedSearchResultIndex && "selected")}
                  aria-current={index === selectedSearchResultIndex ? "true" : undefined}
                  onClick={() => {
                    selectSearchResult(index);
                    openSearchResult(result);
                  }}
                >
                  <Search size={14} aria-hidden="true" />
                  <strong>
                    <span>{highlightedSearchText(result.title, highlightedQuery)}</span>
                    <em className={`search-result-type ${result.matchType}`}>{searchScopeLabels[result.matchType]}</em>
                  </strong>
                  <span>{highlightedSearchText(result.relativePath, highlightedQuery)}</span>
                  <small>{highlightedSearchText(result.snippet, highlightedQuery)}</small>
                </button>
              )) : hasSidebarSearchIntent && isGlobalVaultSearch && vaultMode && (vaultIndexStatus === "indexing" || searchLoading || tagSearchLoading) ? (
                <p className="muted">{t.knowledge.indexing}</p>
              ) : !hasSidebarSearchIntent ? (
                null
              ) : (
                searchError === searchQuery ? null : <p className="muted">{isGlobalVaultSearch && !vaultMode ? t.knowledge.openVaultForGraph : t.knowledge.noSearchResults}</p>
              )}
            </div>
          </div>
        ) : null}

        {tab === "files" && !vaultMode ? (
          <>
            <div className="panel-heading compact">
              <span>{t.sidebar.openNotes}</span>
            </div>
            <nav className="card-list" aria-label={t.sidebar.openNotes}>
              {notes.map((note) => (
                <button
                  key={note.id}
                  type="button"
                  className={note.id === activeNote.id ? "card-item active" : "card-item"}
                  onClick={() => onSelectNote(note.id)}
                >
                  <strong>{note.title}</strong>
                  <span>{note.filePath ?? note.markdown.split("\n").find((line) => line.trim() && !line.startsWith("#")) ?? t.sidebar.markdownNote}</span>
                </button>
              ))}
            </nav>
          </>
        ) : null}
      </div>
      <footer className="sidebar-footer">
        <div className="sidebar-footer-content">
          <PopoverMenu label={english ? "File options" : "文件显示与排序"} side="top" trigger={<MoreHorizontal size={16} />}>
            {close => <>
              <div className="menu-section-label">{english ? "View" : "显示方式"}</div>
              {([['tree', english ? 'Tree' : '树形'], ['list', english ? 'Folder list' : '目录列表']] as const).map(([view, label]) =>
                <button key={view} type="button" role="menuitemradio" aria-checked={browser.view === view}
                  onClick={() => { changeFileView(view); close(); }}><span>{label}</span><span aria-hidden="true">{browser.view === view ? '✓' : ''}</span></button>)}
              <div className="menu-section-label">{english ? "Sort" : "排序方式"}</div>
              {([['original', english ? 'Default order' : '默认顺序'], ['name', english ? 'Name ascending' : '名称升序'], ['descending', english ? 'Name descending' : '名称降序']] as const).map(([sort, label]) =>
                <button key={sort} type="button" role="menuitemradio" aria-checked={browser.sort === sort}
                  onClick={() => { setBrowser(value => ({ ...value, sort })); close(); }}><span>{label}</span><span aria-hidden="true">{browser.sort === sort ? '✓' : ''}</span></button>)}
              <div role="separator" />
              <button type="button" role="menuitem" onClick={() => { onDispatchCommand('file.openVault'); close(); }}>{t.sidebar.openLocalFolder}</button>
            </>}
          </PopoverMenu>
        </div>
      </footer>
    </aside>
  );
}
