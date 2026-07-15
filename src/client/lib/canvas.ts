/**
 * SCRAWL BRAWL — drawing capture (spec §3). Plain DOM canvas + pointer
 * events (not Phaser) so we get direct getImageData access without fighting
 * a WebGL renderer's pixel-readback path. Captures vector strokes AND
 * rasterizes to the 1-bit RASTER_SIZE mask the server traces.
 */
import type { DrawSubmission, Stroke, StrokePoint } from "../../shared/types";
import {
  CANVAS_LOGICAL_SIZE,
  MAX_POINTS_PER_STROKE,
  MAX_STROKES,
  POINTER_SAMPLE_MS,
  RASTER_ALPHA_THRESHOLD,
  RASTER_SIZE,
  STROKE_WIDTH,
} from "../../shared/constants";
import { strokeScratch } from "./inkSfx";

function quantize(v: number): number {
  return Math.max(0, Math.min(CANVAS_LOGICAL_SIZE, Math.round(v)));
}

export class DrawingSurface {
  private readonly ctx: CanvasRenderingContext2D;
  private strokes: Stroke[] = [];
  private currentStroke: Stroke | null = null;
  private lastSampleAt = 0;
  private lastScratchAt = 0;
  private drawing = false;
  private readonly onChange: (() => void) | undefined;

  constructor(private readonly canvas: HTMLCanvasElement, onChange?: () => void) {
    canvas.width = CANVAS_LOGICAL_SIZE;
    canvas.height = CANVAS_LOGICAL_SIZE;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("DrawingSurface: 2d context unavailable");
    this.ctx = ctx;
    this.onChange = onChange;
    this.paintBackground();

    canvas.addEventListener("pointerdown", this.handlePointerDown);
    canvas.addEventListener("pointermove", this.handlePointerMove);
    canvas.addEventListener("pointerup", this.handlePointerUp);
    canvas.addEventListener("pointercancel", this.handlePointerUp);
    canvas.addEventListener("pointerleave", this.handlePointerUp);
  }

  destroy(): void {
    this.canvas.removeEventListener("pointerdown", this.handlePointerDown);
    this.canvas.removeEventListener("pointermove", this.handlePointerMove);
    this.canvas.removeEventListener("pointerup", this.handlePointerUp);
    this.canvas.removeEventListener("pointercancel", this.handlePointerUp);
    this.canvas.removeEventListener("pointerleave", this.handlePointerUp);
  }

  private paintBackground(): void {
    this.ctx.fillStyle = "#f3e9d2";
    this.ctx.fillRect(0, 0, CANVAS_LOGICAL_SIZE, CANVAS_LOGICAL_SIZE);
  }

  clear(): void {
    this.strokes = [];
    this.currentStroke = null;
    this.paintBackground();
    this.onChange?.();
  }

  get strokeCount(): number {
    return this.strokes.length;
  }

  get isEmpty(): boolean {
    return this.strokes.length === 0;
  }

  get atStrokeCap(): boolean {
    return this.strokes.length >= MAX_STROKES;
  }

  private toLocalPoint(ev: PointerEvent): StrokePoint {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = CANVAS_LOGICAL_SIZE / rect.width;
    const scaleY = CANVAS_LOGICAL_SIZE / rect.height;
    const x = quantize((ev.clientX - rect.left) * scaleX);
    const y = quantize((ev.clientY - rect.top) * scaleY);
    return [x, y];
  }

  private handlePointerDown = (ev: PointerEvent): void => {
    if (this.atStrokeCap) return;
    ev.preventDefault();
    this.canvas.setPointerCapture(ev.pointerId);
    this.drawing = true;
    this.currentStroke = [this.toLocalPoint(ev)];
    this.lastSampleAt = performance.now();
    this.lastScratchAt = this.lastSampleAt;
    strokeScratch(0.55);
    const [x, y] = this.currentStroke[0]!;
    this.ctx.beginPath();
    this.ctx.moveTo(x, y);
  };

  private handlePointerMove = (ev: PointerEvent): void => {
    if (!this.drawing || !this.currentStroke) return;
    const now = performance.now();
    if (now - this.lastSampleAt < POINTER_SAMPLE_MS) return;
    if (this.currentStroke.length >= MAX_POINTS_PER_STROKE) return;
    this.lastSampleAt = now;
    const point = this.toLocalPoint(ev);
    const prev = this.currentStroke[this.currentStroke.length - 1];
    this.currentStroke.push(point);
    this.strokeLineTo(point);
    // Throttled paper scratch while the pen moves.
    if (now - this.lastScratchAt > 80) {
      this.lastScratchAt = now;
      let intensity = 0.28;
      if (prev) {
        const dist = Math.hypot(point[0] - prev[0], point[1] - prev[1]);
        intensity = Math.min(0.7, 0.22 + dist / 40);
      }
      strokeScratch(intensity);
    }
  };

  private strokeLineTo(point: StrokePoint): void {
    this.ctx.strokeStyle = "#1c1a16";
    this.ctx.lineWidth = STROKE_WIDTH;
    this.ctx.lineCap = "round";
    this.ctx.lineJoin = "round";
    this.ctx.lineTo(point[0], point[1]);
    this.ctx.stroke();
    this.ctx.beginPath();
    this.ctx.moveTo(point[0], point[1]);
  }

  private handlePointerUp = (ev: PointerEvent): void => {
    if (!this.drawing) return;
    this.drawing = false;
    if (this.canvas.hasPointerCapture(ev.pointerId)) this.canvas.releasePointerCapture(ev.pointerId);
    if (this.currentStroke && this.currentStroke.length >= 1) {
      // a tap with no movement still leaves a visible ink dot (spec: freehand strokes only)
      if (this.currentStroke.length === 1) {
        const [x, y] = this.currentStroke[0]!;
        this.ctx.beginPath();
        this.ctx.arc(x, y, STROKE_WIDTH / 2, 0, Math.PI * 2);
        this.ctx.fillStyle = "#1c1a16";
        this.ctx.fill();
      }
      this.strokes.push(this.currentStroke);
    }
    this.currentStroke = null;
    this.onChange?.();
  };

  /** Downsamples the live canvas to a RASTER_SIZE x RASTER_SIZE 1-bit mask, packed MSB-first per byte. */
  private rasterize(): string {
    const img = this.ctx.getImageData(0, 0, CANVAS_LOGICAL_SIZE, CANVAS_LOGICAL_SIZE);
    const total = RASTER_SIZE * RASTER_SIZE;
    const bytes = new Uint8Array(Math.ceil(total / 8));
    const scale = CANVAS_LOGICAL_SIZE / RASTER_SIZE;

    for (let ty = 0; ty < RASTER_SIZE; ty++) {
      for (let tx = 0; tx < RASTER_SIZE; tx++) {
        const sx = Math.min(CANVAS_LOGICAL_SIZE - 1, Math.floor((tx + 0.5) * scale));
        const sy = Math.min(CANVAS_LOGICAL_SIZE - 1, Math.floor((ty + 0.5) * scale));
        const idx = (sy * CANVAS_LOGICAL_SIZE + sx) * 4;
        const r = img.data[idx] ?? 255;
        const g = img.data[idx + 1] ?? 255;
        const b = img.data[idx + 2] ?? 255;
        // ink is dark on a cream background: luminance below threshold = foreground.
        const luminance = (r + g + b) / (3 * 255);
        const isInk = luminance < 1 - RASTER_ALPHA_THRESHOLD;
        if (!isInk) continue;
        const bitIndex = ty * RASTER_SIZE + tx;
        const byteIdx = bitIndex >> 3;
        const bitIdx = 7 - (bitIndex & 7);
        bytes[byteIdx] = (bytes[byteIdx] ?? 0) | (1 << bitIdx);
      }
    }
    return bytesToBase64(bytes);
  }

  toSubmission(): DrawSubmission {
    return {
      strokes: this.strokes,
      mask: this.rasterize(),
    };
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 1024;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}
