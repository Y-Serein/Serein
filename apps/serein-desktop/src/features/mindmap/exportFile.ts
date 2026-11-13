import { save } from "@tauri-apps/plugin-dialog";
import { writeExportFile } from "../../fs/tauriFs";

export type MindmapExportFormat = "svg" | "png" | "pdf" | "xmind";
export async function saveMindmapExport(blob: Blob, name: string, format: MindmapExportFormat): Promise<boolean> {
  if ((window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) {
    const path = await save({ defaultPath: name, filters: [{ name: format.toUpperCase(), extensions: [format] }] });
    if (!path) return false;
    const target = path.toLowerCase().endsWith(`.${format}`) ? path : `${path}.${format}`;
    await writeExportFile(target, format, Array.from(new Uint8Array(await blob.arrayBuffer())));
    return true;
  }
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = name;
    document.body.append(anchor); anchor.click(); anchor.remove();
  } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
  return true;
}

export function rasterizeMindmap(svg: string, scale: number): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const image = new Image();
    const timer = window.setTimeout(() => { URL.revokeObjectURL(url); reject(new Error("Image rendering timed out.")); }, 15000);
    const finish = () => { window.clearTimeout(timer); URL.revokeObjectURL(url); };
    image.onload = () => {
      try {
        const width = Math.ceil(image.naturalWidth * scale), height = Math.ceil(image.naturalHeight * scale);
        if (width > 16384 || height > 16384 || width * height > 32_000_000) throw new Error("Image exceeds the pixel limit. Use SVG or a smaller export scale.");
        const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Image canvas is unavailable.");
        context.drawImage(image, 0, 0, width, height); finish(); resolve(canvas);
      } catch (error) { finish(); reject(error); }
    };
    image.onerror = () => { finish(); reject(new Error("Could not render the diagram image.")); };
    image.src = url;
  });
}
export async function canvasPng(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG encoding failed.")), "image/png"));
}
export async function mindmapPdf(canvas: HTMLCanvasElement, tiled: boolean): Promise<Blob> {
  const { PDFDocument, pushGraphicsState, popGraphicsState, rectangle, clip, endPath } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const image = await pdf.embedPng(await (await canvasPng(canvas)).arrayBuffer());
  const width = 842, height = 595, margin = 24;
  const scale = tiled ? .375 : Math.min((width - margin * 2) / canvas.width, (height - margin * 2) / canvas.height);
  const imageWidth = canvas.width * scale, imageHeight = canvas.height * scale;
  const columns = tiled ? Math.ceil(imageWidth / (width - margin * 2)) : 1;
  const rows = tiled ? Math.ceil(imageHeight / (height - margin * 2)) : 1;
  if (columns * rows > 100) throw new Error("PDF exceeds the 100 page limit. Export SVG instead.");
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    const page = pdf.addPage([width, height]);
    page.pushOperators(pushGraphicsState(), rectangle(margin, margin, width - margin * 2, height - margin * 2), clip(), endPath());
    page.drawImage(image, { x: margin - column * (width - margin * 2), y: height - margin - imageHeight + row * (height - margin * 2), width: imageWidth, height: imageHeight });
    page.pushOperators(popGraphicsState());
  }
  return new Blob([new Uint8Array(await pdf.save())], { type: "application/pdf" });
}
