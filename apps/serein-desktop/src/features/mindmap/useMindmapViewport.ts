import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { select } from "d3-selection";
import { zoom, zoomIdentity } from "d3-zoom";
import type { CanvasView } from "./viewState";
import { MindmapViewport, wheelPixels } from "./viewport";

export function useMindmapViewport(initial: CanvasView) {
  const stageRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<MindmapViewport | null>(null);
  const lastViewRef = useRef(initial);
  const [view, commit] = useState(initial);
  const synchronizeRef = useRef<(view: CanvasView) => void>(() => {});
  const read = useCallback(() => viewportRef.current?.read() ?? lastViewRef.current, []);
  const setView = useCallback((value: CanvasView | ((view: CanvasView) => CanvasView), animate = false) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.set(value, animate); synchronizeRef.current(viewport.target);
  }, []);
  const move = useCallback((value: CanvasView) => {
    viewportRef.current?.move(value); synchronizeRef.current(value);
  }, []);
  const stop = useCallback(() => {
    const current = viewportRef.current?.stop() ?? lastViewRef.current;
    synchronizeRef.current(current); return current;
  }, []);

  useLayoutEffect(() => {
    const stage = stageRef.current!, world = worldRef.current!;
    const viewport = new MindmapViewport(world, view, current => { lastViewRef.current = current; commit(current); });
    viewportRef.current = viewport;
    let synchronizing = false;
    const selection = select(stage);
    const behavior = zoom<HTMLDivElement, unknown>().scaleExtent([.02, 3])
      .filter((event: WheelEvent) => event.type === "wheel" && (event.ctrlKey || event.metaKey) && !event.button)
      // Ctrl+wheel is the app's zoom gesture. Avoid D3's default 10x pinch
      // multiplier for a physical mouse, and normalize all wheel units.
      .wheelDelta((event: WheelEvent) => -wheelPixels(event, stage.clientHeight).y * .00125)
      .on("zoom", event => {
        if (!synchronizing) viewport.set({ x: event.transform.x, y: event.transform.y, zoom: event.transform.k }, true);
      });
    selection.call(behavior).on("dblclick.zoom", null);
    synchronizeRef.current = current => {
      synchronizing = true;
      selection.call(behavior.transform, zoomIdentity.translate(current.x, current.y).scale(current.zoom));
      synchronizing = false;
    };
    synchronizeRef.current(view);
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) { event.preventDefault(); return; }
      if (event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.closest(".mindmap-code-preview, input, textarea, select")) return;
      event.preventDefault();
      const delta = wheelPixels(event, stage.clientHeight);
      viewport.set(current => ({ ...current, x: current.x - delta.x, y: current.y - delta.y }), true);
      synchronizeRef.current(viewport.target);
    };
    const onBlur = () => stop();
    const onVisibility = () => { if (document.hidden) stop(); };
    const onPointerDown = () => stop();
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    stage.addEventListener("wheel", onWheel, { passive: false });
    stage.addEventListener("keydown", onBlur, true);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", onBlur);
    document.addEventListener("visibilitychange", onVisibility);
    reducedMotion.addEventListener("change", onBlur);
    return () => {
      stage.removeEventListener("wheel", onWheel);
      stage.removeEventListener("keydown", onBlur, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibility);
      reducedMotion.removeEventListener("change", onBlur);
      selection.on(".zoom", null);
      lastViewRef.current = viewport.read(); viewport.destroy(); viewportRef.current = null;
      synchronizeRef.current = () => {};
    };
  }, []);

  return { stageRef, worldRef, view, setView, read, move, stop };
}
