import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

export function CollapsibleRail({ visible, side, children }: { visible: boolean; side: "left" | "right"; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [present, setPresent] = useState(visible);
  useLayoutEffect(() => {
    const rail = ref.current;
    if (!rail) return;
    if (!visible && rail.contains(document.activeElement)) {
      document.querySelector<HTMLElement>(".workspace-center [role='tab']")?.focus({ preventScroll: true });
    }
    rail.inert = !visible;
    if (visible) setPresent(true);
  }, [visible]);
  useEffect(() => {
    if (visible) return;
    // Also covers cancelled transitions and zero-duration motion policies.
    const instant = matchMedia("(prefers-reduced-motion: reduce)").matches
      || ref.current?.closest("[data-input='keyboard']");
    const timer = window.setTimeout(() => setPresent(false), instant ? 0 : 280);
    return () => window.clearTimeout(timer);
  }, [visible]);
  return <div ref={ref} className={`workspace-rail-slot workspace-rail-${side}`} data-visible={visible} aria-hidden={!visible}
    onTransitionEnd={(event) => {
      if (event.target === event.currentTarget && event.propertyName === "opacity" && !visible) setPresent(false);
    }}>
    {visible || present ? children : null}
  </div>;
}
