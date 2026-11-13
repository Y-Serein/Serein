import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { menuKeyboard } from "./menuKeyboard";
import { cx } from "./classNames";

type Props = {
  label: string;
  title?: string;
  trigger: ReactNode;
  children: (close: () => void) => ReactNode;
  side?: "top" | "bottom";
  className?: string;
  popupRole?: "menu" | "dialog";
  panelClassName?: string;
};

export function PopoverMenu({ label, title, trigger, children, side = "bottom", className, popupRole = "menu", panelClassName }: Props) {
  const [open, setOpen] = useState(false);
  const [present, setPresent] = useState(false);
  const [entered, setEntered] = useState(false);
  const [position, setPosition] = useState({ left: 0, top: 0 });
  const anchor = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const keyboard = useRef(false);
  const id = useId();
  const close = (restore = false) => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && panel.current?.contains(active) && active.matches('input, textarea')) active.blur();
    setOpen(false);
    if (restore) anchor.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    const instant = keyboard.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (open) {
      setPresent(true);
      if (instant) { setEntered(true); return; }
      const frame = requestAnimationFrame(() => setEntered(true));
      return () => cancelAnimationFrame(frame);
    }
    setEntered(false);
    if (!panel.current) return;
    if (instant) { setPresent(false); return; }
    const timeout = window.setTimeout(() => setPresent(false), 120);
    return () => window.clearTimeout(timeout);
  }, [open]);
  useLayoutEffect(() => { if (panel.current) panel.current.inert = !open; }, [open, present]);
  useLayoutEffect(() => {
    if (!open || !present || !anchor.current || !panel.current) return;
    const rect = anchor.current.getBoundingClientRect();
    const box = { width: panel.current.offsetWidth, height: panel.current.offsetHeight };
    setPosition({
      left: Math.max(8, Math.min(rect.right - box.width, window.innerWidth - box.width - 8)),
      top: Math.max(8, Math.min(side === "top" ? rect.top - box.height - 5 : rect.bottom + 5, window.innerHeight - box.height - 8)),
    });
    if (keyboard.current) panel.current.querySelector<HTMLElement>(popupRole === 'dialog' ? 'input, button:not([disabled])' : '[role^="menuitem"]:not([disabled])')?.focus();
  }, [open, present, side]);
  useEffect(() => {
    if (!open) return;
    window.dispatchEvent(new CustomEvent("serein-menu-open", { detail: id }));
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !anchor.current?.contains(event.target) && !panel.current?.contains(event.target)) close();
    };
    const other = (event: Event) => { if ((event as CustomEvent).detail !== id) close(); };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); keyboard.current = true; close(true); }
    };
    const reposition = () => close(keyboard.current);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("serein-menu-open", other);
    window.addEventListener("resize", reposition);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("serein-menu-open", other);
      window.removeEventListener("resize", reposition);
    };
  }, [open, id]);
  return <>
    <button ref={anchor} type="button" className={cx("popover-menu-trigger", className)}
      aria-label={label} title={title ?? label} aria-haspopup={popupRole} aria-expanded={open} aria-controls={open ? id : undefined}
      data-open={open} onMouseDown={event => event.preventDefault()}
      onClick={event => { keyboard.current = event.detail === 0; if (open) close(keyboard.current); else setOpen(true); }}
      onKeyDown={event => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault(); keyboard.current = true; setOpen(true);
        }
      }}>{trigger}</button>
    {present ? createPortal(<div ref={panel} id={id} className={cx("serein-popover-menu", panelClassName)} role={popupRole} aria-label={label} aria-hidden={!open} data-open={entered && open} data-instant={keyboard.current}
      data-side={side} style={position} onBlur={event => {
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget) && !anchor.current?.contains(event.relatedTarget)) close();
      }} onKeyDown={event => { if (popupRole === "menu") menuKeyboard(event, () => close(true)); }}>
      {children(() => close(keyboard.current))}
    </div>, anchor.current?.closest(".desktop-shell") ?? document.body) : null}
  </>;
}
