import type { CanvasView } from "./viewState.js";

export const viewportTransform = (view: CanvasView) => `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.zoom})`;

export function wheelPixels(event: Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode">, pageHeight: number) {
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pageHeight : 1;
  return { x: event.deltaX * unit, y: event.deltaY * unit };
}

// One transform owner for both HTML topics and SVG edges. React receives only
// settled snapshots; direct manipulation never rerenders the topic tree.
export class MindmapViewport {
  private current: CanvasView;
  target: CanvasView;
  private frame = 0;
  private animation: Animation | null = null;
  private queuedAnimation = false;
  private disposed = false;
  private readonly win: Window;

  constructor(private element: HTMLElement, initial: CanvasView, private commit: (view: CanvasView) => void) {
    this.current = this.target = initial;
    this.win = element.ownerDocument.defaultView!;
    this.paint(initial);
  }

  read() {
    if (this.animation) {
      const matrix = new DOMMatrixReadOnly(this.win.getComputedStyle(this.element).transform);
      return { x: matrix.m41, y: matrix.m42, zoom: matrix.a };
    }
    return this.current;
  }

  set(value: CanvasView | ((current: CanvasView) => CanvasView), animate = false) {
    const next = typeof value === "function" ? value(animate ? this.target : this.read()) : value;
    if (next === this.target) return;
    if (!animate) {
      this.stop(false);
      this.current = this.target = next;
      this.paint(next); this.commit(next);
      return;
    }
    this.target = next;
    this.queue(true);
  }

  move(view: CanvasView) {
    if (this.animation) this.stop(false);
    this.current = this.target = view;
    this.queue(false);
  }

  private queue(animate: boolean) {
    this.queuedAnimation = animate;
    if (this.frame) return;
    this.element.style.willChange = "transform";
    this.frame = this.win.requestAnimationFrame(() => {
      this.frame = 0;
      if (this.queuedAnimation) this.animate();
      else this.paint(this.current);
    });
  }

  private paint(view: CanvasView) { this.element.style.transform = viewportTransform(view); }

  private animate() {
    const from = this.read();
    const destination = this.target;
    this.animation?.cancel(); this.animation = null;
    this.current = from; this.paint(from);
    if (this.win.matchMedia("(prefers-reduced-motion: reduce)").matches || !this.element.animate) {
      this.current = this.target; this.paint(this.current);
      this.element.style.willChange = ""; this.commit(this.current);
      return;
    }
    const animation = this.element.animate([
      { transform: viewportTransform(from) }, { transform: viewportTransform(destination) },
    ], { duration: 180, easing: "cubic-bezier(.22,1,.36,1)", fill: "forwards" });
    this.animation = animation;
    animation.onfinish = () => {
      if (this.disposed || this.animation !== animation) return;
      this.current = destination; this.paint(this.current);
      animation.cancel(); this.animation = null;
      if (this.frame) return;
      this.element.style.willChange = ""; this.commit(this.current);
    };
  }

  stop(commit = true) {
    const current = this.read();
    if (this.frame) this.win.cancelAnimationFrame(this.frame);
    this.frame = 0; this.animation?.cancel(); this.animation = null;
    this.current = this.target = current;
    this.paint(current); this.element.style.willChange = "";
    if (commit && !this.disposed) this.commit(current);
    return current;
  }

  destroy() { this.disposed = true; this.stop(false); }
}
