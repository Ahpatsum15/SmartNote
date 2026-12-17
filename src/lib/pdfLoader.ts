import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";
// @ts-expect-error -- pdf.worker.min.mjs exports WorkerMessageHandler without a separate .d.ts
import * as pdfjsWorkerModule from "pdfjs-dist/legacy/build/pdf.worker.min.mjs";

/**
 * Register `WorkerMessageHandler` directly on `globalThis.pdfjsWorker`.
 * PDF.js automatically detects `globalThis.pdfjsWorker.WorkerMessageHandler` and
 * runs its zero-network `LoopbackPort` transport — eliminating `.mjs` MIME errors,
 * `capacitor://localhost` WKWebView custom-scheme Worker blocks, and subpath 404s.
 */
const g = globalThis as typeof globalThis & {
  pdfjsWorker?: { WorkerMessageHandler?: unknown };
};
if (pdfjsWorkerModule?.WorkerMessageHandler) {
  g.pdfjsWorker = {
    WorkerMessageHandler: pdfjsWorkerModule.WorkerMessageHandler,
  };
}

export { pdfjsLib };
export type PDFDocumentProxy = pdfjsLib.PDFDocumentProxy;
export type RenderTask = pdfjsLib.RenderTask;

/**
 * Safely copies any ArrayBuffer / TypedArray into a fresh standalone Uint8Array
 * so PDF.js parsing never detaches the vault's stored buffer.
 */
export function clonePdfBytes(raw: ArrayBuffer | ArrayBufferView | null | undefined): Uint8Array {
  if (!raw) {
    throw new Error("PDF data buffer is missing or empty.");
  }
  if (raw instanceof Uint8Array) {
    if (raw.byteLength === 0) throw new Error("Selected PDF file is empty (0 bytes).");
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    return copy;
  }
  if (ArrayBuffer.isView(raw)) {
    if (raw.byteLength === 0) throw new Error("Selected PDF file is empty (0 bytes).");
    const view = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    return copy;
  }
  if (raw instanceof ArrayBuffer) {
    if (raw.byteLength === 0) throw new Error("Selected PDF file is empty (0 bytes).");
    return new Uint8Array(raw.slice(0));
  }
  throw new Error("Unsupported PDF binary format.");
}

/**
 * Reads a `File` / `Blob` into a guaranteed non-detached `ArrayBuffer` (with FileReader fallback
 * for iOS/iPadOS security-scoped Files picker blobs).
 */
export async function readFileAsArrayBuffer(file: Blob): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") {
    try {
      const buf = await file.arrayBuffer();
      if (buf && buf.byteLength > 0) return buf;
    } catch {
      // Fall back to FileReader below
    }
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer && reader.result.byteLength > 0) {
        resolve(reader.result);
      } else {
        reject(new Error("Selected PDF file is empty or unreadable."));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("Could not read PDF file."));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Resolves a trailing-slash base URL for bundled PDF.js runtime assets (`wasm`, `cmaps`,
 * `standard_fonts`, `iccs`) so decoders work cleanly on localhost, subpath deploys,
 * HTTPS tunnels, offline PWAs, and Capacitor iOS (`capacitor://localhost`).
 */
export function resolvePdfAssetBaseUrl(
  subpath: "wasm" | "cmaps" | "standard_fonts" | "iccs"
): string {
  const rawBase =
    (typeof import.meta !== "undefined" && import.meta.env?.BASE_URL) || "/";
  const normalizedBase = rawBase.endsWith("/") ? rawBase : `${rawBase}/`;
  const rel = `${normalizedBase}pdfjs/${subpath}/`;

  if (typeof document !== "undefined" && document.baseURI) {
    try {
      const resolved = new URL(rel, document.baseURI).href;
      return resolved.endsWith("/") ? resolved : `${resolved}/`;
    } catch {
      // Fall through to window.location.href
    }
  }
  if (typeof window !== "undefined" && window.location?.href) {
    try {
      const resolved = new URL(rel, window.location.href).href;
      return resolved.endsWith("/") ? resolved : `${resolved}/`;
    } catch {
      // Fall through to relative path
    }
  }
  return rel;
}

/**
 * Opens a PDF document reliably across HTTP(S), PWA Service Workers, and Capacitor iOS,
 * including legacy scanned papers using CCITTFaxDecode, JBIG2Decode, JPXDecode (JPEG2000),
 * ICC color profiles, CMaps, and non-embedded PostScript Standard 14 fonts.
 */
export function createPdfLoadingTask(raw: ArrayBuffer | ArrayBufferView) {
  const bytes = clonePdfBytes(raw);
  return pdfjsLib.getDocument({
    data: bytes,
    wasmUrl: resolvePdfAssetBaseUrl("wasm"),
    cMapUrl: resolvePdfAssetBaseUrl("cmaps"),
    cMapPacked: true,
    standardFontDataUrl: resolvePdfAssetBaseUrl("standard_fonts"),
    iccUrl: resolvePdfAssetBaseUrl("iccs"),
    useSystemFonts: true,
  });
}

/**
 * Computes a WebKit-safe devicePixelRatio so `width * height` never exceeds
 * iPadOS Safari's 16.7-megapixel canvas backing-store limit (which otherwise
 * silently turns large or zoomed PDF pages into a 0x0 white canvas).
 */
export function computeSafeCanvasDpr(cssWidth: number, cssHeight: number, maxDpr = 2.25): number {
  const rawDpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const capped = Math.min(rawDpr, maxDpr);
  const MAX_CANVAS_PIXELS = 11_500_000;
  const area = Math.max(1, cssWidth * cssHeight);
  const maxSafeByArea = Math.sqrt(MAX_CANVAS_PIXELS / area);
  return Math.max(0.75, Math.min(capped, maxSafeByArea));
}
