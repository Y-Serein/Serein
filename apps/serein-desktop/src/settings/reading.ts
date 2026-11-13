import type { AppSettings, EditorListStyle } from "../app/types";

export const readingPresets = {
  comfortable: { editorFontSize: 16, editorLineHeight: 1.7 },
  compact: { editorFontSize: 15, editorLineHeight: 1.55 },
} as const;

export function normalizeListStyle(value: unknown): EditorListStyle {
  return value === "source" || value === "squares" ? value : "circles";
}

export function normalizeEditorMeasure(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) return 42;
  return value === 0 ? 0 : Math.min(80, Math.max(24, Math.round(value)));
}

export function readingPresetFor(settings: Pick<AppSettings, "editorFontSize" | "editorLineHeight">) {
  return (Object.keys(readingPresets) as Array<keyof typeof readingPresets>).find(key => {
    const preset = readingPresets[key];
    return settings.editorFontSize === preset.editorFontSize
      && Math.abs(settings.editorLineHeight - preset.editorLineHeight) < 0.001;
  }) ?? "custom";
}
