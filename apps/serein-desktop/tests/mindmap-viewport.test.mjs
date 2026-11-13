import test from "node:test";
import assert from "node:assert/strict";
import { MindmapViewport, viewportTransform, wheelPixels } from "../.test-dist/features/mindmap/viewport.js";

function harness(reduced = false) {
  let id = 0;
  const frames = new Map(), snapshots = [], animations = [];
  const element = {
    style: { transform: "", willChange: "" },
    ownerDocument: { defaultView: {
      requestAnimationFrame: callback => { frames.set(++id, callback); return id; },
      cancelAnimationFrame: id => frames.delete(id),
      matchMedia: () => ({ matches: reduced }),
      getComputedStyle: () => ({ transform: element.style.transform }),
    } },
    animate: () => {
      const animation = { onfinish: null, cancel() { this.cancelled = true; } };
      animations.push(animation); return animation;
    },
  };
  const viewport = new MindmapViewport(element, { x: 0, y: 0, zoom: 1 }, value => snapshots.push(value));
  return { viewport, element, frames, snapshots, animations, tick() {
    const current = [...frames.values()]; frames.clear(); current.forEach(callback => callback(16));
  } };
}

test("normalizes pixel, line and page wheel input", () => {
  assert.deepEqual(wheelPixels({ deltaX: 2, deltaY: -3, deltaMode: 0 }, 800), { x: 2, y: -3 });
  assert.deepEqual(wheelPixels({ deltaX: 2, deltaY: -3, deltaMode: 1 }, 800), { x: 32, y: -48 });
  assert.deepEqual(wheelPixels({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 800), { x: 0, y: 800 });
});

test("coalesces a pointer burst into one transform and commits only on release", () => {
  const h = harness();
  for (let i = 1; i <= 100; i++) h.viewport.move({ x: i, y: i * 2, zoom: 1 });
  assert.equal(h.frames.size, 1); assert.equal(h.snapshots.length, 0);
  h.tick();
  assert.equal(h.element.style.transform, viewportTransform({ x: 100, y: 200, zoom: 1 }));
  h.viewport.stop();
  assert.deepEqual(h.snapshots, [{ x: 100, y: 200, zoom: 1 }]);
  assert.equal(h.element.style.willChange, "");
});

test("accumulates wheel targets without rendering intermediate React snapshots", () => {
  const h = harness();
  h.viewport.set(current => ({ ...current, y: current.y - 100 }), true);
  h.viewport.set(current => ({ ...current, y: current.y - 100 }), true);
  assert.equal(h.frames.size, 1); h.tick();
  assert.equal(h.animations.length, 1); assert.equal(h.snapshots.length, 0);
  h.animations[0].onfinish();
  assert.deepEqual(h.snapshots, [{ x: 0, y: -200, zoom: 1 }]);
  assert.equal(h.element.style.willChange, "");
});

test("reduced motion settles once and disposal cancels pending work", () => {
  const h = harness(true);
  h.viewport.set({ x: 10, y: 20, zoom: 2 }, true); h.tick();
  assert.equal(h.animations.length, 0);
  assert.deepEqual(h.snapshots, [{ x: 10, y: 20, zoom: 2 }]);
  h.viewport.move({ x: 30, y: 40, zoom: 2 }); h.viewport.destroy();
  assert.equal(h.frames.size, 0); assert.equal(h.snapshots.length, 1);
});

test("stopping an unpainted wheel target does not jump to its destination", () => {
  const h = harness();
  h.viewport.set({ x: 500, y: 600, zoom: 2 }, true);
  h.viewport.stop(); h.tick();
  assert.equal(h.frames.size, 0); assert.equal(h.animations.length, 0);
  assert.deepEqual(h.snapshots, [{ x: 0, y: 0, zoom: 1 }]);
});

test("interrupting animation preserves the displayed pose and ignores a stale finish", () => {
  const previous = globalThis.DOMMatrixReadOnly;
  globalThis.DOMMatrixReadOnly = class {
    constructor(value) {
      const [, x, y, zoom] = /translate3d\(([-\d.]+)px, ([-\d.]+)px, 0\) scale\(([-\d.]+)\)/.exec(value);
      this.m41 = Number(x); this.m42 = Number(y); this.a = Number(zoom);
    }
  };
  try {
    const h = harness();
    h.viewport.set({ x: 100, y: 200, zoom: 2 }, true); h.tick();
    const animation = h.animations[0];
    h.element.style.transform = viewportTransform({ x: 40, y: 80, zoom: 1.4 });
    assert.deepEqual(h.viewport.stop(), { x: 40, y: 80, zoom: 1.4 });
    assert.equal(animation.cancelled, true); animation.onfinish();
    assert.deepEqual(h.snapshots, [{ x: 40, y: 80, zoom: 1.4 }]);
    h.viewport.set({ x: 200, y: 400, zoom: 2 }, true); h.tick();
    const latest = h.animations[1]; h.viewport.destroy(); latest.onfinish();
    assert.equal(h.snapshots.length, 1); assert.equal(h.frames.size, 0);
  } finally {
    if (previous === undefined) delete globalThis.DOMMatrixReadOnly;
    else globalThis.DOMMatrixReadOnly = previous;
  }
});
