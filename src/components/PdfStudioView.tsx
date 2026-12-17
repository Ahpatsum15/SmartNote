import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpenCheck,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eraser,
  FilePlus2,
  FolderOpen,
  Hand,
  Highlighter,
  KeyRound,
  List,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  MousePointer,
  PenTool,
  Redo2,
  ScanSearch,
  Send,
  Sparkles,
  SquareDashedMousePointer,
  Trash2,
  Undo2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  CitationEntry,
  InkPoint,
  InkStroke,
  PdfAnnotationItem,
  PdfDocumentRecord,
} from "../types/vault";
import type { PDFDocumentProxy, RenderTask } from "../lib/pdfLoader";
import {
  detectScratchOut,
  drawInkStroke,
  drawInkStrokes,
  newId,
  recognizeShape,
  strokeHitTest,
  WIDTH_PRESETS,
} from "../lib/ink";
import type { PencilSettings } from "../lib/pencil";
import {
  AI_PROVIDER_META,
  askPdfAreaWithDocumentContext,
  hasConfiguredAiKey,
  loadAiConfig,
} from "../lib/aiClient";
import { AiProviderModal } from "./AiProviderModal";
import { LatexMath } from "./LatexMath";

type PdfTool = "select" | "marker" | "highlight" | "ask-ai" | "note" | "ink" | "eraser";
type NormRect = { x: number; y: number; w: number; h: number };

interface ExtractedTextBox {
  str: string;
  nx: number; // 0..1
  ny: number; // 0..1
  nw: number;
  nh: number;
}

interface AiChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

interface SelectedAiRegion {
  page: number;
  rect: NormRect;
  croppedDataUrl: string;
  selectedText: string;
  pageText: string;
}

export interface PdfStudioViewProps {
  pdfs: PdfDocumentRecord[];
  activePdfId: string;
  citations?: CitationEntry[];
  compact?: boolean;
  isFullScreen?: boolean;
  palmRejection?: boolean;
  pencilDetected?: boolean;
  pencilSettings?: PencilSettings;
  onTogglePalmRejection?: () => void;
  onDetectedApplePencil?: () => void;
  onGestureNotice?: (msg: string) => void;
  onToggleFullScreen?: () => void;
  onSelectPdf: (id: string) => void;
  onUploadPdf: (file: File) => Promise<void>;
  onUpdatePdfAnnotations: (pdfId: string, annotations: PdfAnnotationItem[]) => void;
  onLinkPdfCitation?: (pdfId: string, citationId: string | undefined) => void;
  onExtractToNote: (pdf: PdfDocumentRecord) => void;
  onSendExcerptToNote?: (quote: string, page: number, citeKey?: string) => void;
  onAppendMarkdownToNote?: (markdownBlock: string, page: number) => void;
  onCloseCompact?: () => void;
}

const PDF_VIRTUAL_W = 1000;
const PDF_ERASER_RADIUS = 18;

function computeSafeCanvasDpr(cssWidth: number, cssHeight: number, maxDpr = 2.25): number {
  const rawDpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
  const capped = Math.min(rawDpr, maxDpr);
  const MAX_CANVAS_PIXELS = 11_500_000;
  const area = Math.max(1, cssWidth * cssHeight);
  const maxSafeByArea = Math.sqrt(MAX_CANVAS_PIXELS / area);
  return Math.max(0.75, Math.min(capped, maxSafeByArea));
}

export const FLUORESCENT_SWATCHES = [
  { label: "Fluorescent Yellow", value: "#FFEA00" },
  { label: "Fluorescent Green", value: "#39FF14" },
  { label: "Fluorescent Pink", value: "#FF4DA6" },
  { label: "Fluorescent Cyan", value: "#00E5FF" },
  { label: "Fluorescent Orange", value: "#FF9100" },
];

const PEN_INK_SWATCHES = [
  { label: "Cobalt Ink", value: "#254EDB" },
  { label: "Crimson Ink", value: "#BE123C" },
  { label: "Graphite Ink", value: "#1E293B" },
  { label: "Emerald Ink", value: "#0F766E" },
  { label: "Violet Ink", value: "#7C3AED" },
];

const AI_QUICK_PROMPTS: Array<{ label: string; prompt: string }> = [
  {
    label: "Explain simply",
    prompt:
      "Explain this selected area clearly and intuitively, and connect it to the main goal of the paper.",
  },
  {
    label: "Step-by-step math",
    prompt:
      "Walk through every mathematical equation or step in this selected area, defining each variable and symbol from earlier in the document.",
  },
  {
    label: "Define symbols",
    prompt:
      "List and define every mathematical symbol, notation, and technical term in this selection using definitions from the whole PDF.",
  },
  {
    label: "Key takeaway",
    prompt:
      "What is the key scientific takeaway, assumption, or limitation in this selected passage/figure, and how does it support the paper's conclusions?",
  },
];

/* -------------------------------------------------------------------------- */
/* Helpers: Region-by-Region Stroke Clustering & Whole-PDF Context            */
/* -------------------------------------------------------------------------- */

export function getAnnotationStrokes(ann: PdfAnnotationItem): InkStroke[] {
  if (Array.isArray(ann.strokes) && ann.strokes.length > 0) {
    return ann.strokes;
  }
  if (ann.stroke) {
    return [ann.stroke];
  }
  return [];
}

function computeNormalizedRectFromStrokes(strokes: InkStroke[], aspect: number): NormRect {
  let minX = 1,
    minY = 1,
    maxX = 0,
    maxY = 0;
  let hasPt = false;

  for (const s of strokes) {
    const padX = (s.width / PDF_VIRTUAL_W) * 0.55;
    const padY = padX / Math.max(0.4, aspect);
    for (const p of s.points) {
      hasPt = true;
      if (p.x - padX < minX) minX = p.x - padX;
      if (p.y - padY < minY) minY = p.y - padY;
      if (p.x + padX > maxX) maxX = p.x + padX;
      if (p.y + padY > maxY) maxY = p.y + padY;
    }
  }

  if (!hasPt) return { x: 0, y: 0, w: 0.02, h: 0.02 };
  const x = Math.max(0, Math.min(1, minX));
  const y = Math.max(0, Math.min(1, minY));
  const w = Math.max(0.008, Math.min(1 - x, maxX - minX));
  const h = Math.max(0.008, Math.min(1 - y, maxY - minY));
  return { x, y, w, h };
}

function rectsWithinRegionProximity(
  a: NormRect,
  b: NormRect,
  padX: number,
  padY: number
): boolean {
  const ax1 = a.x - padX;
  const ay1 = a.y - padY;
  const ax2 = a.x + a.w + padX;
  const ay2 = a.y + a.h + padY;

  const bx1 = b.x;
  const by1 = b.y;
  const bx2 = b.x + b.w;
  const by2 = b.y + b.h;

  return ax1 <= bx2 && ax2 >= bx1 && ay1 <= by2 && ay2 >= by1;
}

/**
 * Builds a rich whole-document text context across all pages of the PDF,
 * budgeted up to ~75,000 characters so full 10–35 page academic papers are
 * included completely, and even 200-page books retain Abstract/Intro/Notation +
 * local neighborhood pages + sampled chapters.
 */
function buildWholeDocumentContext(
  currentPage: number,
  totalPages: number,
  pageMap: Map<number, string>,
  maxChars = 75000
): string {
  if (pageMap.size === 0) return "";

  let totalLen = 0;
  for (let p = 1; p <= totalPages; p++) {
    const t = pageMap.get(p);
    if (t) totalLen += t.length + 16;
  }

  if (totalLen <= maxChars) {
    const chunks: string[] = [];
    for (let p = 1; p <= totalPages; p++) {
      const t = pageMap.get(p)?.trim();
      if (t) chunks.push(`[Page ${p}]\n${t}`);
    }
    return chunks.join("\n\n");
  }

  const priorityPages = new Set<number>();
  for (let p = 1; p <= Math.min(4, totalPages); p++) priorityPages.add(p);
  for (
    let p = Math.max(1, currentPage - 3);
    p <= Math.min(totalPages, currentPage + 3);
    p++
  ) {
    priorityPages.add(p);
  }
  if (totalPages > 4) priorityPages.add(totalPages);

  const selectedTextByPage = new Map<number, string>();
  let usedChars = 0;

  for (const p of priorityPages) {
    const t = pageMap.get(p)?.trim();
    if (!t) continue;
    const slice = t.slice(0, 6500);
    selectedTextByPage.set(p, slice);
    usedChars += slice.length + 18;
  }

  const remainingPages: number[] = [];
  for (let p = 1; p <= totalPages; p++) {
    if (!priorityPages.has(p) && pageMap.has(p)) remainingPages.push(p);
  }

  const remainingBudget = Math.max(0, maxChars - usedChars);
  const perPageAllowance =
    remainingPages.length > 0
      ? Math.max(350, Math.floor(remainingBudget / remainingPages.length))
      : 0;

  for (const p of remainingPages) {
    if (usedChars >= maxChars) break;
    const t = pageMap.get(p)?.trim();
    if (!t) continue;
    const slice = t.slice(0, perPageAllowance);
    selectedTextByPage.set(p, slice);
    usedChars += slice.length + 18;
  }

  const ordered = Array.from(selectedTextByPage.keys()).sort((a, b) => a - b);
  return ordered.map((p) => `[Page ${p}]\n${selectedTextByPage.get(p)}`).join("\n\n");
}

/**
 * Lightweight academic Markdown + KaTeX LaTeX renderer for AI Tutor responses.
 */
const AiResponseMarkdown: React.FC<{ content: string }> = ({ content }) => {
  const blocks = useMemo(() => content.split(/(\$\$[\s\S]+?\$\$|```[\s\S]+?```)/g), [content]);

  const renderInline = (line: string, keyPrefix: string) => {
    const parts = line.split(
      /(`[^`]+`|\$(?!\s)[^$\n]+?(?<!\s)\$|\*\*[^*]+\*\*|\*[^*]+\*)/g
    );
    return parts.map((part, idx) => {
      if (!part) return null;
      const k = `${keyPrefix}-${idx}`;
      if (part.startsWith("`") && part.endsWith("`")) {
        return (
          <code
            key={k}
            className="px-1 py-0.5 rounded font-mono text-[11.5px] bg-slate-200/70 dark:bg-slate-800"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      if (part.startsWith("$") && part.endsWith("$") && part.length > 2) {
        const inner = part.slice(1, -1).trim();
        if (!/^\d+(?:[.,]\d+)?$/.test(inner)) {
          return <LatexMath key={k} math={inner} />;
        }
      }
      if (part.startsWith("**") && part.endsWith("**")) {
        return <strong key={k}>{part.slice(2, -2)}</strong>;
      }
      if (part.startsWith("*") && part.endsWith("*")) {
        return <em key={k}>{part.slice(1, -1)}</em>;
      }
      return <React.Fragment key={k}>{part}</React.Fragment>;
    });
  };

  return (
    <div className="space-y-2 text-xs leading-relaxed text-slate-800 dark:text-slate-100">
      {blocks.map((blk, bIdx) => {
        if (!blk) return null;
        if (blk.startsWith("$$") && blk.endsWith("$$") && blk.length > 4) {
          return (
            <div key={bIdx} className="my-1.5 overflow-x-auto py-1">
              <LatexMath math={blk.slice(2, -2)} displayMode />
            </div>
          );
        }
        if (blk.startsWith("```") && blk.endsWith("```")) {
          const lines = blk.split("\n");
          const body = lines.slice(1, -1).join("\n");
          return (
            <pre
              key={bIdx}
              className="p-2.5 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto"
            >
              <code>{body}</code>
            </pre>
          );
        }

        return blk
          .split("\n")
          .map((line, lIdx) => {
            const t = line.trim();
            if (!t) return null;
            const k = `${bIdx}-${lIdx}`;
            if (t.startsWith("### ")) {
              return (
                <h4 key={k} className="font-semibold text-xs text-slate-900 dark:text-white mt-2">
                  {renderInline(t.slice(4), k)}
                </h4>
              );
            }
            if (t.startsWith("## ") || t.startsWith("# ")) {
              const clean = t.replace(/^#+\s+/, "");
              return (
                <h3 key={k} className="font-bold text-[13px] text-slate-900 dark:text-white mt-2">
                  {renderInline(clean, k)}
                </h3>
              );
            }
            if (t.startsWith("- ") || t.startsWith("* ")) {
              return (
                <div key={k} className="flex items-start gap-1.5 pl-1">
                  <span className="text-violet-500 select-none">•</span>
                  <span>{renderInline(t.slice(2), k)}</span>
                </div>
              );
            }
            if (/^\d+\.\s/.test(t)) {
              const num = t.match(/^(\d+\.)\s/)?.[1] ?? "1.";
              const rest = t.replace(/^\d+\.\s/, "");
              return (
                <div key={k} className="flex items-start gap-1.5 pl-1">
                  <span className="font-mono text-[11px] text-slate-400 shrink-0">{num}</span>
                  <span>{renderInline(rest, k)}</span>
                </div>
              );
            }
            return <p key={k}>{renderInline(t, k)}</p>;
          });
      })}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* Main PDF Studio Component                                                  */
/* -------------------------------------------------------------------------- */

export const PdfStudioView: React.FC<PdfStudioViewProps> = ({
  pdfs,
  activePdfId,
  citations = [],
  compact = false,
  isFullScreen = false,
  palmRejection: externalPalmRejection,
  pencilDetected = false,
  pencilSettings,
  onTogglePalmRejection,
  onDetectedApplePencil,
  onGestureNotice,
  onToggleFullScreen,
  onSelectPdf,
  onUploadPdf,
  onUpdatePdfAnnotations,
  onLinkPdfCitation,
  onExtractToNote,
  onSendExcerptToNote,
  onAppendMarkdownToNote,
  onCloseCompact,
}) => {
  const activePdf = pdfs.find((p) => p.id === activePdfId) ?? pdfs[0];
  const linkedCitation = citations.find((c) => c.id === activePdf?.citationId);

  const [pageNum, setPageNum] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [scale, setScale] = useState(compact ? 0.95 : 1.3);
  const [docReadyVersion, setDocReadyVersion] = useState(0);
  const [pageSizeCss, setPageSizeCss] = useState<{ w: number; h: number }>({
    w: 612,
    h: 792,
  });

  // Tools & ink state
  const [tool, setTool] = useState<PdfTool>("marker");
  const [fluorescentColor, setFluorescentColor] = useState<string>("#FFEA00");
  const [markerWidth, setMarkerWidth] = useState<number>(22);
  const [penColor, setPenColor] = useState<string>("#254EDB");
  const [penWidth, setPenWidth] = useState<number>(2.8);
  const [localPalmRejection, setLocalPalmRejection] = useState<boolean>(true);
  const palmRejection = externalPalmRejection ?? localPalmRejection;

  // Full screen Pure-PDF toolbar collapse
  const [hideToolbarInFull, setHideToolbarInFull] = useState<boolean>(false);

  // Per-PDF Undo / Redo Stack (undoes stroke-by-stroke cleanly even inside region clusters!)
  const [undoStack, setUndoStack] = useState<PdfAnnotationItem[][]>([]);
  const [redoStack, setRedoStack] = useState<PdfAnnotationItem[][]>([]);

  const [showLibraryDrawer, setShowLibraryDrawer] = useState(false);
  const [showAnnotationsDrawer, setShowAnnotationsDrawer] = useState(false);
  const [isAiKeyModalOpen, setIsAiKeyModalOpen] = useState(false);
  const [aiKeyReady, setAiKeyReady] = useState<boolean>(() => hasConfiguredAiKey());
  const [activeProviderLabel, setActiveProviderLabel] = useState<string>(
    () => AI_PROVIDER_META[loadAiConfig().provider].label
  );

  const [draftRect, setDraftRect] = useState<NormRect | null>(null);
  const [pendingNoteCoord, setPendingNoteCoord] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [noteInput, setNoteInput] = useState("");
  const [recentHighlightBanner, setRecentHighlightBanner] = useState<{
    id: string;
    text: string;
    page: number;
    rect: NormRect;
  } | null>(null);

  // Upload, rendering & error states (eliminates silent white screens!)
  const [isUploadingPdf, setIsUploadingPdf] = useState<boolean>(false);
  const [isRenderingFirstPage, setIsRenderingFirstPage] = useState<boolean>(false);
  const [pdfRenderError, setPdfRenderError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [isDragOverPdf, setIsDragOverPdf] = useState<boolean>(false);

  // Whole-document context indexing & AI Area Tutor state
  const [indexedPagesCount, setIndexedPagesCount] = useState<number>(0);
  const [isIndexingDoc, setIsIndexingDoc] = useState<boolean>(false);
  const [aiRegion, setAiRegion] = useState<SelectedAiRegion | null>(null);
  const [aiMessages, setAiMessages] = useState<AiChatMessage[]>([]);
  const [aiQuestionInput, setAiQuestionInput] = useState<string>("");
  const [isAiAsking, setIsAiAsking] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [savedMsgIds, setSavedMsgIds] = useState<Set<string>>(new Set());

  // DOM & 3-Canvas Architecture Refs:
  // 1. pdfCanvasRef: PDF.js rendered page
  // 2. staticMarkerCanvasRef: Cached committed fluorescent marker strokes (`mix-blend-mode: multiply`)
  // 3. staticInkCanvasRef: Cached committed margin pen strokes
  // 4. wetCanvasRef: Desynchronized zero-lag active stroke + predicted tip + hover/eraser ring
  const scrollViewportRef = useRef<HTMLDivElement | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const staticMarkerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const staticInkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wetCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const aiChatEndRef = useRef<HTMLDivElement | null>(null);

  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const fullDocPagesRef = useRef<Map<number, string>>(new Map());
  const textBoxesRef = useRef<ExtractedTextBox[]>([]);
  const currentPageTextRef = useRef<string>("");

  // WeakMap cache of normalized -> virtual InkStroke objects so ink.ts Path2D WeakMap hits 100%!
  const virtualStrokeCacheRef = useRef<{
    aspectKey: string;
    map: WeakMap<InkStroke, InkStroke>;
  }>({ aspectKey: "", map: new WeakMap() });

  // Zero-re-render 240Hz interaction refs
  const activePointerIdRef = useRef<number | null>(null);
  const activeStrokeRef = useRef<InkStroke | null>(null);
  const predictedPointsRef = useRef<InkPoint[]>([]);
  const shapeSnappedRef = useRef<boolean>(false);
  const holdTimerRef = useRef<number | null>(null);
  const holdAnchorRef = useRef<InkPoint | null>(null);
  const erasedStrokeIdsRef = useRef<Set<string>>(new Set());
  const erasedHighlightAnnIdsRef = useRef<Set<string>>(new Set());
  const eraserCursorRef = useRef<{ vx: number; vy: number } | null>(null);
  const hoverCursorRef = useRef<{ vx: number; vy: number } | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const draftRectRef = useRef<NormRect | null>(null);
  const rafWetIdRef = useRef<number | null>(null);
  const lastPenTimeRef = useRef<number>(0);
  const penUnlockTimerRef = useRef<number | null>(null);

  const refreshAiStatus = useCallback(() => {
    const cfg = loadAiConfig();
    setAiKeyReady(hasConfiguredAiKey(cfg));
    setActiveProviderLabel(AI_PROVIDER_META[cfg.provider].label);
  }, []);

  useEffect(() => {
    refreshAiStatus();
  }, [refreshAiStatus]);

  useEffect(() => {
    if (!isFullScreen) {
      setHideToolbarInFull(false);
    }
  }, [isFullScreen]);

  useEffect(() => {
    setPageNum(1);
    setPendingNoteCoord(null);
    setRecentHighlightBanner(null);
    setAiRegion(null);
    setAiMessages([]);
    setAiError(null);
    setPdfRenderError(null);
    setUndoStack([]);
    setRedoStack([]);
  }, [activePdf?.id]);

  const triggerPdfFileUpload = useCallback(
    async (file: File) => {
      if (!file) return;
      setIsUploadingPdf(true);
      setPdfRenderError(null);
      setShowLibraryDrawer(false);
      try {
        await onUploadPdf(file);
      } catch (err: unknown) {
        setPdfRenderError(
          err instanceof Error
            ? err.message
            : "Could not open this PDF file. Please verify it is a valid, unencrypted PDF."
        );
      } finally {
        setIsUploadingPdf(false);
      }
    },
    [onUploadPdf]
  );

  const pageAnnotations = useMemo(
    () => (activePdf?.annotations ?? []).filter((a) => a.page === pageNum),
    [activePdf?.annotations, pageNum]
  );

  // Keep live state in a mutable ref so 240Hz native listeners bind ONCE and never tear down
  const stateRef = useRef({
    activePdf,
    pageNum,
    pageAnnotations,
    pageSizeCss,
    tool,
    fluorescentColor,
    markerWidth,
    penColor,
    penWidth,
    palmRejection,
    pencilSettings,
  });
  stateRef.current = {
    activePdf,
    pageNum,
    pageAnnotations,
    pageSizeCss,
    tool,
    fluorescentColor,
    markerWidth,
    penColor,
    penWidth,
    palmRejection,
    pencilSettings,
  };

  /* ------------------------------------------------------------------------ */
  /* 1. Load PDFDocumentProxy ONCE + Background Index Whole PDF for AI        */
  /* ------------------------------------------------------------------------ */

  useEffect(() => {
    if (!activePdf) return;
    let cancelled = false;
    let loadingTask: { promise: Promise<PDFDocumentProxy>; destroy: () => Promise<void> } | null =
      null;
    fullDocPagesRef.current = new Map();
    setIndexedPagesCount(0);
    setIsIndexingDoc(true);
    setIsRenderingFirstPage(true);
    setPdfRenderError(null);

    const openAndIndex = async () => {
      try {
        const { createPdfLoadingTask } = await import("../lib/pdfLoader");
        if (cancelled) return;
        loadingTask = createPdfLoadingTask(activePdf.data);
        const doc = await loadingTask.promise;
        if (cancelled) {
          void doc.cleanup();
          return;
        }
        pdfDocRef.current = doc;
        setTotalPages(Math.max(1, doc.numPages || 1));
        setDocReadyVersion((v) => v + 1);

        // Give Page 1 priority on the main/worker pipeline so the page paints immediately!
        await new Promise((r) => setTimeout(r, 180));

        for (let p = 1; p <= doc.numPages; p++) {
          if (cancelled) return;
          try {
            const pg = await doc.getPage(p);
            if (cancelled) return;
            const tc = await pg.getTextContent();
            if (cancelled) return;
            const text = tc.items
              .map((item) => ("str" in item ? item.str : ""))
              .join(" ")
              .replace(/\s+/g, " ")
              .trim();
            fullDocPagesRef.current.set(p, text);
            if (p === 1 || p === doc.numPages || p % 4 === 0) {
              setIndexedPagesCount(p);
            }
            // Yield briefly so scrolling & Apple Pencil drawing remain 240Hz butter-smooth
            await new Promise((r) => setTimeout(r, 12));
          } catch {
            // Skip unreadable page
          }
        }
        if (!cancelled) {
          setIndexedPagesCount(doc.numPages);
          setIsIndexingDoc(false);
        }
      } catch (err: unknown) {
        console.error("Failed to open PDF document:", err);
        if (!cancelled) {
          setIsIndexingDoc(false);
          setIsRenderingFirstPage(false);
          setPdfRenderError(
            err instanceof Error
              ? err.message
              : "Could not parse PDF document. Password-protected or corrupted PDFs cannot be rendered."
          );
        }
      }
    };

    void openAndIndex();

    return () => {
      cancelled = true;
      const prev = pdfDocRef.current;
      pdfDocRef.current = null;
      if (prev) void prev.cleanup();
      if (loadingTask) void loadingTask.destroy();
    };
  }, [activePdf?.id, reloadNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ------------------------------------------------------------------------ */
  /* 2. Render Current PDF Page & Extract Normalized Text Boxes               */
  /* ------------------------------------------------------------------------ */

  useEffect(() => {
    const doc = pdfDocRef.current;
    if (!doc || !activePdf?.id) return;
    let cancelled = false;
    let renderTask: RenderTask | null = null;

    const renderCurrentPage = async () => {
      try {
        const safePage = Math.max(1, Math.min(pageNum, doc.numPages));
        const page = await doc.getPage(safePage);
        if (cancelled) return;

        const viewport = page.getViewport({ scale });
        const dpr = computeSafeCanvasDpr(viewport.width, viewport.height);
        const pixelW = Math.max(1, Math.floor(viewport.width * dpr));
        const pixelH = Math.max(1, Math.floor(viewport.height * dpr));

        // Render onto a fresh offscreen staging canvas first so:
        // 1. Overlapping zoom/page turns never hit PDF.js's `#canvasInUse` exception, AND
        // 2. The visible canvas never flashes blank white while rendering!
        const staging = document.createElement("canvas");
        staging.width = pixelW;
        staging.height = pixelH;
        const stagingCtx = staging.getContext("2d", { alpha: false });
        if (!stagingCtx) {
          throw new Error("Browser ran out of 2D canvas memory. Try zooming out slightly.");
        }

        renderTask = page.render({
          canvasContext: stagingCtx,
          canvas: staging,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
          background: "#FFFFFF",
        });
        await renderTask.promise;
        if (cancelled) return;

        const targetCanvas = pdfCanvasRef.current;
        if (!targetCanvas) return;
        const targetCtx = targetCanvas.getContext("2d", { alpha: false });
        if (!targetCtx) return;

        if (targetCanvas.width !== pixelW || targetCanvas.height !== pixelH) {
          targetCanvas.width = pixelW;
          targetCanvas.height = pixelH;
        }
        targetCanvas.style.width = `${viewport.width}px`;
        targetCanvas.style.height = `${viewport.height}px`;
        targetCtx.setTransform(1, 0, 0, 1, 0, 0);
        targetCtx.drawImage(staging, 0, 0);

        setPageSizeCss({ w: viewport.width, h: viewport.height });
        setIsRenderingFirstPage(false);
        setPdfRenderError(null);

        const textContent = await page.getTextContent();
        if (cancelled) return;
        const boxes: ExtractedTextBox[] = [];
        const pageWords: string[] = [];
        for (const item of textContent.items) {
          if (!("str" in item) || !item.str.trim()) continue;
          pageWords.push(item.str);
          const tx = item.transform[4];
          const ty = item.transform[5];
          const fontH = Math.hypot(item.transform[2], item.transform[3]) || 10;
          const [vx, vy] = viewport.convertToViewportPoint(tx, ty);
          const itemW = (item.width || 20) * scale;
          const itemH = fontH * scale * 1.15;
          boxes.push({
            str: item.str,
            nx: vx / viewport.width,
            ny: (vy - itemH) / viewport.height,
            nw: itemW / viewport.width,
            nh: itemH / viewport.height,
          });
        }
        textBoxesRef.current = boxes;
        const joinedPage = pageWords.join(" ").replace(/\s+/g, " ").trim();
        currentPageTextRef.current = joinedPage;
        if (!fullDocPagesRef.current.has(safePage) && joinedPage) {
          fullDocPagesRef.current.set(safePage, joinedPage);
        }
      } catch (err: unknown) {
        if ((err as { name?: string })?.name !== "RenderingCancelledException") {
          console.error("Failed to render PDF page:", err);
          if (!cancelled) {
            setIsRenderingFirstPage(false);
            setPdfRenderError(
              err instanceof Error
                ? err.message
                : "Failed to render this PDF page."
            );
          }
        }
      }
    };

    void renderCurrentPage();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [activePdf?.id, pageNum, scale, docReadyVersion]);

  /* ------------------------------------------------------------------------ */
  /* 3. Cached Static Layers + Desynchronized 240Hz Wet Ink Layer             */
  /* ------------------------------------------------------------------------ */

  const getCachedVirtualStroke = useCallback((stroke: InkStroke, aspect: number): InkStroke => {
    const aspectKey = aspect.toFixed(4);
    if (virtualStrokeCacheRef.current.aspectKey !== aspectKey) {
      virtualStrokeCacheRef.current = { aspectKey, map: new WeakMap() };
    }
    const existing = virtualStrokeCacheRef.current.map.get(stroke);
    if (existing) return existing;
    const virtual: InkStroke = {
      ...stroke,
      points: stroke.points.map((pt) => ({
        x: pt.x * PDF_VIRTUAL_W,
        y: pt.y * PDF_VIRTUAL_W * aspect,
        p: pt.p,
      })),
    };
    virtualStrokeCacheRef.current.map.set(stroke, virtual);
    return virtual;
  }, []);

  const paintStaticLayers = useCallback(() => {
    const markerCanvas = staticMarkerCanvasRef.current;
    const inkCanvas = staticInkCanvasRef.current;
    if (!markerCanvas || !inkCanvas) return;

    const markerCtx = markerCanvas.getContext("2d");
    const inkCtx = inkCanvas.getContext("2d");
    if (!markerCtx || !inkCtx) return;

    const { pageSizeCss: sz, pageAnnotations: anns } = stateRef.current;
    const dpr = computeSafeCanvasDpr(sz.w, sz.h);
    const targetW = Math.max(1, Math.round(sz.w * dpr));
    const targetH = Math.max(1, Math.round(sz.h * dpr));

    for (const c of [markerCanvas, inkCanvas]) {
      if (c.width !== targetW || c.height !== targetH) {
        c.width = targetW;
        c.height = targetH;
      }
    }

    const factor = (sz.w / PDF_VIRTUAL_W) * dpr;
    const aspect = sz.h / Math.max(1, sz.w);
    const erasedIds = erasedStrokeIdsRef.current;

    const markerStrokes: InkStroke[] = [];
    const penStrokes: InkStroke[] = [];

    for (const ann of anns) {
      if (ann.kind !== "ink") continue;
      const strokes = getAnnotationStrokes(ann);
      for (const s of strokes) {
        if (erasedIds.has(s.id)) continue;
        const vs = getCachedVirtualStroke(s, aspect);
        if (s.tool === "highlighter") {
          markerStrokes.push(vs);
        } else {
          penStrokes.push(vs);
        }
      }
    }

    markerCtx.save();
    markerCtx.setTransform(1, 0, 0, 1, 0, 0);
    markerCtx.clearRect(0, 0, markerCanvas.width, markerCanvas.height);
    markerCtx.setTransform(factor, 0, 0, factor, 0, 0);
    for (const ms of markerStrokes) {
      drawInkStroke(markerCtx, ms, false, false);
    }
    markerCtx.restore();

    inkCtx.save();
    inkCtx.setTransform(1, 0, 0, 1, 0, 0);
    inkCtx.clearRect(0, 0, inkCanvas.width, inkCanvas.height);
    inkCtx.setTransform(factor, 0, 0, factor, 0, 0);
    drawInkStrokes(inkCtx, penStrokes, false);
    inkCtx.restore();
  }, [getCachedVirtualStroke]);

  const paintWetLayer = useCallback(() => {
    rafWetIdRef.current = null;
    const wetCanvas = wetCanvasRef.current;
    if (!wetCanvas) return;
    const ctx =
      wetCanvas.getContext("2d", { desynchronized: true }) ?? wetCanvas.getContext("2d");
    if (!ctx) return;

    const {
      pageSizeCss: sz,
      tool: curTool,
      fluorescentColor: flColor,
      markerWidth: mWidth,
      penColor: pColor,
      penWidth: pWidth,
    } = stateRef.current;

    const dpr = computeSafeCanvasDpr(sz.w, sz.h);
    const targetW = Math.max(1, Math.round(sz.w * dpr));
    const targetH = Math.max(1, Math.round(sz.h * dpr));
    if (wetCanvas.width !== targetW || wetCanvas.height !== targetH) {
      wetCanvas.width = targetW;
      wetCanvas.height = targetH;
    }

    const factor = (sz.w / PDF_VIRTUAL_W) * dpr;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, wetCanvas.width, wetCanvas.height);
    ctx.setTransform(factor, 0, 0, factor, 0, 0);

    // 1. Live active stroke (+ Apple Pencil predicted tip points, ALREADY in virtual space!)
    if (activeStrokeRef.current) {
      const s = activeStrokeRef.current;
      const pts =
        predictedPointsRef.current.length > 0 && !shapeSnappedRef.current
          ? [...s.points, ...predictedPointsRef.current]
          : s.points;
      drawInkStroke(ctx, { ...s, points: pts }, false, true);
    }

    // 2. Eraser ring while dragging eraser
    if (eraserCursorRef.current) {
      const { vx, vy } = eraserCursorRef.current;
      ctx.save();
      ctx.strokeStyle = "rgba(15, 23, 42, 0.6)";
      ctx.fillStyle = "rgba(15, 23, 42, 0.08)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(vx, vy, PDF_ERASER_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 3. Apple Pencil Hover Preview (before nib touches the glass!)
    if (hoverCursorRef.current && !activeStrokeRef.current && !eraserCursorRef.current) {
      const { vx, vy } = hoverCursorRef.current;
      ctx.save();
      if (curTool === "eraser") {
        ctx.strokeStyle = "rgba(15, 23, 42, 0.45)";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(vx, vy, PDF_ERASER_RADIUS, 0, Math.PI * 2);
        ctx.stroke();
      } else if (curTool === "marker") {
        ctx.fillStyle = flColor;
        ctx.globalAlpha = 0.45;
        ctx.beginPath();
        ctx.arc(vx, vy, Math.max(5, mWidth * 0.5), 0, Math.PI * 2);
        ctx.fill();
      } else if (curTool === "ink") {
        ctx.fillStyle = pColor;
        ctx.globalAlpha = 0.75;
        ctx.beginPath();
        ctx.arc(vx, vy, Math.max(2, pWidth * 0.7), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.restore();
  }, []);

  const scheduleWetPaint = useCallback(() => {
    if (rafWetIdRef.current === null) {
      rafWetIdRef.current = requestAnimationFrame(paintWetLayer);
    }
  }, [paintWetLayer]);

  useEffect(() => {
    paintStaticLayers();
    scheduleWetPaint();
  }, [pageAnnotations, pageSizeCss, paintStaticLayers, scheduleWetPaint]);

  /* ------------------------------------------------------------------------ */
  /* Text Extraction, Cropping, Undo/Redo & Region-by-Region Commit           */
  /* ------------------------------------------------------------------------ */

  const extractTextInRect = useCallback((r: NormRect): string => {
    const hits = textBoxesRef.current.filter((b) => {
      const cx = b.nx + b.nw * 0.5;
      const cy = b.ny + b.nh * 0.5;
      const overlapsX = b.nx < r.x + r.w && b.nx + b.nw > r.x;
      const overlapsY = cy >= r.y - 0.01 && cy <= r.y + r.h + 0.01;
      return overlapsX && overlapsY && cx >= r.x - 0.03;
    });
    return hits
      .map((h) => h.str)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  }, []);

  /**
   * Extracts clean underlying PDF text covered by a multi-stroke fluorescent region
   * without including unrelated words outside the highlighted strokes.
   */
  const extractTextUnderFluorescentStrokes = useCallback(
    (strokes: InkStroke[], aspect: number): string => {
      if (strokes.length === 0) return "";
      const strokeBands = strokes.map((s) => computeNormalizedRectFromStrokes([s], aspect));
      const matchedBoxes: ExtractedTextBox[] = [];
      for (const b of textBoxesRef.current) {
        const cx = b.nx + b.nw * 0.5;
        const cy = b.ny + b.nh * 0.5;
        const covered = strokeBands.some(
          (r) =>
            b.nx < r.x + r.w &&
            b.nx + b.nw > r.x &&
            cy >= r.y - 0.008 &&
            cy <= r.y + r.h + 0.008 &&
            cx >= r.x - 0.025
        );
        if (covered) matchedBoxes.push(b);
      }
      return matchedBoxes
        .map((h) => h.str)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
    },
    []
  );

  const commitAnnotationsWithHistory = useCallback(
    (nextAnnotations: PdfAnnotationItem[]) => {
      const pdf = stateRef.current.activePdf;
      if (!pdf) return;
      setUndoStack((u) => [...u.slice(-29), pdf.annotations]);
      setRedoStack([]);
      onUpdatePdfAnnotations(pdf.id, nextAnnotations);
    },
    [onUpdatePdfAnnotations]
  );

  const handleUndo = useCallback(() => {
    const pdf = stateRef.current.activePdf;
    if (!pdf) return;
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const prev = u[u.length - 1];
      setRedoStack((r) => [...r, pdf.annotations]);
      onUpdatePdfAnnotations(pdf.id, prev);
      return u.slice(0, -1);
    });
  }, [onUpdatePdfAnnotations]);

  const handleRedo = useCallback(() => {
    const pdf = stateRef.current.activePdf;
    if (!pdf) return;
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setUndoStack((u) => [...u, pdf.annotations]);
      onUpdatePdfAnnotations(pdf.id, next);
      return r.slice(0, -1);
    });
  }, [onUpdatePdfAnnotations]);

  /**
   * Commits a newly drawn Apple Pencil stroke by merging it into any spatially nearby
   * annotation region of the same kind (Fluorescent vs. Margin Pen) on this page,
   * so writing a sentence, formula, or multi-line highlight saves ONE regional annotation
   * rather than word-by-word entries!
   */
  const commitPencilStrokeByRegion = useCallback(
    (completedNormalizedStroke: InkStroke) => {
      const { activePdf: pdf, pageNum: curPage, pageSizeCss: sz } = stateRef.current;
      if (!pdf) return;

      const aspect = sz.h / Math.max(1, sz.w);
      const isFluorescent = completedNormalizedStroke.tool === "highlighter";
      const newRect = computeNormalizedRectFromStrokes([completedNormalizedStroke], aspect);

      // Spatial clustering radii (bridges words, equations, and adjacent lines within the same region)
      const padX = isFluorescent ? 0.095 : 0.12;
      const padY = isFluorescent ? 0.048 : 0.07;

      const matchingRegionIds = new Set<string>();
      for (const ann of pdf.annotations) {
        if (ann.page !== curPage || ann.kind !== "ink") continue;
        const strokes = getAnnotationStrokes(ann);
        if (strokes.length === 0) continue;
        const annIsFluorescent = strokes[0].tool === "highlighter";
        if (annIsFluorescent !== isFluorescent) continue;

        const annRect = ann.rect ?? computeNormalizedRectFromStrokes(strokes, aspect);
        if (rectsWithinRegionProximity(annRect, newRect, padX, padY)) {
          matchingRegionIds.add(ann.id);
        }
      }

      if (matchingRegionIds.size === 0) {
        // Start a new spatial region on this part of the page
        const extractedText = isFluorescent
          ? extractTextUnderFluorescentStrokes([completedNormalizedStroke], aspect) || undefined
          : undefined;

        const freshRegion: PdfAnnotationItem = {
          id: newId(isFluorescent ? "pdf-hlreg" : "pdf-inkreg"),
          page: curPage,
          kind: "ink",
          color: completedNormalizedStroke.color,
          rect: newRect,
          text: extractedText,
          strokes: [completedNormalizedStroke],
          createdAt: Date.now(),
        };
        commitAnnotationsWithHistory([...pdf.annotations, freshRegion]);
        return;
      }

      // Merge into the matching spatial region (and coalesce if the stroke bridged two adjacent sub-regions!)
      const matchedList = pdf.annotations.filter((a) => matchingRegionIds.has(a.id));
      const primary = matchedList[0];
      const combinedStrokes: InkStroke[] = [];
      for (const m of matchedList) {
        combinedStrokes.push(...getAnnotationStrokes(m));
      }
      combinedStrokes.push(completedNormalizedStroke);

      const mergedRect = computeNormalizedRectFromStrokes(combinedStrokes, aspect);
      const mergedText = isFluorescent
        ? extractTextUnderFluorescentStrokes(combinedStrokes, aspect) || primary.text
        : primary.text;

      const updatedRegion: PdfAnnotationItem = {
        ...primary,
        color: completedNormalizedStroke.color,
        rect: mergedRect,
        text: mergedText,
        stroke: undefined,
        strokes: combinedStrokes,
      };

      let inserted = false;
      const nextAnnotations: PdfAnnotationItem[] = [];
      for (const ann of pdf.annotations) {
        if (matchingRegionIds.has(ann.id)) {
          if (!inserted) {
            nextAnnotations.push(updatedRegion);
            inserted = true;
          }
        } else {
          nextAnnotations.push(ann);
        }
      }
      commitAnnotationsWithHistory(nextAnnotations);
    },
    [commitAnnotationsWithHistory, extractTextUnderFluorescentStrokes]
  );

  const cropPdfRectToPng = useCallback((r: NormRect): string => {
    const srcCanvas = pdfCanvasRef.current;
    if (!srcCanvas) return "";
    const padNorm = 0.01;
    const nx = Math.max(0, r.x - padNorm);
    const ny = Math.max(0, r.y - padNorm);
    const nw = Math.min(1 - nx, r.w + padNorm * 2);
    const nh = Math.min(1 - ny, r.h + padNorm * 2);

    const sx = Math.floor(nx * srcCanvas.width);
    const sy = Math.floor(ny * srcCanvas.height);
    const sw = Math.max(16, Math.floor(nw * srcCanvas.width));
    const sh = Math.max(16, Math.floor(nh * srcCanvas.height));

    const maxOutW = 1400;
    const ratio = sw > maxOutW ? maxOutW / sw : 1;
    const out = document.createElement("canvas");
    out.width = Math.max(16, Math.round(sw * ratio));
    out.height = Math.max(16, Math.round(sh * ratio));
    const ctx = out.getContext("2d");
    if (!ctx) return "";
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
    // Also composite any handwritten pen annotations inside that cropped region so AI sees circled terms!
    if (staticInkCanvasRef.current) {
      const inkC = staticInkCanvasRef.current;
      const isx = Math.floor(nx * inkC.width);
      const isy = Math.floor(ny * inkC.height);
      const isw = Math.max(1, Math.floor(nw * inkC.width));
      const ish = Math.max(1, Math.floor(nh * inkC.height));
      ctx.drawImage(inkC, isx, isy, isw, ish, 0, 0, out.width, out.height);
    }
    return out.toDataURL("image/png");
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Whole-Document Context AI Area Q&A Runner                                */
  /* ------------------------------------------------------------------------ */

  const runAskAiQuestion = useCallback(
    async (questionText: string, regionOverride?: SelectedAiRegion) => {
      const targetRegion = regionOverride ?? aiRegion;
      if (!activePdf || !targetRegion || !questionText.trim()) return;

      const cleanQ = questionText.trim();
      const priorHistory = regionOverride
        ? []
        : aiMessages.map((m) => ({ role: m.role, content: m.content }));

      const userMsg: AiChatMessage = {
        id: `u-${Date.now()}`,
        role: "user",
        content: cleanQ,
      };
      setAiMessages((prev) => (regionOverride ? [userMsg] : [...prev, userMsg]));
      setAiQuestionInput("");
      setAiError(null);
      setIsAiAsking(true);

      setTimeout(() => {
        aiChatEndRef.current?.scrollIntoView({ behavior: "smooth" });
      }, 40);

      try {
        const wholeContext = buildWholeDocumentContext(
          targetRegion.page,
          totalPages,
          fullDocPagesRef.current
        );

        const answer = await askPdfAreaWithDocumentContext({
          pdfTitle: activePdf.title,
          pageNumber: targetRegion.page,
          totalPages,
          croppedImageBase64: targetRegion.croppedDataUrl || undefined,
          selectedText: targetRegion.selectedText,
          pageText: targetRegion.pageText,
          fullDocumentContext:
            wholeContext || targetRegion.pageText || "(Text extraction still in progress)",
          question: cleanQ,
          history: priorHistory,
        });

        const assistantMsg: AiChatMessage = {
          id: `a-${Date.now()}`,
          role: "assistant",
          content: answer.trim(),
        };
        setAiMessages((prev) => [...prev, assistantMsg]);
        setTimeout(() => {
          aiChatEndRef.current?.scrollIntoView({ behavior: "smooth" });
        }, 60);
      } catch (err: unknown) {
        setAiError(
          err instanceof Error ? err.message : "Could not reach AI provider. Check your API key."
        );
      } finally {
        setIsAiAsking(false);
      }
    },
    [activePdf, aiMessages, aiRegion, totalPages]
  );

  const openAiForRect = useCallback(
    (rect: NormRect) => {
      const selectedText = extractTextInRect(rect);
      const croppedDataUrl = cropPdfRectToPng(rect);
      const pageText =
        currentPageTextRef.current || fullDocPagesRef.current.get(pageNum) || "";
      const region: SelectedAiRegion = {
        page: pageNum,
        rect,
        croppedDataUrl,
        selectedText,
        pageText,
      };
      setAiRegion(region);
      setAiMessages([]);
      setAiError(null);
      setShowAnnotationsDrawer(false);
    },
    [cropPdfRectToPng, extractTextInRect, pageNum]
  );

  const saveAiAnswerToBearNote = (msg: AiChatMessage) => {
    if (!aiRegion) return;
    const citeTag = linkedCitation
      ? `[@${linkedCitation.citeKey}, p. ${aiRegion.page}]`
      : `*(${activePdf?.title ?? "PDF"}, p. ${aiRegion.page})*`;
    const quoteLine = aiRegion.selectedText
      ? `> ${aiRegion.selectedText.slice(0, 340)}${aiRegion.selectedText.length > 340 ? "…" : ""} ${citeTag}\n\n`
      : "";
    const formatted = `### AI Research Insight ${citeTag}\n\n${quoteLine}${msg.content}`;

    if (onAppendMarkdownToNote) {
      onAppendMarkdownToNote(formatted, aiRegion.page);
    } else if (onSendExcerptToNote) {
      onSendExcerptToNote(msg.content.replace(/\n+/g, " "), aiRegion.page, linkedCitation?.citeKey);
    }
    setSavedMsgIds((prev) => new Set(prev).add(msg.id));
  };

  /* ------------------------------------------------------------------------ */
  /* 4. Zero-Teardown 240Hz Native Pointer & Palm-Safe Touch Engine           */
  /* ------------------------------------------------------------------------ */

  const actionsRef = useRef({
    commitAnnotationsWithHistory,
    commitPencilStrokeByRegion,
    extractTextInRect,
    getCachedVirtualStroke,
    handleUndo,
    handleRedo,
    openAiForRect,
    paintStaticLayers,
    scheduleWetPaint,
    onDetectedApplePencil,
    onGestureNotice,
  });
  actionsRef.current = {
    commitAnnotationsWithHistory,
    commitPencilStrokeByRegion,
    extractTextInRect,
    getCachedVirtualStroke,
    handleUndo,
    handleRedo,
    openAiForRect,
    paintStaticLayers,
    scheduleWetPaint,
    onDetectedApplePencil,
    onGestureNotice,
  };

  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;

    let cachedRect: DOMRect | null = null;

    const clearHoldTimer = () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    };

    const lockDocumentSelection = () => {
      lastPenTimeRef.current = performance.now();
      if (penUnlockTimerRef.current !== null) {
        window.clearTimeout(penUnlockTimerRef.current);
        penUnlockTimerRef.current = null;
      }
      document.documentElement.classList.add("is-pen-active");
      const activeEl = document.activeElement;
      if (!activeEl || (activeEl.tagName !== "INPUT" && activeEl.tagName !== "TEXTAREA")) {
        window.getSelection()?.removeAllRanges();
      }
    };

    const scheduleUnlockDocumentSelection = () => {
      lastPenTimeRef.current = performance.now();
      if (penUnlockTimerRef.current !== null) {
        window.clearTimeout(penUnlockTimerRef.current);
      }
      penUnlockTimerRef.current = window.setTimeout(() => {
        penUnlockTimerRef.current = null;
        if (activePointerIdRef.current === null) {
          document.documentElement.classList.remove("is-pen-active");
        }
      }, 950);
    };

    const toNorm = (clientX: number, clientY: number, rect: DOMRect) => ({
      x: Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width))),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height))),
    });

    const toVirtualPt = (
      clientX: number,
      clientY: number,
      pressure: number,
      isPen: boolean,
      rect: DOMRect
    ): InkPoint => {
      const aspect = rect.height / Math.max(1, rect.width);
      const nx = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const ny = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
      const p = isPen ? (pressure > 0 ? pressure : 0.5) : 0.5;
      return {
        x: nx * PDF_VIRTUAL_W,
        y: ny * PDF_VIRTUAL_W * aspect,
        p,
      };
    };

    const virtualStrokeToNormalized = (virtualStroke: InkStroke, aspect: number): InkStroke => ({
      ...virtualStroke,
      points: virtualStroke.points.map((pt) => ({
        x: Math.max(0, Math.min(1, pt.x / PDF_VIRTUAL_W)),
        y: Math.max(0, Math.min(1, pt.y / (PDF_VIRTUAL_W * Math.max(0.1, aspect)))),
        p: pt.p,
      })),
    });

    const armHoldToSnap = (latestPt: InkPoint, curTool: PdfTool) => {
      clearHoldTimer();
      if (shapeSnappedRef.current) return;
      holdAnchorRef.current = latestPt;

      if (curTool === "marker") {
        // Pause 360ms at end of a fluorescent marker line -> snap to crisp horizontal/straight strip!
        holdTimerRef.current = window.setTimeout(() => {
          const active = activeStrokeRef.current;
          if (!active || active.points.length < 5) return;
          const first = active.points[0];
          const last = active.points[active.points.length - 1];
          const dx = Math.abs(last.x - first.x);
          const dy = Math.abs(last.y - first.y);
          if (Math.hypot(dx, dy) < 24) return;
          const endY = dx > dy * 3.5 ? first.y : last.y;
          activeStrokeRef.current = {
            ...active,
            points: [
              { x: first.x, y: first.y, p: 0.5 },
              { x: last.x, y: endY, p: 0.5 },
            ],
          };
          predictedPointsRef.current = [];
          shapeSnappedRef.current = true;
          actionsRef.current.scheduleWetPaint();
          actionsRef.current.onGestureNotice?.("Snapped straight highlight");
        }, 360);
        return;
      }

      if (curTool === "ink" && (stateRef.current.pencilSettings?.holdToSnapShapes ?? true)) {
        holdTimerRef.current = window.setTimeout(() => {
          const active = activeStrokeRef.current;
          if (!active || active.points.length < 10) return;
          const snapped = recognizeShape(active.points);
          if (snapped) {
            activeStrokeRef.current = {
              ...active,
              points: snapped.points,
              simulatePressure: false,
            };
            predictedPointsRef.current = [];
            shapeSnappedRef.current = true;
            actionsRef.current.scheduleWetPaint();
            actionsRef.current.onGestureNotice?.(`Snapped to ${snapped.kind}`);
          }
        }, 560);
      }
    };

    const runEraserAt = (vx: number, vy: number, nx: number, ny: number) => {
      const { pageAnnotations: anns, pageSizeCss: sz } = stateRef.current;
      const aspect = sz.h / Math.max(1, sz.w);
      let changed = false;

      for (const ann of anns) {
        if (ann.kind === "highlight" && ann.rect) {
          if (
            !erasedHighlightAnnIdsRef.current.has(ann.id) &&
            nx >= ann.rect.x &&
            nx <= ann.rect.x + ann.rect.w &&
            ny >= ann.rect.y &&
            ny <= ann.rect.y + ann.rect.h
          ) {
            erasedHighlightAnnIdsRef.current.add(ann.id);
            changed = true;
          }
          continue;
        }
        if (ann.kind !== "ink") continue;
        for (const s of getAnnotationStrokes(ann)) {
          if (erasedStrokeIdsRef.current.has(s.id)) continue;
          const vs = actionsRef.current.getCachedVirtualStroke(s, aspect);
          if (strokeHitTest(vs, vx, vy, PDF_ERASER_RADIUS)) {
            erasedStrokeIdsRef.current.add(s.id);
            changed = true;
          }
        }
      }
      return changed;
    };

    const onPointerDown = (e: PointerEvent) => {
      const st = stateRef.current;
      if (!st.activePdf || st.tool === "select") return;
      if (e.button !== 0 && e.pointerType === "mouse") return;

      const isPen = e.pointerType === "pen";
      if (isPen) {
        lockDocumentSelection();
        actionsRef.current.onDetectedApplePencil?.();
        setLocalPalmRejection(true);
      }

      // Palm rejection: ignore finger/palm touches during drawing tools so 1-finger scrolls PDF!
      if (
        !isPen &&
        e.pointerType === "touch" &&
        st.palmRejection &&
        (st.tool === "marker" || st.tool === "ink" || st.tool === "eraser")
      ) {
        if (
          activePointerIdRef.current !== null ||
          performance.now() - lastPenTimeRef.current < 850
        ) {
          e.preventDefault();
        }
        return;
      }

      // Recover cleanly if a previous pointer missed pointerup
      if (activePointerIdRef.current !== null && activePointerIdRef.current !== e.pointerId) {
        if (!isPen) {
          e.preventDefault();
          return;
        }
        if (activeStrokeRef.current && activeStrokeRef.current.points.length > 1) {
          const prevAspect = st.pageSizeCss.h / Math.max(1, st.pageSizeCss.w);
          const normPrev = virtualStrokeToNormalized(activeStrokeRef.current, prevAspect);
          activeStrokeRef.current = null;
          actionsRef.current.commitPencilStrokeByRegion(normPrev);
        }
        activePointerIdRef.current = null;
      }

      e.preventDefault();
      e.stopPropagation();
      try {
        overlay.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events
      }

      cachedRect = overlay.getBoundingClientRect();
      activePointerIdRef.current = e.pointerId;
      hoverCursorRef.current = null;

      const norm = toNorm(e.clientX, e.clientY, cachedRect);

      if (st.tool === "note") {
        activePointerIdRef.current = null;
        setPendingNoteCoord(norm);
        setNoteInput("");
        return;
      }

      if (st.tool === "highlight" || st.tool === "ask-ai") {
        dragStartRef.current = norm;
        const r = { x: norm.x, y: norm.y, w: 0, h: 0 };
        draftRectRef.current = r;
        setDraftRect(r);
        return;
      }

      const vpt = toVirtualPt(e.clientX, e.clientY, e.pressure, isPen, cachedRect);

      if (st.tool === "eraser") {
        erasedStrokeIdsRef.current = new Set();
        erasedHighlightAnnIdsRef.current = new Set();
        eraserCursorRef.current = { vx: vpt.x, vy: vpt.y };
        if (runEraserAt(vpt.x, vpt.y, norm.x, norm.y)) {
          actionsRef.current.paintStaticLayers();
        }
        actionsRef.current.scheduleWetPaint();
        return;
      }

      if (st.tool === "marker") {
        shapeSnappedRef.current = false;
        predictedPointsRef.current = [];
        activeStrokeRef.current = {
          id: newId("pdf-hlk"),
          tool: "highlighter",
          color: st.fluorescentColor,
          width: st.markerWidth,
          opacity: 0.46,
          points: [{ x: vpt.x, y: vpt.y, p: 0.5 }],
          simulatePressure: false,
        };
        actionsRef.current.scheduleWetPaint();
        return;
      }

      if (st.tool === "ink") {
        shapeSnappedRef.current = false;
        predictedPointsRef.current = [];
        activeStrokeRef.current = {
          id: newId("pdf-stk"),
          tool: "pen",
          color: st.penColor,
          width: st.penWidth,
          opacity: 1,
          points: [vpt],
          simulatePressure: !isPen,
        };
        actionsRef.current.scheduleWetPaint();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const st = stateRef.current;
      const isPen = e.pointerType === "pen";
      if (isPen) {
        lastPenTimeRef.current = performance.now();
      }

      // Apple Pencil Hover Preview (before contact)
      if (activePointerIdRef.current === null) {
        if (
          isPen &&
          e.buttons === 0 &&
          (st.pencilSettings?.hoverPreview ?? true) &&
          (st.tool === "marker" || st.tool === "ink" || st.tool === "eraser")
        ) {
          const rect = overlay.getBoundingClientRect();
          const vpt = toVirtualPt(e.clientX, e.clientY, 0.5, true, rect);
          hoverCursorRef.current = { vx: vpt.x, vy: vpt.y };
          actionsRef.current.scheduleWetPaint();
        }
        return;
      }

      if (e.pointerId !== activePointerIdRef.current) return;
      e.preventDefault();

      const rect = cachedRect ?? overlay.getBoundingClientRect();

      if ((st.tool === "highlight" || st.tool === "ask-ai") && dragStartRef.current) {
        const pt = toNorm(e.clientX, e.clientY, rect);
        const start = dragStartRef.current;
        const r = {
          x: Math.min(start.x, pt.x),
          y: Math.min(start.y, pt.y),
          w: Math.abs(pt.x - start.x),
          h: Math.abs(pt.y - start.y),
        };
        draftRectRef.current = r;
        setDraftRect(r);
        return;
      }

      const coalesced =
        typeof e.getCoalescedEvents === "function" && e.getCoalescedEvents().length > 0
          ? e.getCoalescedEvents()
          : [e];

      if (st.tool === "eraser") {
        let newlyErased = false;
        for (const ev of coalesced) {
          const vpt = toVirtualPt(ev.clientX, ev.clientY, ev.pressure, isPen, rect);
          const norm = toNorm(ev.clientX, ev.clientY, rect);
          eraserCursorRef.current = { vx: vpt.x, vy: vpt.y };
          if (runEraserAt(vpt.x, vpt.y, norm.x, norm.y)) {
            newlyErased = true;
          }
        }
        if (newlyErased) actionsRef.current.paintStaticLayers();
        actionsRef.current.scheduleWetPaint();
        return;
      }

      const active = activeStrokeRef.current;
      if (!active) return;

      // Live endpoint stretch after hold-to-snap straight line / highlight
      if (shapeSnappedRef.current) {
        const anchor = holdAnchorRef.current;
        const curPt = toVirtualPt(e.clientX, e.clientY, e.pressure, isPen, rect);
        if (anchor && Math.hypot(curPt.x - anchor.x, curPt.y - anchor.y) > 14) {
          const first = active.points[0];
          if (first && active.points.length === 2) {
            const dx = Math.abs(curPt.x - first.x);
            const dy = Math.abs(curPt.y - first.y);
            const endY = st.tool === "marker" && dx > dy * 3.5 ? first.y : curPt.y;
            active.points = [first, { x: curPt.x, y: endY, p: curPt.p }];
            actionsRef.current.scheduleWetPaint();
          }
        }
        return;
      }

      for (const ev of coalesced) {
        const vpt = toVirtualPt(
          ev.clientX,
          ev.clientY,
          st.tool === "marker" ? 0.5 : ev.pressure,
          isPen,
          rect
        );
        const pts = active.points;
        const last = pts[pts.length - 1];
        if (last && Math.hypot(vpt.x - last.x, vpt.y - last.y) < 0.75) continue;
        pts.push(st.tool === "marker" ? { ...vpt, p: 0.5 } : vpt);
      }

      // Zero-lag Apple Pencil tip prediction (never saved permanently)
      const predicted =
        isPen && typeof e.getPredictedEvents === "function" ? e.getPredictedEvents() : [];
      predictedPointsRef.current = predicted
        .slice(0, 2)
        .map((pev) =>
          toVirtualPt(
            pev.clientX,
            pev.clientY,
            st.tool === "marker" ? 0.5 : pev.pressure,
            true,
            rect
          )
        );

      const latest = active.points[active.points.length - 1];
      if (latest) {
        if (
          !holdAnchorRef.current ||
          Math.hypot(latest.x - holdAnchorRef.current.x, latest.y - holdAnchorRef.current.y) > 3.6
        ) {
          armHoldToSnap(latest, st.tool);
        }
      }

      actionsRef.current.scheduleWetPaint();
    };

    const finishPointer = (e: PointerEvent) => {
      if (e.pointerType === "pen") {
        scheduleUnlockDocumentSelection();
      }
      if (e.pointerId !== activePointerIdRef.current) return;
      try {
        if (overlay.hasPointerCapture(e.pointerId)) {
          overlay.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      activePointerIdRef.current = null;
      cachedRect = null;
      clearHoldTimer();
      predictedPointsRef.current = [];

      const st = stateRef.current;
      const pdf = st.activePdf;
      if (!pdf) return;

      if (st.tool === "ask-ai" && draftRectRef.current) {
        const selectedRect = draftRectRef.current;
        dragStartRef.current = null;
        draftRectRef.current = null;
        setDraftRect(null);
        if (selectedRect.w > 0.012 && selectedRect.h > 0.008) {
          actionsRef.current.openAiForRect(selectedRect);
        }
        return;
      }

      if (st.tool === "highlight" && draftRectRef.current) {
        const selectedRect = draftRectRef.current;
        dragStartRef.current = null;
        draftRectRef.current = null;
        setDraftRect(null);
        if (selectedRect.w > 0.012 && selectedRect.h > 0.006) {
          const autoExtracted =
            actionsRef.current.extractTextInRect(selectedRect) ||
            `Fluorescent highlight (p. ${st.pageNum})`;
          const annId = `hl-${Date.now()}`;
          const ann: PdfAnnotationItem = {
            id: annId,
            page: st.pageNum,
            kind: "highlight",
            color: st.fluorescentColor,
            rect: selectedRect,
            text: autoExtracted,
            createdAt: Date.now(),
          };
          actionsRef.current.commitAnnotationsWithHistory([...pdf.annotations, ann]);
          setRecentHighlightBanner({
            id: annId,
            text: autoExtracted,
            page: st.pageNum,
            rect: selectedRect,
          });
        }
        return;
      }

      if (st.tool === "eraser") {
        eraserCursorRef.current = null;
        const droppedStrokes = erasedStrokeIdsRef.current;
        const droppedHighlights = erasedHighlightAnnIdsRef.current;
        if (droppedStrokes.size > 0 || droppedHighlights.size > 0) {
          erasedStrokeIdsRef.current = new Set();
          erasedHighlightAnnIdsRef.current = new Set();
          const aspect = st.pageSizeCss.h / Math.max(1, st.pageSizeCss.w);
          const nextAnnotations: PdfAnnotationItem[] = [];

          for (const ann of pdf.annotations) {
            if (droppedHighlights.has(ann.id)) continue;
            if (ann.page !== st.pageNum || ann.kind !== "ink") {
              nextAnnotations.push(ann);
              continue;
            }
            const strokes = getAnnotationStrokes(ann);
            const remaining = strokes.filter((s) => !droppedStrokes.has(s.id));
            if (remaining.length === 0) continue;
            if (remaining.length === strokes.length) {
              nextAnnotations.push(ann);
              continue;
            }
            nextAnnotations.push({
              ...ann,
              stroke: undefined,
              strokes: remaining,
              rect: computeNormalizedRectFromStrokes(remaining, aspect),
            });
          }
          actionsRef.current.commitAnnotationsWithHistory(nextAnnotations);
        } else {
          actionsRef.current.scheduleWetPaint();
        }
        return;
      }

      const completedVirtual = activeStrokeRef.current;
      activeStrokeRef.current = null;
      if (!completedVirtual || completedVirtual.points.length < 2) {
        shapeSnappedRef.current = false;
        actionsRef.current.scheduleWetPaint();
        return;
      }

      const aspect = st.pageSizeCss.h / Math.max(1, st.pageSizeCss.w);

      // Check Apple Pencil Scratch-Out Gesture on Margin Pen strokes!
      if (
        (st.pencilSettings?.scratchToErase ?? true) &&
        !shapeSnappedRef.current &&
        completedVirtual.tool === "pen"
      ) {
        const pagePenVirtualStrokes: InkStroke[] = [];
        for (const ann of st.pageAnnotations) {
          if (ann.kind !== "ink") continue;
          for (const s of getAnnotationStrokes(ann)) {
            if (s.tool !== "highlighter") {
              pagePenVirtualStrokes.push(actionsRef.current.getCachedVirtualStroke(s, aspect));
            }
          }
        }
        if (pagePenVirtualStrokes.length > 0) {
          const scratchedIds = detectScratchOut(completedVirtual.points, pagePenVirtualStrokes);
          if (scratchedIds && scratchedIds.size > 0) {
            shapeSnappedRef.current = false;
            const nextAnns: PdfAnnotationItem[] = [];
            for (const ann of pdf.annotations) {
              if (ann.page !== st.pageNum || ann.kind !== "ink") {
                nextAnns.push(ann);
                continue;
              }
              const strokes = getAnnotationStrokes(ann);
              const remaining = strokes.filter((s) => !scratchedIds.has(s.id));
              if (remaining.length === 0) continue;
              nextAnns.push(
                remaining.length === strokes.length
                  ? ann
                  : {
                      ...ann,
                      stroke: undefined,
                      strokes: remaining,
                      rect: computeNormalizedRectFromStrokes(remaining, aspect),
                    }
              );
            }
            actionsRef.current.commitAnnotationsWithHistory(nextAnns);
            actionsRef.current.onGestureNotice?.(
              `Scratched out ${scratchedIds.size} stroke${scratchedIds.size > 1 ? "s" : ""}`
            );
            actionsRef.current.scheduleWetPaint();
            return;
          }
        }
      }

      shapeSnappedRef.current = false;
      const completedNormalized = virtualStrokeToNormalized(completedVirtual, aspect);
      actionsRef.current.commitPencilStrokeByRegion(completedNormalized);
      actionsRef.current.scheduleWetPaint();
    };

    const onPointerLeave = () => {
      if (hoverCursorRef.current) {
        hoverCursorRef.current = null;
        actionsRef.current.scheduleWetPaint();
      }
    };

    // Palm-safe 1-finger PDF page scroll + 2-finger Undo / 3-finger Redo
    let touchGesture: {
      maxTouches: number;
      startTime: number;
      moved: boolean;
      origins: Array<{ x: number; y: number }>;
    } | null = null;

    let fingerPan: {
      lastX: number;
      lastY: number;
    } | null = null;

    const hasStylusTouch = (list: TouchList): boolean => {
      for (let i = 0; i < list.length; i++) {
        const t = list[i] as Touch & { touchType?: string };
        if (t.touchType === "stylus") return true;
      }
      return false;
    };

    const onTouchStart = (e: TouchEvent) => {
      const st = stateRef.current;
      if (st.tool === "select") return;

      if (hasStylusTouch(e.changedTouches) || hasStylusTouch(e.touches)) {
        lockDocumentSelection();
        fingerPan = null;
        touchGesture = null;
        if (e.cancelable) e.preventDefault();
        return;
      }

      const penRecentlyActive =
        activePointerIdRef.current !== null ||
        performance.now() - lastPenTimeRef.current < 850;

      if (penRecentlyActive) {
        fingerPan = null;
        touchGesture = null;
        if (e.cancelable) e.preventDefault();
        return;
      }

      const count = e.touches.length;
      if (
        st.palmRejection &&
        count === 1 &&
        (st.tool === "marker" || st.tool === "ink" || st.tool === "eraser")
      ) {
        fingerPan = {
          lastX: e.touches[0].clientX,
          lastY: e.touches[0].clientY,
        };
      } else {
        fingerPan = null;
      }

      if (st.pencilSettings?.twoFingerUndo ?? true) {
        const origins = Array.from(e.touches).map((t) => ({ x: t.clientX, y: t.clientY }));
        if (!touchGesture) {
          touchGesture = {
            maxTouches: count,
            startTime: performance.now(),
            moved: false,
            origins,
          };
        } else {
          touchGesture.maxTouches = Math.max(touchGesture.maxTouches, count);
          touchGesture.origins = origins;
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      const st = stateRef.current;
      if (st.tool === "select") return;

      if (hasStylusTouch(e.touches) || activePointerIdRef.current !== null) {
        fingerPan = null;
        if (e.cancelable) e.preventDefault();
        return;
      }

      if (performance.now() - lastPenTimeRef.current < 850) {
        if (e.cancelable) e.preventDefault();
        return;
      }

      // Effortless 1-finger PDF panning while Pencil tool stays on Fluorescent or Pen!
      if (fingerPan && e.touches.length === 1 && st.palmRejection) {
        const viewport = scrollViewportRef.current;
        if (viewport) {
          const curX = e.touches[0].clientX;
          const curY = e.touches[0].clientY;
          viewport.scrollLeft += fingerPan.lastX - curX;
          viewport.scrollTop += fingerPan.lastY - curY;
          fingerPan.lastX = curX;
          fingerPan.lastY = curY;
        }
        if (e.cancelable) e.preventDefault();
      }

      if (touchGesture) {
        for (let i = 0; i < e.touches.length; i++) {
          const orig = touchGesture.origins[i];
          if (
            orig &&
            Math.hypot(e.touches[i].clientX - orig.x, e.touches[i].clientY - orig.y) > 18
          ) {
            touchGesture.moved = true;
          }
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length === 0) {
        fingerPan = null;
      }
      if (!touchGesture || e.touches.length > 0) return;
      const elapsed = performance.now() - touchGesture.startTime;
      const { maxTouches, moved } = touchGesture;
      touchGesture = null;

      if (!moved && elapsed < 300) {
        if (maxTouches === 2) {
          if (e.cancelable) e.preventDefault();
          actionsRef.current.handleUndo();
          actionsRef.current.onGestureNotice?.("2-Finger Undo");
        } else if (maxTouches === 3) {
          if (e.cancelable) e.preventDefault();
          actionsRef.current.handleRedo();
          actionsRef.current.onGestureNotice?.("3-Finger Redo");
        }
      }
    };

    const blockSelection = (e: Event) => e.preventDefault();

    overlay.addEventListener("pointerdown", onPointerDown, { passive: false });
    overlay.addEventListener("pointermove", onPointerMove, { passive: false });
    overlay.addEventListener("pointerup", finishPointer);
    overlay.addEventListener("pointercancel", finishPointer);
    overlay.addEventListener("pointerleave", onPointerLeave);
    overlay.addEventListener("selectstart", blockSelection);
    overlay.addEventListener("touchstart", onTouchStart, { passive: false });
    overlay.addEventListener("touchmove", onTouchMove, { passive: false });
    overlay.addEventListener("touchend", onTouchEnd, { passive: false });

    return () => {
      clearHoldTimer();
      if (penUnlockTimerRef.current !== null) {
        window.clearTimeout(penUnlockTimerRef.current);
      }
      document.documentElement.classList.remove("is-pen-active");
      overlay.removeEventListener("pointerdown", onPointerDown);
      overlay.removeEventListener("pointermove", onPointerMove);
      overlay.removeEventListener("pointerup", finishPointer);
      overlay.removeEventListener("pointercancel", finishPointer);
      overlay.removeEventListener("pointerleave", onPointerLeave);
      overlay.removeEventListener("selectstart", blockSelection);
      overlay.removeEventListener("touchstart", onTouchStart);
      overlay.removeEventListener("touchmove", onTouchMove);
      overlay.removeEventListener("touchend", onTouchEnd);
    };
  }, [activePdf?.id]);

  /* ------------------------------------------------------------------------ */
  /* Sticky Note & Delete Handlers                                            */
  /* ------------------------------------------------------------------------ */

  const commitStickyNote = () => {
    if (!activePdf || !pendingNoteCoord || !noteInput.trim()) return;
    const ann: PdfAnnotationItem = {
      id: `note-${Date.now()}`,
      page: pageNum,
      kind: "note",
      color: "#254EDB",
      rect: { x: pendingNoteCoord.x, y: pendingNoteCoord.y, w: 0.03, h: 0.03 },
      text: noteInput.trim(),
      createdAt: Date.now(),
    };
    commitAnnotationsWithHistory([...activePdf.annotations, ann]);
    setPendingNoteCoord(null);
    setNoteInput("");
  };

  const deleteAnnotation = (annId: string) => {
    if (!activePdf) return;
    commitAnnotationsWithHistory(activePdf.annotations.filter((a) => a.id !== annId));
    if (recentHighlightBanner?.id === annId) {
      setRecentHighlightBanner(null);
    }
  };

  const handlePalmRejectionClick = () => {
    if (onTogglePalmRejection) {
      onTogglePalmRejection();
    } else {
      setLocalPalmRejection((v) => !v);
    }
  };

  const isFluorescentTool = tool === "marker" || tool === "highlight";

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          setIsDragOverPdf(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setIsDragOverPdf(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragOverPdf(false);
        const dropped = Array.from(e.dataTransfer?.files ?? []).find(
          (f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name)
        );
        if (dropped) {
          void triggerPdfFileUpload(dropped);
        }
      }}
      className="relative flex flex-1 h-full overflow-hidden bg-[#F6F7F9] dark:bg-[#0E1117]"
    >
      {/* Single Root File Input (never inside display:none; resets input AFTER reading bytes!) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="application/pdf,.pdf"
        className="sr-only"
        onChange={async (e) => {
          const input = e.currentTarget;
          const f = input.files?.[0];
          try {
            if (f) {
              await triggerPdfFileUpload(f);
            }
          } finally {
            input.value = "";
          }
        }}
      />

      {isDragOverPdf && (
        <div className="fixed inset-0 z-50 bg-blue-950/50 backdrop-blur-xs flex items-center justify-center p-6 pointer-events-none">
          <div className="px-6 py-5 rounded-2xl bg-white dark:bg-[#11161F] border-2 border-dashed border-[#254EDB] shadow-2xl flex items-center gap-3">
            <Upload className="w-5 h-5 text-[#254EDB]" />
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Drop Research PDF to Open in PDF Studio
            </span>
          </div>
        </div>
      )}
      {showLibraryDrawer && (
        <div
          onClick={() => setShowLibraryDrawer(false)}
          className="fixed inset-0 z-30 bg-slate-950/40"
        />
      )}
      {showAnnotationsDrawer && (
        <div
          onClick={() => setShowAnnotationsDrawer(false)}
          className={`fixed inset-0 z-30 bg-slate-950/40 ${
            isFullScreen || compact || aiRegion ? "" : "xl:hidden"
          }`}
        />
      )}

      {/* Left PDF Library Column (Hidden automatically in Full-Screen or Compact mode until toggled) */}
      <aside
        className={`${
          showLibraryDrawer
            ? "fixed inset-y-0 left-0 z-40 w-72 shadow-2xl flex flex-col"
            : compact || isFullScreen
            ? "hidden"
            : "hidden md:flex md:w-60"
        } shrink-0 border-r border-[#E2E6EC] dark:border-[#242B38] bg-white dark:bg-[#11161F] flex-col`}
      >
        <div className="p-3 border-b border-[#E2E6EC] dark:border-[#242B38] flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Research PDFs
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={isUploadingPdf}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[34px] px-2.5 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] disabled:opacity-50 flex items-center gap-1.5"
            >
              {isUploadingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>{isUploadingPdf ? "Opening…" : "Upload"}</span>
            </button>
            {showLibraryDrawer && (
              <button
                type="button"
                onClick={() => setShowLibraryDrawer(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {pdfs.map((pdf) => (
            <button
              key={pdf.id}
              type="button"
              onClick={() => {
                onSelectPdf(pdf.id);
                setShowLibraryDrawer(false);
              }}
              className={`w-full text-left p-2.5 rounded-lg transition-colors ${
                pdf.id === activePdf?.id
                  ? "bg-blue-50 dark:bg-blue-950/30 text-[#254EDB] dark:text-[#60A5FA]"
                  : "hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-700 dark:text-slate-200"
              }`}
            >
              <div className="text-xs font-semibold truncate">{pdf.title}</div>
              <div className="text-[11px] text-slate-400 mt-0.5 tabular-nums">
                {pdf.pageCount} pages · {pdf.annotations.length} regions
              </div>
            </button>
          ))}
        </div>

        {activePdf && onLinkPdfCitation && citations.length > 0 && (
          <div className="p-3 border-t border-[#E2E6EC] dark:border-[#242B38] space-y-1">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Linked Citation Key
            </span>
            <select
              value={activePdf.citationId ?? ""}
              onChange={(e) =>
                onLinkPdfCitation(activePdf.id, e.target.value || undefined)
              }
              className="w-full h-8 px-2 rounded-lg text-xs bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
            >
              <option value="">— Unlinked —</option>
              {citations.map((c) => (
                <option key={c.id} value={c.id}>
                  @{c.citeKey} ({c.year})
                </option>
              ))}
            </select>
          </div>
        )}
      </aside>

      {/* Center PDF Viewport */}
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
        {/* PDF Annotation, Pencil Smoothness & AI Toolbar (collapsible in Full Screen!) */}
        {(!isFullScreen || !hideToolbarInFull) && (
          <div className="flex flex-wrap items-center justify-between gap-1.5 px-3 py-1.5 bg-white dark:bg-[#11161F] border-b border-[#E2E6EC] dark:border-[#242B38]">
            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => setShowLibraryDrawer(true)}
                className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 ${
                  compact || isFullScreen ? "" : "md:hidden"
                }`}
                title="Open PDF Library"
              >
                <FolderOpen className="w-4 h-4" />
              </button>

              <button
                type="button"
                disabled={isUploadingPdf}
                onClick={() => fileInputRef.current?.click()}
                className={`min-h-[36px] px-2.5 flex items-center gap-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-[#254EDB] dark:text-[#60A5FA] border border-blue-200/70 dark:border-blue-800/60 text-xs font-semibold hover:bg-blue-100/80 dark:hover:bg-blue-900/40 disabled:opacity-50 whitespace-nowrap ${
                  compact || isFullScreen ? "" : "md:hidden"
                }`}
                title="Upload Research PDF"
              >
                {isUploadingPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>Upload</span>
              </button>

              <button
                type="button"
                onClick={() => setTool("select")}
                title="Pan & Scroll PDF"
                className={`min-h-[36px] px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap ${
                  tool === "select"
                    ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <MousePointer className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Scroll</span>
              </button>

              <button
                type="button"
                onClick={() => setTool("marker")}
                title="Fluorescent Marker (240Hz Apple Pencil highlight — pause at end to snap straight!)"
                className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1 whitespace-nowrap transition-colors ${
                  tool === "marker"
                    ? "bg-[#FFEA00] text-slate-950 ring-1 ring-amber-400 shadow-2xs"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <Highlighter className="w-3.5 h-3.5" />
                <span>Fluorescent</span>
              </button>

              <button
                type="button"
                onClick={() => setTool("highlight")}
                title="Fluorescent Area Box (Drag over multi-line paragraphs & auto-extract quote)"
                className={`min-h-[36px] px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap ${
                  tool === "highlight"
                    ? "bg-amber-500 text-slate-950 font-semibold"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <SquareDashedMousePointer className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Area Box</span>
              </button>

              {/* Special Whole-Document Context-Aware Ask AI Area Tool */}
              <button
                type="button"
                onClick={() => setTool("ask-ai")}
                title="Select any confusing equation, passage, or figure to ask AI (uses whole-PDF context)"
                className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  tool === "ask-ai"
                    ? "bg-violet-600 text-white shadow-xs ring-2 ring-violet-400/50"
                    : "bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800/70 hover:bg-violet-100 dark:hover:bg-violet-900/40"
                }`}
              >
                <ScanSearch className="w-3.5 h-3.5" />
                <span>Ask AI</span>
              </button>

              <button
                type="button"
                onClick={() => setTool("ink")}
                title="240Hz Pressure-Sensitive Margin Pen (groups writing region-by-region)"
                className={`min-h-[36px] px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap ${
                  tool === "ink"
                    ? "bg-[#254EDB] text-white"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <PenTool className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Pen</span>
              </button>

              <button
                type="button"
                onClick={() => setTool("note")}
                title="Pin Sticky Margin Note"
                className={`min-h-[36px] px-2 rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap ${
                  tool === "note"
                    ? "bg-[#254EDB] text-white"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setTool("eraser")}
                title="Stroke-Accurate Eraser"
                className={`min-h-[36px] min-w-[34px] px-2 rounded-lg text-xs font-medium flex items-center justify-center ${
                  tool === "eraser"
                    ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <Eraser className="w-3.5 h-3.5" />
              </button>

              {/* Color Swatches & Nib Widths */}
              {tool === "ink" ? (
                <div className="flex items-center gap-1 ml-1 px-1.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1B2230]">
                  {PEN_INK_SWATCHES.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      title={c.label}
                      onClick={() => setPenColor(c.value)}
                      className={`w-4.5 h-4.5 rounded-full border transition-transform ${
                        penColor === c.value
                          ? "scale-115 ring-2 ring-slate-900 dark:ring-white"
                          : "border-slate-300 dark:border-slate-600"
                      }`}
                      style={{ backgroundColor: c.value }}
                    />
                  ))}
                  <div className="hidden sm:flex items-center gap-0.5 ml-1 pl-1 border-l border-slate-300 dark:border-slate-700">
                    {WIDTH_PRESETS.slice(0, 3).map((w) => (
                      <button
                        key={w.value}
                        type="button"
                        onClick={() => setPenWidth(w.value)}
                        title={`${w.label} Pen`}
                        className={`w-6 h-6 rounded flex items-center justify-center ${
                          Math.abs(penWidth - w.value) < 0.35
                            ? "bg-white dark:bg-slate-800 shadow-2xs"
                            : "hover:bg-white/60 dark:hover:bg-slate-800/60"
                        }`}
                      >
                        <span
                          className="rounded-full bg-slate-800 dark:bg-slate-100 block"
                          style={{
                            width: `${Math.max(3, Math.min(10, w.value * 1.7))}px`,
                            height: `${Math.max(3, Math.min(10, w.value * 1.7))}px`,
                          }}
                        />
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-1 ml-1 px-1.5 py-1 rounded-lg bg-slate-100 dark:bg-[#1B2230]">
                  {FLUORESCENT_SWATCHES.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      title={c.label}
                      onClick={() => {
                        setFluorescentColor(c.value);
                        if (!isFluorescentTool) setTool("marker");
                      }}
                      className={`w-4.5 h-4.5 rounded-full border transition-transform ${
                        fluorescentColor === c.value && isFluorescentTool
                          ? "scale-115 ring-2 ring-slate-900 dark:ring-white"
                          : "border-slate-300/80 dark:border-slate-600"
                      }`}
                      style={{ backgroundColor: c.value }}
                    />
                  ))}
                  {tool === "marker" && (
                    <div className="hidden sm:flex items-center gap-0.5 ml-1 pl-1 border-l border-slate-300 dark:border-slate-700">
                      {[
                        { label: "Slim", w: 15 },
                        { label: "Med", w: 22 },
                        { label: "Wide", w: 32 },
                      ].map((preset) => (
                        <button
                          key={preset.w}
                          type="button"
                          onClick={() => setMarkerWidth(preset.w)}
                          title={`${preset.label} Fluorescent Tip`}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                            markerWidth === preset.w
                              ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs"
                              : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1">
              {/* Undo / Redo + Palm Rejection */}
              <button
                type="button"
                onClick={handleUndo}
                disabled={undoStack.length === 0}
                title="Undo (or 2-finger tap on PDF)"
                className="min-h-[36px] min-w-[32px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                title="Redo (or 3-finger tap on PDF)"
                className="min-h-[36px] min-w-[32px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={handlePalmRejectionClick}
                title={
                  palmRejection
                    ? "Palm Rejection Active (Apple Pencil writes/highlights, 1-finger scrolls PDF)"
                    : "Finger + Pencil Drawing Enabled (Tap to lock to Apple Pencil only)"
                }
                className={`min-h-[36px] px-2 rounded-lg text-xs font-medium flex items-center gap-1 transition-colors ${
                  palmRejection
                    ? "bg-emerald-600 text-white"
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <Hand className="w-3.5 h-3.5" />
                <span className="hidden 2xl:inline">
                  {palmRejection ? (pencilDetected ? "Pencil" : "Palm Guard") : "Touch"}
                </span>
              </button>

              {/* 1-Tap AI Provider Key Setup Button */}
              <button
                type="button"
                onClick={() => setIsAiKeyModalOpen(true)}
                title={
                  aiKeyReady
                    ? `AI Key Active (${activeProviderLabel}) — Click to switch provider or model`
                    : "Add AI Provider API Key (Gemini, OpenAI, Claude, or OpenRouter)"
                }
                className="min-h-[36px] px-2.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-violet-500 flex items-center gap-1.5 whitespace-nowrap"
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    aiKeyReady ? "bg-emerald-500" : "bg-amber-500"
                  }`}
                />
                <KeyRound className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">AI Key</span>
              </button>

              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                  disabled={pageNum <= 1}
                  className="min-h-[36px] min-w-[30px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-xs font-mono px-1 tabular-nums text-slate-600 dark:text-slate-300">
                  {pageNum}/{totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setPageNum((p) => Math.min(totalPages, p + 1))}
                  disabled={pageNum >= totalPages}
                  className="min-h-[36px] min-w-[30px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setScale((s) => Math.max(0.6, Number((s - 0.15).toFixed(2))))}
                className="min-h-[36px] min-w-[30px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setScale((s) => Math.min(2.6, Number((s + 0.15).toFixed(2))))}
                className="min-h-[36px] min-w-[30px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>

              {activePdf && !compact && !isFullScreen && (
                <button
                  type="button"
                  onClick={() => onExtractToNote(activePdf)}
                  className="min-h-[36px] px-2.5 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline">Extract Note</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowAnnotationsDrawer((v) => !v)}
                className={`min-h-[36px] min-w-[34px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 ${
                  compact || aiRegion || isFullScreen ? "" : "xl:hidden"
                }`}
                title="Page Annotation Regions"
              >
                <List className="w-4 h-4" />
              </button>

              {isFullScreen && (
                <button
                  type="button"
                  onClick={() => setHideToolbarInFull(true)}
                  title="Collapse toolbar for Pure PDF reading & highlighting"
                  className="min-h-[36px] px-2 rounded-lg text-xs font-medium text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                >
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Pure PDF</span>
                </button>
              )}

              {onToggleFullScreen && (
                <button
                  type="button"
                  onClick={onToggleFullScreen}
                  title={
                    isFullScreen
                      ? "Exit Full Screen PDF Studio (Esc)"
                      : "Full Screen PDF Studio (⌘⇧F)"
                  }
                  className={`min-h-[36px] px-2.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                    isFullScreen
                      ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                      : "border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  }`}
                >
                  {isFullScreen ? (
                    <>
                      <Minimize2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Exit Full</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="w-3.5 h-3.5" />
                      <span className="hidden xl:inline">Full Screen</span>
                    </>
                  )}
                </button>
              )}

              {compact && onCloseCompact && (
                <button
                  type="button"
                  onClick={onCloseCompact}
                  title="Close Split PDF Reader"
                  className="min-h-[36px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Floating Mini Pill when in Pure PDF Full Screen */}
        {isFullScreen && hideToolbarInFull && (
          <div className="fixed bottom-4 right-4 z-30 flex items-center gap-1.5">
            <div className="flex items-center gap-0.5 px-2 py-1 rounded-full bg-white/95 dark:bg-[#181E29]/95 backdrop-blur-md border border-slate-200 dark:border-slate-700 shadow-md text-xs">
              <button
                type="button"
                disabled={pageNum <= 1}
                onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                className="p-0.5 disabled:opacity-35"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="font-mono px-1 tabular-nums">
                {pageNum}/{totalPages}
              </span>
              <button
                type="button"
                disabled={pageNum >= totalPages}
                onClick={() => setPageNum((p) => Math.min(totalPages, p + 1))}
                className="p-0.5 disabled:opacity-35"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={() => setHideToolbarInFull(false)}
              className="px-2.5 py-1.5 rounded-full text-xs font-medium bg-white/95 dark:bg-[#181E29]/95 backdrop-blur-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 shadow-md flex items-center gap-1"
            >
              <ChevronDown className="w-3.5 h-3.5" />
              <span>Toolbar</span>
            </button>
            {onToggleFullScreen && (
              <button
                type="button"
                onClick={onToggleFullScreen}
                className="px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-900/95 dark:bg-slate-100/95 backdrop-blur-md text-white dark:text-slate-900 shadow-md flex items-center gap-1.5"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span>Exit Full Screen</span>
              </button>
            )}
          </div>
        )}

        {/* Helpful Mode Hint Banner when Ask AI Area Tool is active */}
        {tool === "ask-ai" && !aiRegion && (
          <div className="px-4 py-1.5 bg-violet-600 text-white text-xs flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>
                <strong>Ask AI Tool Active:</strong> Drag a box around any equation, paragraph,
                proof, or figure you want explained using the whole document&apos;s context.
              </span>
            </div>
            <span className="text-[11px] font-mono opacity-90 whitespace-nowrap">
              {isIndexingDoc
                ? `Indexing PDF (${indexedPagesCount}/${totalPages}p)…`
                : `Whole PDF Ready (${totalPages}p)`}
            </span>
          </div>
        )}

        {/* Scrollable PDF Viewport + Cached Static Layers + Desynchronized 240Hz Wet Layer */}
        <div
          ref={scrollViewportRef}
          className={`relative flex-1 overflow-auto flex justify-center items-start ${
            isFullScreen ? "p-2 sm:p-4" : "p-3 sm:p-5"
          }`}
        >
          {pdfRenderError ? (
            <div className="max-w-md w-full mt-10 rounded-2xl bg-white dark:bg-[#11161F] border border-rose-200 dark:border-rose-900/60 shadow-lg p-6 text-center space-y-3">
              <div className="w-10 h-10 mx-auto rounded-full bg-rose-100 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Could Not Render PDF
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {pdfRenderError}
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setPdfRenderError(null);
                    setReloadNonce((n) => n + 1);
                  }}
                  className="min-h-[36px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Retry Render
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[36px] px-3.5 rounded-xl bg-[#254EDB] text-white text-xs font-semibold hover:bg-[#1E40AF] flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload Another PDF</span>
                </button>
              </div>
            </div>
          ) : activePdf ? (
            <div className="relative inline-block shadow-md border border-slate-300 dark:border-slate-700 bg-white select-none min-w-[260px] min-h-[260px]">
              {(isUploadingPdf || isRenderingFirstPage) && (
                <div className="absolute inset-0 z-20 bg-white/85 dark:bg-[#11161F]/85 backdrop-blur-2xs flex flex-col items-center justify-center gap-2">
                  <Loader2 className="w-6 h-6 text-[#254EDB] animate-spin" />
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {isUploadingPdf ? "Reading PDF file…" : "Rendering PDF page…"}
                  </span>
                </div>
              )}
              <canvas ref={pdfCanvasRef} className="block" />

              {/* Layer 1: Fluorescent Area Highlights SVG (True Multiply Blend) */}
              <svg
                style={{ mixBlendMode: "multiply" }}
                className="absolute inset-0 w-full h-full pointer-events-none"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
              >
                {pageAnnotations.map((ann) => {
                  if (
                    ann.kind === "highlight" &&
                    ann.rect &&
                    !erasedHighlightAnnIdsRef.current.has(ann.id)
                  ) {
                    return (
                      <rect
                        key={ann.id}
                        x={ann.rect.x * 100}
                        y={ann.rect.y * 100}
                        width={ann.rect.w * 100}
                        height={ann.rect.h * 100}
                        rx={0.25}
                        fill={ann.color}
                        fillOpacity={0.44}
                      />
                    );
                  }
                  return null;
                })}

                {draftRect && tool === "highlight" && (
                  <rect
                    x={draftRect.x * 100}
                    y={draftRect.y * 100}
                    width={draftRect.w * 100}
                    height={draftRect.h * 100}
                    rx={0.25}
                    fill={fluorescentColor}
                    fillOpacity={0.44}
                  />
                )}
              </svg>

              {/* Layer 2: Cached Static Fluorescent Marker Canvas (True Multiply Blend) */}
              <canvas
                ref={staticMarkerCanvasRef}
                style={{ mixBlendMode: "multiply" }}
                className="absolute inset-0 w-full h-full pointer-events-none block"
              />

              {/* Layer 3: Cached Static Margin Pen Ink Canvas */}
              <canvas
                ref={staticInkCanvasRef}
                className="absolute inset-0 w-full h-full pointer-events-none block"
              />

              {/* Layer 4: Zero-Lag 240Hz Desynchronized Wet Ink + Predicted Tip + Hover Ring */}
              <canvas
                ref={wetCanvasRef}
                style={tool === "marker" ? { mixBlendMode: "multiply" } : undefined}
                className="absolute inset-0 w-full h-full pointer-events-none block"
              />

              {/* Layer 5: Ask AI Selection Marquee Overlay */}
              <svg
                className="absolute inset-0 w-full h-full pointer-events-none"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
              >
                {aiRegion && aiRegion.page === pageNum && (
                  <rect
                    x={aiRegion.rect.x * 100}
                    y={aiRegion.rect.y * 100}
                    width={aiRegion.rect.w * 100}
                    height={aiRegion.rect.h * 100}
                    fill="#7C3AED"
                    fillOpacity={0.08}
                    stroke="#7C3AED"
                    strokeWidth={0.35}
                    strokeDasharray="1.2 0.8"
                  />
                )}
                {draftRect && tool === "ask-ai" && (
                  <rect
                    x={draftRect.x * 100}
                    y={draftRect.y * 100}
                    width={draftRect.w * 100}
                    height={draftRect.h * 100}
                    fill="#7C3AED"
                    fillOpacity={0.14}
                    stroke="#7C3AED"
                    strokeWidth={0.4}
                    strokeDasharray="1.2 0.8"
                  />
                )}
              </svg>

              {/* Layer 6: Permanent Native 240Hz Pointer & Palm-Safe Touch Surface */}
              <div
                ref={overlayRef}
                onContextMenu={(e) => e.preventDefault()}
                onDragStart={(e) => e.preventDefault()}
                className={`absolute inset-0 select-none ${
                  tool === "select" ? "pointer-events-none" : "cursor-crosshair ink-surface"
                }`}
                style={{ WebkitTouchCallout: "none", WebkitUserSelect: "none" }}
              >
                {pageAnnotations
                  .filter((a) => a.kind === "note" && a.rect)
                  .map((ann, idx) => (
                    <div
                      key={ann.id}
                      style={{
                        left: `${ann.rect!.x * 100}%`,
                        top: `${ann.rect!.y * 100}%`,
                      }}
                      title={ann.text}
                      className="absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-[#254EDB] text-white text-[11px] font-mono font-semibold flex items-center justify-center shadow"
                    >
                      {idx + 1}
                    </div>
                  ))}
              </div>

              {/* Popover for Pending Margin Note */}
              {pendingNoteCoord && (
                <div className="absolute left-1/2 top-5 -translate-x-1/2 z-30 w-80 max-w-[92%] bg-white dark:bg-[#1A202C] border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl p-3 space-y-2">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Add Margin Annotation
                  </div>
                  <textarea
                    rows={3}
                    autoFocus
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder="Write research note or hypothesis..."
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent outline-none focus:border-[#254EDB]"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setPendingNoteCoord(null)}
                      className="px-2.5 py-1.5 text-xs text-slate-500"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={commitStickyNote}
                      className="px-3 py-1.5 rounded-lg bg-[#254EDB] text-white text-xs font-medium"
                    >
                      Pin Note
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="max-w-md w-full mt-12 rounded-2xl bg-white dark:bg-[#11161F] border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center space-y-3 shadow-xs">
              <div className="w-11 h-11 mx-auto rounded-full bg-blue-50 dark:bg-blue-950/40 text-[#254EDB] dark:text-[#60A5FA] flex items-center justify-center">
                {isUploadingPdf ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <Upload className="w-5 h-5" />
                )}
              </div>
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {isUploadingPdf ? "Opening Research PDF…" : "Open a Research PDF"}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Upload or drag &amp; drop any PDF paper to highlight with true fluorescent ink and
                  ask context-aware AI questions across the entire document.
                </p>
              </div>
              <button
                type="button"
                disabled={isUploadingPdf}
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[40px] px-4 mx-auto rounded-xl bg-[#254EDB] text-white text-xs font-semibold hover:bg-[#1E40AF] disabled:opacity-50 flex items-center gap-2"
              >
                <Upload className="w-4 h-4" />
                <span>Choose PDF File</span>
              </button>
            </div>
          )}

          {/* Non-blocking Quick Action Chip after Area Highlight */}
          {recentHighlightBanner && recentHighlightBanner.page === pageNum && (
            <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3.5 py-2 rounded-full bg-slate-900/95 dark:bg-[#181F2C]/95 text-white text-xs shadow-xl backdrop-blur-md border border-slate-700/60">
              <span className="text-slate-300 truncate max-w-[180px]">
                Highlighted p. {recentHighlightBanner.page}
              </span>
              {onSendExcerptToNote && (
                <button
                  type="button"
                  onClick={() => {
                    onSendExcerptToNote(
                      recentHighlightBanner.text,
                      recentHighlightBanner.page,
                      linkedCitation?.citeKey
                    );
                    setRecentHighlightBanner(null);
                  }}
                  className="px-2.5 py-1 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-1 whitespace-nowrap"
                >
                  <span>Quote → Note</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const r = recentHighlightBanner.rect;
                  setRecentHighlightBanner(null);
                  openAiForRect(r);
                }}
                className="px-2.5 py-1 rounded-full bg-violet-600 hover:bg-violet-500 text-white font-semibold flex items-center gap-1 whitespace-nowrap"
              >
                <Sparkles className="w-3 h-3" />
                <span>Ask AI</span>
              </button>
              <button
                type="button"
                onClick={() => deleteAnnotation(recentHighlightBanner.id)}
                className="text-slate-400 hover:text-rose-400 px-1"
                title="Undo Highlight"
              >
                Undo
              </button>
              <button
                type="button"
                onClick={() => setRecentHighlightBanner(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Right Context-Aware AI Research Tutor Panel */}
      {aiRegion && (
        <aside className="fixed inset-y-0 right-0 z-40 w-full sm:w-[390px] lg:static lg:w-[380px] shrink-0 border-l border-[#E2E6EC] dark:border-[#242B38] bg-white dark:bg-[#11161F] flex flex-col shadow-2xl lg:shadow-none">
          <div className="px-4 py-3 border-b border-[#E2E6EC] dark:border-[#242B38] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
                <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                  Context-Aware AI Tutor · p. {aiRegion.page}
                </h3>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                <BookOpenCheck className="w-3 h-3 text-emerald-500 shrink-0" />
                <span className="truncate">
                  {isIndexingDoc
                    ? `Indexing whole PDF (${indexedPagesCount}/${totalPages} pages)…`
                    : `Whole-PDF Context Active (${totalPages} pages)`}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setIsAiKeyModalOpen(true)}
                title="Configure AI Provider & Models"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <KeyRound className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setAiRegion(null)}
                title="Close AI Tutor"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#161C28] p-2 space-y-1.5">
              <div className="flex items-center justify-between text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                <span>Selected PDF Region (Page {aiRegion.page})</span>
                <button
                  type="button"
                  onClick={() => setTool("ask-ai")}
                  className="text-violet-600 dark:text-violet-400 hover:underline"
                >
                  Drag another area
                </button>
              </div>
              {aiRegion.croppedDataUrl && (
                <div className="rounded-lg overflow-hidden border border-slate-200/80 dark:border-slate-700 bg-white max-h-40 flex items-center justify-center">
                  <img
                    src={aiRegion.croppedDataUrl}
                    alt="Selected PDF area"
                    className="max-h-40 w-auto object-contain"
                  />
                </div>
              )}
              {aiRegion.selectedText && (
                <p className="text-[11px] text-slate-600 dark:text-slate-300 line-clamp-2 italic">
                  &ldquo;{aiRegion.selectedText}&rdquo;
                </p>
              )}
            </div>

            {!aiKeyReady && (
              <div className="rounded-xl border border-amber-300/80 dark:border-amber-800/80 bg-amber-50/80 dark:bg-amber-950/30 p-3 space-y-2">
                <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                  Add your <strong>Gemini, OpenAI, Claude, or OpenRouter</strong> API key to ask
                  questions directly from your iPad with full-PDF context.
                </p>
                <button
                  type="button"
                  onClick={() => setIsAiKeyModalOpen(true)}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Add AI Provider Key</span>
                </button>
              </div>
            )}

            <div className="space-y-1.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                Quick Research Questions
              </span>
              <div className="flex flex-wrap gap-1.5">
                {AI_QUICK_PROMPTS.map((qp) => (
                  <button
                    key={qp.label}
                    type="button"
                    disabled={isAiAsking}
                    onClick={() => void runAskAiQuestion(qp.prompt)}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border border-violet-200/80 dark:border-violet-800/70 hover:bg-violet-100 dark:hover:bg-violet-900/50 disabled:opacity-45 transition-colors"
                  >
                    {qp.label}
                  </button>
                ))}
              </div>
            </div>

            {aiMessages.length > 0 && (
              <div className="space-y-3 pt-1">
                {aiMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-xl p-3 ${
                      m.role === "user"
                        ? "bg-violet-600 text-white ml-5 text-xs"
                        : "bg-[#F6F7F9] dark:bg-[#161C27] border border-slate-200/80 dark:border-slate-800"
                    }`}
                  >
                    {m.role === "user" ? (
                      <p className="leading-relaxed">{m.content}</p>
                    ) : (
                      <div className="space-y-2.5">
                        <AiResponseMarkdown content={m.content} />
                        {(onAppendMarkdownToNote || onSendExcerptToNote) && (
                          <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 flex justify-end">
                            <button
                              type="button"
                              onClick={() => saveAiAnswerToBearNote(m)}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-[#1F2737] border border-slate-200 dark:border-slate-700 text-[#254EDB] dark:text-[#60A5FA] hover:border-[#254EDB] flex items-center gap-1"
                            >
                              {savedMsgIds.has(m.id) ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-500" />
                                  <span>Saved to Bear Note</span>
                                </>
                              ) : (
                                <>
                                  <span>Save Explanation → Note</span>
                                  <ArrowUpRight className="w-3 h-3" />
                                </>
                              )}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {isAiAsking && (
              <div className="flex items-center gap-2 text-xs text-violet-600 dark:text-violet-400 px-2 py-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Reading selected region &amp; whole document…</span>
              </div>
            )}

            {aiError && (
              <div className="rounded-xl border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 p-2.5 text-xs text-rose-700 dark:text-rose-300 space-y-1.5">
                <p>{aiError}</p>
                <button
                  type="button"
                  onClick={() => setIsAiKeyModalOpen(true)}
                  className="underline font-semibold"
                >
                  Check AI Provider &amp; Model Settings
                </button>
              </div>
            )}

            <div ref={aiChatEndRef} />
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAskAiQuestion(aiQuestionInput);
            }}
            className="p-3 border-t border-[#E2E6EC] dark:border-[#242B38] bg-white dark:bg-[#11161F] flex items-center gap-2"
          >
            <input
              type="text"
              value={aiQuestionInput}
              onChange={(e) => setAiQuestionInput(e.target.value)}
              placeholder="Ask anything about this selection…"
              className="flex-1 h-9 px-3 rounded-xl text-xs bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none focus:border-violet-500"
            />
            <button
              type="submit"
              disabled={isAiAsking || !aiQuestionInput.trim()}
              className="h-9 px-3 rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1 shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Ask</span>
            </button>
          </form>
        </aside>
      )}

      {/* Right Annotations Sidebar (Region-by-Region Summary!) */}
      {(!aiRegion || showAnnotationsDrawer) && (
        <aside
          className={`${
            showAnnotationsDrawer
              ? "fixed inset-y-0 right-0 z-40 w-80 shadow-2xl block"
              : compact || aiRegion || isFullScreen
              ? "hidden"
              : "hidden xl:block xl:w-72"
          } shrink-0 border-l border-[#E2E6EC] dark:border-[#242B38] bg-white dark:bg-[#11161F] p-4 overflow-y-auto`}
        >
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Annotation Regions · p. {pageNum}
            </h3>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                {pageAnnotations.length}
              </span>
              {showAnnotationsDrawer && (
                <button
                  type="button"
                  onClick={() => setShowAnnotationsDrawer(false)}
                  className="p-1 rounded-md text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {pageAnnotations.length === 0 ? (
            <p className="text-xs text-slate-400 leading-relaxed">
              Write or highlight freely with Apple Pencil — nearby strokes are automatically grouped{" "}
              <strong>region by region</strong> rather than word by word.
            </p>
          ) : (
            <div className="space-y-2.5">
              {pageAnnotations.map((ann) => {
                const strokes = getAnnotationStrokes(ann);
                const isFluorescentInk =
                  ann.kind === "ink" && strokes[0]?.tool === "highlighter";
                const aspect = pageSizeCss.h / Math.max(1, pageSizeCss.w);
                const regionRect =
                  ann.rect ??
                  (strokes.length > 0
                    ? computeNormalizedRectFromStrokes(strokes, aspect)
                    : undefined);

                return (
                  <div
                    key={ann.id}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full inline-block border border-black/10 shrink-0"
                          style={{ backgroundColor: ann.color }}
                        />
                        <span>
                          {isFluorescentInk
                            ? "Fluorescent Region"
                            : ann.kind === "ink"
                            ? "Handwritten Region"
                            : ann.kind === "highlight"
                            ? "Highlight Box"
                            : "Pinned Note"}
                        </span>
                        {strokes.length > 1 && (
                          <span className="text-[10px] font-mono text-slate-400">
                            ({strokes.length} strokes)
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {regionRect && (
                          <button
                            type="button"
                            onClick={() => openAiForRect(regionRect)}
                            className="text-violet-600 dark:text-violet-400 hover:underline font-medium"
                            title="Ask AI about this annotated PDF region"
                          >
                            Ask AI
                          </button>
                        )}
                        {ann.text && onSendExcerptToNote && (
                          <button
                            type="button"
                            onClick={() =>
                              onSendExcerptToNote(ann.text!, ann.page, linkedCitation?.citeKey)
                            }
                            className="text-[#254EDB] dark:text-[#60A5FA] hover:underline font-medium flex items-center gap-0.5"
                            title="Insert region quote & page citation into active Bear note"
                          >
                            <span>→ Note</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => deleteAnnotation(ann.id)}
                          className="text-slate-400 hover:text-rose-600"
                          title="Remove Annotation Region"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed line-clamp-3">
                      {ann.text ||
                        (isFluorescentInk
                          ? "Fluorescent Apple Pencil region"
                          : "Handwritten Apple Pencil margin note region")}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </aside>
      )}

      {/* Multi-Provider AI API Key & Model Customizer Modal */}
      <AiProviderModal
        isOpen={isAiKeyModalOpen}
        onClose={() => setIsAiKeyModalOpen(false)}
        onSaved={() => refreshAiStatus()}
      />
    </div>
  );
};
