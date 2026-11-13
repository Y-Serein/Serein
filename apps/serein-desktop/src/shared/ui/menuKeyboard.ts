import type { KeyboardEvent } from "react";

/** Navigate only the current menu; nested menus keep their own focus order. */
export function menuKeyboard(event: KeyboardEvent<HTMLElement>, close: () => void) {
  const menu = event.currentTarget;
  const items = Array.from(menu.querySelectorAll<HTMLElement>('[role^="menuitem"]'))
    .filter(item => item.closest('[role="menu"]') === menu && !item.hasAttribute("disabled") && item.getClientRects().length > 0);
  const index = items.indexOf(document.activeElement as HTMLElement);
  let next: number | null = null;
  if (event.key === "ArrowDown") next = (index + 1) % items.length;
  if (event.key === "ArrowUp") next = (index - 1 + items.length) % items.length;
  if (event.key === "Home") next = 0;
  if (event.key === "End") next = items.length - 1;
  if (event.key === "Escape") {
    event.preventDefault(); event.stopPropagation(); close(); return;
  }
  if (next !== null && items.length) {
    event.preventDefault(); event.stopPropagation(); items[next]?.focus();
  }
}
