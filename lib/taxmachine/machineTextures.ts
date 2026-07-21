/**
 * Live canvas-texture handles for the TaxMachine model. Each factory returns a
 * THREE.CanvasTexture plus redraw methods so the experience page can update
 * the machine's surfaces (LCD, output sheet, space-bar label) at runtime.
 */
import * as THREE from "three";
import { renderAudioRowCanvas } from "@/lib/audioWaveform";

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}

function makeTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------------------------------------------------------------- LCD

export interface LcdTextureHandle {
  texture: THREE.CanvasTexture;
  /** Redraw the backlit LCD with one or two lines of segmented text. */
  setLines(line1: string, line2?: string): void;
}

export function createLcdTexture(): LcdTextureHandle {
  const canvas = makeCanvas(512, 128);
  const g = canvas.getContext("2d")!;
  const texture = makeTexture(canvas);

  const setLines = (line1: string, line2?: string) => {
    g.fillStyle = "#93a487";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = "#1d241b";
    g.font = "bold 34px 'Courier New', monospace";
    if (line2 !== undefined) {
      g.fillText(line1, 18, 52);
      g.fillText(line2, 18, 100);
    } else {
      g.fillText(line1, 18, 78);
    }
    texture.needsUpdate = true;
  };

  setLines("SENDING: PAGE 1/3…", "TO: +1-212-555-0199");
  return { texture, setLines };
}

// ---------------------------------------------------------------- feed sheet

export interface FeedSheetFields {
  address1: string;
  address2: string;
  address3: string;
  dear: string;
}

export interface FeedSheetHandle {
  texture: THREE.CanvasTexture;
  /** Redraw the empty letter: right-aligned address block + greeting. */
  setFields(fields: FeedSheetFields): void;
}

/** The blank letter feeding into the platen — address block + greeting only. */
export function createFeedSheetTexture(): FeedSheetHandle {
  const canvas = makeCanvas(512, 384);
  const g = canvas.getContext("2d")!;
  const texture = makeTexture(canvas);

  const setFields = (fields: FeedSheetFields) => {
    g.fillStyle = "#f5f2ea";
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.fillStyle = "#8a8474";
    g.font = "15px monospace";
    g.textAlign = "right";
    [fields.address1, fields.address2, fields.address3].forEach((line, i) => {
      if (line) g.fillText(line, canvas.width - 34, 44 + i * 24);
    });
    g.textAlign = "left";
    if (fields.dear) g.fillText(fields.dear, 34, 140);
    texture.needsUpdate = true;
  };

  setFields({ address1: "", address2: "", address3: "", dear: "" });
  return { texture, setFields };
}

// ---------------------------------------------------------------- output sheet

export interface OutputSheetHandle {
  texture: THREE.CanvasTexture;
  canvas: HTMLCanvasElement;
  /**
   * Render the accumulated audio as a full page of stacked waveform rows
   * (top-to-bottom, so the sheet fills as it "prints"), with optional
   * header/footer. Rows reflow to always fit the whole utterance.
   */
  drawFromAudio(
    audio: Float32Array,
    sampleRate: number,
    opts?: { header?: string; footer?: string },
  ): void;
  /** Blank paper. */
  reset(): void;
}

// Sheet mesh is 4.6 wide × 5.0 long → keep the canvas at the same aspect.
const SHEET_W = 768;
const SHEET_H = 835;
const PAD_X = 72;
const PAD_TOP = 96;
const PAD_BOTTOM = 78;
const ROW_H = 30;
const LINE_STEP = 40;

export function createOutputSheetTexture(): OutputSheetHandle {
  const canvas = makeCanvas(SHEET_W, SHEET_H);
  const g = canvas.getContext("2d")!;
  const texture = makeTexture(canvas);

  const paintBase = () => {
    g.fillStyle = "#f5f2ea";
    g.fillRect(0, 0, SHEET_W, SHEET_H);
  };

  const reset = () => {
    paintBase();
    texture.needsUpdate = true;
  };

  const drawFromAudio: OutputSheetHandle["drawFromAudio"] = (audio, sampleRate, opts) => {
    paintBase();
    const contentW = SHEET_W - PAD_X * 2;
    const usableH = SHEET_H - PAD_TOP - PAD_BOTTOM;
    const maxRows = Math.max(1, Math.floor(usableH / LINE_STEP));
    // ~0.75s per row, but stretch so the whole utterance always fits the page.
    const baseSpr = Math.round(0.75 * sampleRate);
    const spr = Math.max(baseSpr, Math.ceil(audio.length / maxRows));
    const rowCount = Math.min(maxRows, Math.max(1, Math.ceil(audio.length / spr)));

    g.fillStyle = "#5a5648";
    if (opts?.header) {
      g.font = "bold 22px monospace";
      g.fillText(opts.header, PAD_X, 56);
    }
    for (let i = 0; i < rowCount; i++) {
      const chunk = audio.subarray(i * spr, Math.min((i + 1) * spr, audio.length));
      if (chunk.length < sampleRate * 0.04) continue;
      const rc = renderAudioRowCanvas({
        audio: chunk,
        widthPx: contentW,
        heightPx: ROW_H,
        fg: "#2b2822",
      });
      g.drawImage(rc, PAD_X, PAD_TOP + i * LINE_STEP);
    }
    if (opts?.footer) {
      g.fillStyle = "#8a8474";
      g.font = "16px monospace";
      g.fillText(opts.footer, PAD_X, SHEET_H - 42);
    }
    texture.needsUpdate = true;
  };

  reset();
  return { texture, canvas, drawFromAudio, reset };
}

// ---------------------------------------------------------------- space-bar label

export interface SpaceBarHandle {
  texture: THREE.CanvasTexture;
  /** Print a label ("START") on the space bar, or null to clear it. */
  setLabel(text: string | null): void;
}

export function createSpaceBarTexture(): SpaceBarHandle {
  // Transparent overlay canvas matching the space bar's top-face aspect (5.2×0.85).
  const canvas = makeCanvas(512, 84);
  const g = canvas.getContext("2d")!;
  const texture = makeTexture(canvas);

  const setLabel = (text: string | null) => {
    g.clearRect(0, 0, canvas.width, canvas.height);
    if (text) {
      g.fillStyle = "#2c2b28";
      g.font = "600 52px 'Helvetica Neue', Arial, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
    }
    texture.needsUpdate = true;
  };

  setLabel(null);
  return { texture, setLabel };
}
