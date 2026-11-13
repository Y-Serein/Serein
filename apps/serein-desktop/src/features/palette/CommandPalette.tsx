import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { Command, FileText, Search } from "lucide-react";
import type { VaultIndexStatus } from "../../app/store/appStore";
import type { CommandDefinition } from "../../app/types";
import type { VaultIndex, VaultIndexedFile, VaultSearchResult } from "../../vault";
import { searchVaultIndexAsync } from "../../vault";
import {
  Button,
  cx,
  keepDialogFocusInside,
  restoreDialogTrigger,
} from "../../shared/ui";

type PaletteMode = "quickOpen" | "command";

type CommandPaletteProps = {
  open: boolean;
  english?: boolean;
  shortcutForCommand?: (id: string) => string;
  mode: PaletteMode;
  title: string;
  placeholder: string;
  emptyText: string;
  indexingText: string;
  vaultIndex: VaultIndex | null;
  vaultIndexStatus: VaultIndexStatus;
  activeIndexedFile?: VaultIndexedFile | null;
  commands: Record<string, CommandDefinition>;
  onClose: () => void;
  tagFeaturesEnabled: boolean;
  onRequestVaultIndex: () => void;
  onSearchVaultTags: (query: string) => Promise<VaultSearchResult[]>;
  onOpenFile: (path: string) => void;
  onRunCommand: (commandId: string) => void;
};

function protectTextInputShortcut(event: ReactKeyboardEvent<HTMLInputElement>) {
  if (!(event.ctrlKey || event.metaKey)) return false;
  const key = event.key.toLowerCase();
  if (["a", "c", "x", "v", "z", "y"].includes(key)) {
    event.stopPropagation();
    return false;
  }
  if (key === "f") {
    event.preventDefault();
    event.stopPropagation();
    return true;
  }
  return false;
}

export function CommandPalette({
  open,
  english = false,
  shortcutForCommand,
  mode,
  title,
  placeholder,
  emptyText,
  indexingText,
  vaultIndex,
  vaultIndexStatus,
  activeIndexedFile,
  commands,
  onClose,
  tagFeaturesEnabled,
  onRequestVaultIndex,
  onSearchVaultTags,
  onOpenFile,
  onRunCommand,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [retry, setRetry] = useState(0);
  const [searchError, setSearchError] = useState<{ query: string; index: VaultIndex | null } | null>(null);
  const [fileResultOwner, setFileResultOwner] = useState<{ query: string; index: VaultIndex | null } | null>(null);
  const [tagResultOwner, setTagResultOwner] = useState<{ query: string; index: VaultIndex | null } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const restoreFocusOnCloseRef = useRef(false);
  const requestedFileSearchIndexKeyRef = useRef("");
  const tagSearchRequestIdRef = useRef(0);
  const [fileResults, setFileResults] = useState<VaultSearchResult[]>([]);
  const [fileSearchLoading, setFileSearchLoading] = useState(false);
  const [tagFileResults, setTagFileResults] = useState<VaultSearchResult[]>([]);
  const [tagSearchLoading, setTagSearchLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (!dialogRef.current?.contains(document.activeElement)) {
      previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    restoreFocusOnCloseRef.current = false;
    setQuery("");
    setFileResultOwner(null);
    setTagResultOwner(null);
    setSearchError(null);
    const frame = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open, mode]);

  useEffect(() => {
    if (open || !restoreFocusOnCloseRef.current) return;
    restoreFocusOnCloseRef.current = false;
    restoreDialogTrigger(previousFocusRef.current);
  }, [open]);

  const requestClose = () => {
    restoreFocusOnCloseRef.current = true;
    onClose();
  };

  const defaultFileResults = useMemo(() => {
    if (mode !== "quickOpen") return [];
    return vaultIndex?.files.slice(0, 60).map((file) => ({
      path: file.path,
      relativePath: file.relativePath,
      title: file.title,
      matchType: "path" as const,
      snippet: file.relativePath,
    })) ?? [];
  }, [mode, vaultIndex]);
  const cleanQuickOpenQuery = query.trim();
  const currentFiles = fileResultOwner?.query === cleanQuickOpenQuery && fileResultOwner.index === vaultIndex ? fileResults : [];
  const currentTags = tagResultOwner?.query === cleanQuickOpenQuery && tagResultOwner.index === vaultIndex ? tagFileResults : [];
  const effectiveFileResults = cleanQuickOpenQuery ? currentFiles.length ? currentFiles : currentTags : defaultFileResults;
  const currentError = searchError?.query === cleanQuickOpenQuery && searchError.index === vaultIndex;
  useEffect(() => { setSelected(0); }, [query, mode, vaultIndex]);

  useEffect(() => {
    if (
      !open
      || mode !== "quickOpen"
      || !cleanQuickOpenQuery
      || !vaultIndex
      || (!tagFeaturesEnabled && cleanQuickOpenQuery.startsWith("@"))
    ) {
      setFileResults([]);
      setFileSearchLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    let cancelled = false;
    setFileSearchLoading(true);
    setSearchError(null);
    const timeoutId = window.setTimeout(() => {
      searchVaultIndexAsync(vaultIndex, query, {
        limit: 60,
        draftFile: activeIndexedFile,
        includeTags: tagFeaturesEnabled,
        signal: controller.signal,
      })
        .then((results) => {
          if (cancelled) return;
          setFileResultOwner({ query: cleanQuickOpenQuery, index: vaultIndex });
          setFileResults(results);
        })
        .catch((error) => {
          if (cancelled || controller.signal.aborted) return;
          console.warn("Vault quick-open search failed", error);
          setFileResults([]);
          setSearchError({ query: cleanQuickOpenQuery, index: vaultIndex });
        })
        .finally(() => {
          if (!cancelled) setFileSearchLoading(false);
        });
    }, 180);

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timeoutId);
    };
  }, [
    retry,
    activeIndexedFile,
    cleanQuickOpenQuery,
    mode,
    open,
    query,
    tagFeaturesEnabled,
    vaultIndex,
  ]);

  useEffect(() => {
    const cleanQuery = query.trim();
    if (!open || mode !== "quickOpen" || !cleanQuery) {
      requestedFileSearchIndexKeyRef.current = "";
      return;
    }
    if (cleanQuery.startsWith("@")) return;
    if (vaultIndexStatus === "indexing") return;

    const requestKey = `${vaultIndex?.root ?? ""}\n${cleanQuery}`;
    if (requestedFileSearchIndexKeyRef.current === requestKey) return;
    if (vaultIndexStatus === "ready" && vaultIndex) return;

    requestedFileSearchIndexKeyRef.current = requestKey;
    onRequestVaultIndex();
  }, [
    mode,
    onRequestVaultIndex,
    open,
    query,
    vaultIndex,
    vaultIndexStatus,
  ]);

  useEffect(() => {
    const cleanQuery = query.trim();
    if (!tagFeaturesEnabled || !open || mode !== "quickOpen" || !cleanQuery.startsWith("@") || cleanQuery.slice(1).trim().length < 2) {
      tagSearchRequestIdRef.current += 1;
      setTagFileResults([]);
      setTagSearchLoading(false);
      return;
    }
    if (currentFiles.length > 0) {
      setTagFileResults([]);
      setTagSearchLoading(false);
      return;
    }

    const requestId = tagSearchRequestIdRef.current + 1;
    tagSearchRequestIdRef.current = requestId;
    setTagSearchLoading(true);
    const timeoutId = window.setTimeout(() => {
      if (tagSearchRequestIdRef.current !== requestId) return;
      onSearchVaultTags(cleanQuery)
        .then((results) => {
          if (tagSearchRequestIdRef.current !== requestId) return;
          setTagResultOwner({ query: cleanQuery, index: vaultIndex });
          setTagFileResults(results);
        })
        .catch((error) => {
          if (tagSearchRequestIdRef.current !== requestId) return;
          console.warn("Vault quick-open tag search failed", error);
          setTagFileResults([]);
          setSearchError({ query: cleanQuery, index: vaultIndex });
        })
        .finally(() => {
          if (tagSearchRequestIdRef.current === requestId) setTagSearchLoading(false);
        });
    }, 280);

    return () => { tagSearchRequestIdRef.current += 1; window.clearTimeout(timeoutId); };
  }, [
    currentFiles.length,
    retry,
    vaultIndex,
    mode,
    onSearchVaultTags,
    open,
    query,
    tagFeaturesEnabled,
  ]);

  const commandResults = useMemo(() => {
    if (mode !== "command") return [];
    const cleanQuery = query.trim().toLowerCase();
    return Object.values(commands)
      .filter((command) => command.enabled)
      .filter((command) => (
        !cleanQuery
        || command.label.toLowerCase().includes(cleanQuery)
        || command.id.toLowerCase().includes(cleanQuery)
      ))
      .sort((left, right) => left.label.localeCompare(right.label))
      .slice(0, 80);
  }, [commands, mode, query]);

  const resultCount = mode === "quickOpen" ? effectiveFileResults.length : commandResults.length;
  const selectedIndex = Math.min(selected, Math.max(0, resultCount - 1));
  useEffect(() => {
    dialogRef.current?.querySelector<HTMLElement>('.palette-item.primary')?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, resultCount]);

  if (!open) return null;

  return (
    <div className="palette-backdrop" role="presentation" onMouseDown={requestClose}>
      <section
        ref={dialogRef}
        className="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            requestClose();
            return;
          }
          keepDialogFocusInside(dialogRef.current, event);
        }}
      >
        <header>
          {mode === "quickOpen" ? <FileText size={17} /> : <Command size={17} />}
          <strong>{title}</strong>
          <Button variant="ghost" onClick={requestClose}>Esc</Button>
        </header>
        <div className="palette-search">
          <Search size={15} />
          <input
            ref={inputRef}
            value={query}
            aria-label={placeholder}
            placeholder={placeholder}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
              if (protectTextInputShortcut(event)) return;
              if ((event.key === "ArrowDown" || event.key === "ArrowUp") && resultCount) {
                event.preventDefault();
                setSelected(value => (value + (event.key === "ArrowDown" ? 1 : -1) + resultCount) % resultCount);
                return;
              }
              if (event.key === "Enter") {
                event.preventDefault();
                if (mode === "quickOpen" && effectiveFileResults[selectedIndex]) {
                  onOpenFile(effectiveFileResults[selectedIndex].path);
                }
                if (mode === "command" && commandResults[selectedIndex]) {
                  onRunCommand(commandResults[selectedIndex].id);
                }
              }
            }}
          />
        </div>
        {currentError ? <div className="palette-empty" role="alert">
          <p>{english ? "Some search results could not be read. Your query is kept." : "部分搜索结果读取失败，已保留查询。"}</p>
          <Button onClick={() => setRetry(value => value + 1)}>{english ? "Retry search" : "重新搜索"}</Button>
        </div> : null}
        <div className="palette-results">
          {mode === "quickOpen" ? (
            effectiveFileResults.length ? effectiveFileResults.map((file, index) => (
              <button
                key={file.path}
                type="button"
                className={cx("palette-item", index === selectedIndex && "primary")}
                aria-current={index === selectedIndex ? "true" : undefined}
                onFocus={() => setSelected(index)}
                onClick={() => onOpenFile(file.path)}
              >
                <FileText size={15} />
                <span>
                  <strong>{file.title}</strong>
                  <small>{file.relativePath}</small>
                </span>
              </button>
            )) : currentError ? null : <p className="palette-empty" role="status">{vaultIndexStatus === "indexing" || fileSearchLoading || tagSearchLoading ? indexingText : emptyText}</p>
          ) : (
            commandResults.length ? commandResults.map((command, index) => (
              <button
                key={command.id}
                type="button"
                className={cx("palette-item", index === selectedIndex && "primary")}
                aria-current={index === selectedIndex ? "true" : undefined}
                onFocus={() => setSelected(index)}
                onClick={() => onRunCommand(command.id)}
              >
                <Command size={15} />
                <span>
                  <strong>{command.label}</strong>
                  <small>{shortcutForCommand?.(command.id)}</small>
                </span>
              </button>
            )) : <p className="palette-empty">{emptyText}</p>
          )}
        </div>
      </section>
    </div>
  );
}
