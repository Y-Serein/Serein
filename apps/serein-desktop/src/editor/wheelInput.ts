// Delta units and fractional values do not identify the input device. Honor the
// chosen scroll mode for vertical input, including small/high-resolution wheels.
export function isVerticalWheel(event: Pick<WheelEvent, "deltaX" | "deltaY">) {
  return Number.isFinite(event.deltaY) && event.deltaY !== 0 && Math.abs(event.deltaY) > Math.abs(event.deltaX);
}

export const wheelDuration = (mode: "direct" | "standard" | "soft") => mode === "soft" ? 0.32 : mode === "standard" ? 0.24 : 0;

export function reversesWheelTarget(actual: number, target: number, delta: number) {
  return Math.abs(target - actual) > 0.5 && delta !== 0 && Math.sign(target - actual) !== Math.sign(delta);
}
