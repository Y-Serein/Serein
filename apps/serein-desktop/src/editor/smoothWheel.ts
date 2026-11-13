import Lenis from "lenis";
import { Facet } from "@codemirror/state";
import type { EditorScrollMode } from "../app/types";
import { isVerticalWheel, wheelDuration, reversesWheelTarget } from "./wheelInput";

export const smoothWheelMode = Facet.define<EditorScrollMode, EditorScrollMode>({ combine: values => values[0] ?? "standard" });
import { ViewPlugin, type EditorView, type ViewUpdate } from "@codemirror/view";

// Lenis owns wheel interpolation only. CodeMirror keeps its native scrollDOM,
// virtualization, history and selection; input/navigation cancels interpolation.
export const textBufferSmoothWheel = ViewPlugin.fromClass(class {
  private lenis: Lenis;
  private frame = 0;
  private disposed = false;
  private readonly win: Window;
  private readonly observer: IntersectionObserver;

  constructor(private view: EditorView) {
    this.win = view.dom.ownerDocument.defaultView!;
    this.lenis = new Lenis({
      wrapper: view.scrollDOM, content: view.contentDOM, eventsTarget: view.scrollDOM,
      autoRaf: false, smoothWheel: true, syncTouch: false, overscroll: false,
      duration: wheelDuration(view.state.facet(smoothWheelMode)), lerp: 0, easing: t => 1 - Math.pow(1 - t, 3),
      // This explicit editor preference controls wheel motion. The system's
      // reduced-motion CSS (especially CodeMirror gap layout) remains intact.
      respectReducedMotion: false,
      virtualScroll: ({ event }) => {
        if (event.type !== "wheel" || event.ctrlKey || event.metaKey || (event as WheelEvent).shiftKey) {
          this.cancel(); return false;
        }
        const wheel = event as WheelEvent;
        const mode = this.view.state.facet(smoothWheelMode);
        if (mode === "direct" || !isVerticalWheel(wheel)) {
          this.cancel(); return false;
        }
        this.lenis.options.duration = wheelDuration(mode);
        // A reverse gesture starts at the visible position, not an old target
        // that may still lie beyond the viewport in the previous direction.
        if (reversesWheelTarget(this.lenis.actualScroll, this.lenis.targetScroll, wheel.deltaY)) this.cancel();
        return true;
      },
      prevent: node => node.matches("input, textarea, select, [data-lenis-prevent]"),
    });
    this.lenis.on("virtual-scroll", () => {
      // The library applies the wheel target after this callback. One scheduled
      // frame starts interpolation; idle and hidden editors have no RAF loop.
      if (!this.frame) {
        // The clock sleeps while idle. Rebase it before the library starts a
        // new wheel tween, so an idle gap cannot finish that tween in one frame.
        this.lenis.raf(this.win.performance.now());
        this.frame = this.win.requestAnimationFrame(this.tick);
      }
    });
    this.win.addEventListener("pointerdown", this.cancel, true);
    this.win.addEventListener("keydown", this.cancel, true);
    this.win.addEventListener("blur", this.cancel);
    view.dom.ownerDocument.addEventListener("visibilitychange", this.onVisibility);
    this.observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) this.cancel();
    });
    this.observer.observe(view.dom);
  }

  private tick = (time: number) => {
    this.frame = 0;
    if (this.disposed) return;
    this.lenis.raf(time);
    if (this.lenis.isScrolling === "smooth") {
      this.view.scrollDOM.dataset.smoothScrolling = "true";
      this.frame = this.win.requestAnimationFrame(this.tick);
    } else delete this.view.scrollDOM.dataset.smoothScrolling;
  };

  private onVisibility = () => { if (this.view.dom.ownerDocument.hidden) this.cancel(); };

  private cancel = () => {
    if (this.frame) this.win.cancelAnimationFrame(this.frame);
    this.frame = 0;
    // Public lifecycle methods stop the current interpolation and resync to the
    // actual native position, including an external outline/history scroll.
    this.lenis.stop(); this.lenis.start();
    delete this.view.scrollDOM.dataset.smoothScrolling;
  };

  update(update: ViewUpdate) {
    if (update.docChanged || update.selectionSet || update.transactions.some(transaction => transaction.reconfigured)) {
      this.cancel(); this.lenis.resize();
    }
  }

  destroy() {
    this.disposed = true; this.cancel(); this.observer.disconnect();
    this.win.removeEventListener("pointerdown", this.cancel, true);
    this.win.removeEventListener("keydown", this.cancel, true);
    this.win.removeEventListener("blur", this.cancel);
    this.view.dom.ownerDocument.removeEventListener("visibilitychange", this.onVisibility);
    this.lenis.destroy();
  }
});
