/**
 * Compose the "sound letter" as a square, paper-textured image for the machine
 * page's viewer + download. Rows are the pre-rendered waveform canvases; this
 * module lays them out with generous padding and section spacing on a warm
 * paper background.
 */

import { canvasToPngBlob } from "./renderPng";
import { WATERMARK_COLS } from "./watermark";

/** Letter geometry (square). All values are canvas px. */
export const LETTER = {
  size: 2000,
  padTop: 300,
  padSide: 170,
  padBottom: 260,
  lineH: 116, // per-row vertical step
  rowH: 88, // waveform row canvas height
  gapAfterAddress: 170,
  gapAfterGreeting: 190,
  gapAfterBody: 210,
};
export const LETTER_CONTENT_W = LETTER.size - LETTER.padSide * 2;

export interface MachineLetterRow {
  canvas: HTMLCanvasElement;
  align: "left" | "right";
  /** extra px added after this row (section break). */
  gapAfter?: number;
}

/** Warm off-white paper: flat tint + prominent fibre grain + laid lines.
 *  (No vignette/edge darkening — lighting is even across the sheet.) */
function paintPaper(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = "#f2eee2";
  ctx.fillRect(0, 0, w, h);

  // fibre speckle — light + dark flecks, denser and more visible
  const flecks = Math.round((w * h) / 55);
  for (let i = 0; i < flecks; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    const a = Math.random() * 0.16;
    ctx.fillStyle =
      Math.random() < 0.5 ? `rgba(104,94,72,${a})` : `rgba(255,255,255,${a * 1.8})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // coarse "chips" — occasional larger fibre marks for tactile texture
  const chips = Math.round((w * h) / 5500);
  for (let i = 0; i < chips; i++) {
    const x = Math.random() * w;
    const y = Math.random() * h;
    ctx.fillStyle = `rgba(120,110,86,${0.05 + Math.random() * 0.06})`;
    ctx.fillRect(x, y, 1 + Math.random() * 3, 1 + Math.random() * 3);
  }

  // faint horizontal "laid" lines for a handmade-paper feel
  ctx.strokeStyle = "rgba(118,108,84,0.06)";
  ctx.lineWidth = 1;
  for (let y = 5; y < h; y += 5) {
    ctx.beginPath();
    ctx.moveTo(0, y + Math.sin(y * 0.05) * 0.6);
    ctx.lineTo(w, y - Math.sin(y * 0.04) * 0.6);
    ctx.stroke();
  }
}

/**
 * Compose the letter. Default format is square; if the rows don't fit the
 * square, the page grows taller (width fixed) so the whole letter shows.
 */
export function composeLetterCanvas(rows: MachineLetterRow[]): HTMLCanvasElement {
  const { size, padTop, padSide, padBottom, lineH } = LETTER;

  // measure the content to decide the page height
  let cursor = padTop;
  let contentBottom = padTop;
  for (const row of rows) {
    contentBottom = Math.max(contentBottom, cursor + row.canvas.height);
    cursor += lineH + (row.gapAfter ?? 0);
  }
  // Pad the height to a whole number of watermark blocks so the block grid's
  // aspect-derived row count re-rounds identically after a messaging app
  // rescales the image (see lib/watermark.ts).
  const blockPx = size / WATERMARK_COLS;
  const height = Math.ceil(Math.max(size, contentBottom + padBottom) / blockPx) * blockPx;

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2d context unavailable");
  paintPaper(ctx, size, height);

  const left = padSide;
  const right = size - padSide;
  let y = padTop;
  for (const row of rows) {
    const x = row.align === "right" ? right - row.canvas.width : left;
    ctx.drawImage(row.canvas, x, y);
    y += lineH + (row.gapAfter ?? 0);
  }
  return canvas;
}

export async function renderLetterPngBlob(rows: MachineLetterRow[]): Promise<Blob> {
  return canvasToPngBlob(composeLetterCanvas(rows));
}
