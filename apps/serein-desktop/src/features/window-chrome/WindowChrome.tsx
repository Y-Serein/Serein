import { useEffect } from "react";
import type { MouseEvent as ReactMouseEvent, RefObject } from "react";
import { Maximize2, Minus, X } from "lucide-react";
import type { CommandDefinition, SaveStatus } from "../../app/types";
import { APP_NAME } from "../../app/metadata";
import { getShortcutForCommand, menuGroups } from "../../command/shortcuts";
import type { ShortcutEntry } from "../../command/shortcuts";
import { formatTime } from "../../shared/markdown";
import { IconButton, menuKeyboard, cx } from "../../shared/ui";
import type { AppLanguage, appText } from "../../app/i18n";

type TextBundle = (typeof appText)[AppLanguage];

type WindowChromeProps = {
  t: TextBundle;
  menuBarRef: RefObject<HTMLElement>;
  openMenuId: string | null;
  commands: Record<string, CommandDefinition>;
  shortcuts: ShortcutEntry[];
  saveStatus: SaveStatus;
  dirty?: boolean;
  english?: boolean;
  saveError: string | null;
  savedAt: Date | null;
  hasActiveDocument: boolean;
  windowActionPending: "minimize" | "maximize" | "close" | null;
  onChromeMouseDown: (event: ReactMouseEvent<HTMLElement>) => void;
  onChromeDoubleClick: (event: ReactMouseEvent<HTMLElement>) => void;
  onWindowAction: (action: "minimize" | "maximize" | "close") => void;
  onOpenMenu: (value: string | null | ((current: string | null) => string | null)) => void;
  onDispatchCommand: (commandId: string) => void;
};

export function WindowChrome({
  t,
  menuBarRef,
  openMenuId,
  commands,
  shortcuts,
  saveStatus,
  dirty = false,
  english = false,
  saveError,
  savedAt,
  hasActiveDocument,
  windowActionPending,
  onChromeMouseDown,
  onChromeDoubleClick,
  onWindowAction,
  onOpenMenu,
  onDispatchCommand,
}: WindowChromeProps) {
  const statusText = hasActiveDocument
    ? saveError ?? (dirty ? (english ? "Unsaved changes" : "未保存修改") : saveStatus === "saved" ? t.status.saved : "")
    : t.status.noDocument;
  const saveTitle = saveError ?? (savedAt ? `${english ? "Last saved" : "上次保存"} ${formatTime(savedAt)}` : statusText);
  useEffect(() => {
    const close = (event: Event) => { if ((event as CustomEvent).detail !== "titlebar") onOpenMenu(null); };
    window.addEventListener("serein-menu-open", close);
    return () => window.removeEventListener("serein-menu-open", close);
  }, [onOpenMenu]);
  useEffect(() => {
    if (openMenuId) window.dispatchEvent(new CustomEvent("serein-menu-open", { detail: "titlebar" }));
  }, [openMenuId]);

  return (
    <div className="app-chrome">
      <header
        className="window-titlebar"
        aria-label={t.aria.titlebar}
        onMouseDown={onChromeMouseDown}
        onDoubleClick={onChromeDoubleClick}
      >
        <div className="window-brand" title={APP_NAME} data-tauri-drag-region>
          <span className="serein-brand-mark" aria-hidden="true">Sy</span>
          <strong className="window-title">{APP_NAME}</strong>
        </div>

        <nav
          ref={menuBarRef}
          className="menu-bar command-bar"
          aria-label={t.aria.appMenu}
          onMouseLeave={() => onOpenMenu(null)}
        >
          <div className="command-bar-left">
            <nav className="main-menu" role="menubar" aria-label={t.aria.mainMenu}>
              {menuGroups.map((group) => (
                <div key={group.id} className="menu-root">
                  <button
                    type="button"
                    role="menuitem" aria-haspopup="menu"
                    tabIndex={openMenuId ? openMenuId === group.id ? 0 : -1 : menuGroups[0].id === group.id ? 0 : -1}
                    onFocus={() => { if (openMenuId) onOpenMenu(group.id); }}
                    aria-expanded={openMenuId === group.id}
                    className={cx("menu-root-button", openMenuId === group.id && "open")}
                    onMouseDown={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      onOpenMenu(group.id);
                      const root = event.currentTarget.parentElement;
                      requestAnimationFrame(() => root?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')?.focus());
                    }}
                    onMouseEnter={() => onOpenMenu((current) => (current ? group.id : current))}
                    onKeyDown={(event) => {
                      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                        event.preventDefault();
                        const roots = Array.from(event.currentTarget.closest('.main-menu')?.querySelectorAll<HTMLButtonElement>('.menu-root-button') ?? []);
                        roots[(roots.indexOf(event.currentTarget) + (event.key === "ArrowRight" ? 1 : -1) + roots.length) % roots.length]?.focus();
                        return;
                      }
                      if (!["Enter", " ", "ArrowDown", "ArrowUp"].includes(event.key)) return;
                      event.preventDefault();
                      onOpenMenu(group.id);
                    }}
                  >
                    {t.menuGroups[group.id as keyof typeof t.menuGroups] ?? group.label}
                  </button>
                  {openMenuId === group.id ? (
                    <div className="menu-popover" role="menu" onKeyDown={event => menuKeyboard(event, () => {
                      onOpenMenu(null); event.currentTarget.parentElement?.querySelector<HTMLButtonElement>('.menu-root-button')?.focus();
                    })}>
                      {group.items.map((item) => {
                        const command = item.commandId ? commands[item.commandId] : null;
                        const disabled = item.disabled || !command?.enabled;

                        return (
                          <button
                            key={`${group.id}-${item.label}`}
                            type="button"
                            role="menuitem"
                            disabled={disabled}
                            onMouseDown={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                            }}
                            onClick={() => {
                              if (item.commandId) {
                                onDispatchCommand(item.commandId);
                                onOpenMenu(null);
                              }
                            }}
                          >
                            <span>{item.commandId ? (t.commandLabels[item.commandId as keyof typeof t.commandLabels] ?? item.label) : item.label}</span>
                            <kbd>{getShortcutForCommand(shortcuts, item.commandId)}</kbd>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ))}
            </nav>
          </div>

          <div className="titlebar-drag-region" data-tauri-drag-region />
          <div className="menu-status">
            {statusText ? <span className="menu-save-status" title={saveTitle} data-error={!!saveError}>{statusText}</span> : null}
          </div>
        </nav>
        <div
          className="window-controls"
          aria-label={t.aria.windowControls}
          onMouseDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <IconButton
            icon={<Minus size={14} />}
            label={t.aria.minimize}
            disabled={windowActionPending === "close"}
            onClick={() => onWindowAction("minimize")}
          />
          <IconButton
            icon={<Maximize2 size={13} />}
            label={t.aria.maximize}
            disabled={windowActionPending === "close"}
            onClick={() => onWindowAction("maximize")}
          />
          <IconButton
            className="close"
            icon={<X size={14} />}
            label={t.aria.closeWindow}
            disabled={windowActionPending !== null}
            onClick={() => onWindowAction("close")}
          />
        </div>
      </header>
    </div>
  );
}
