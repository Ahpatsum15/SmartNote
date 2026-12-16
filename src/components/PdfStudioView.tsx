import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  ArrowUpRight,
  BookOpenCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Eraser,
  FilePlus2,
  FolderOpen,
  Highlighter,
  KeyRound,
  List,
  Loader2,
  MessageSquarePlus,
  MousePointer,
  PenTool,
  ScanSearch,
  Send,
  Sparkles,
  SquareDashedMousePointer,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  CitationEntry,
  InkStroke,
  PdfAnnotationItem,
  PdfDocumentRecord,
} from "../types/vault";
import { drawInkStroke, drawInkStrokes, strokeHitTest } from "../lib/ink";
import {
  AI_PROVIDER_META,
  askPdfAreaWithDocumentContext,
  hasConfiguredAiKey,
  loadAiConfig,
} from "../lib/aiClient";
import { AiProviderModal } from "./AiProviderModal";
import { LatexMath } from "./LatexMath";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type PdfTool = "select" | "marker" | "highlight" | "ask-ai" | "note" | "ink" | "eraser";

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
  rect: { x: number; y: number; w: number; h: number };
  croppedDataUrl: string;
  selectedText: string;
  pageText: string;
}

export interface PdfStudioViewProps {
  pdfs: PdfDocumentRecord[];
  activePdfId: string;
  citations?: CitationEntry[];
  compact?: boolean;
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

  // Check if entire PDF fits comfortably inside budget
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

  // Large PDF (e.g. thesis / book): prioritize Pages 1..4 (Abstract, Intro, Global Notation),
  // local neighborhood around currentPage, then fill remaining budget across all other pages.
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

export const PdfStudioView: React.FC<PdfStudioViewProps> = ({
  pdfs,
  activePdfId,
  citations = [],
  compact = false,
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
  const [scale, setScale] = useState(compact ? 0.95 : 1.25);
  const [docReadyVersion, setDocReadyVersion] = useState(0);
  const [pageSizeCss, setPageSizeCss] = useState<{ w: number; h: number }>({
    w: 612,
    h: 792,
  });

  // Default to fluorescent marker for natural iPad PDF highlighting!
  const [tool, setTool] = useState<PdfTool>("marker");
  const [fluorescentColor, setFluorescentColor] = useState<string>("#FFEA00");
  const [markerWidth, setMarkerWidth] = useState<number>(22);
  const [penColor, setPenColor] = useState<string>("#254EDB");

  const [showLibraryDrawer, setShowLibraryDrawer] = useState(false);
  const [showAnnotationsDrawer, setShowAnnotationsDrawer] = useState(false);
  const [isAiKeyModalOpen, setIsAiKeyModalOpen] = useState(false);
  const [aiKeyReady, setAiKeyReady] = useState<boolean>(() => hasConfiguredAiKey());
  const [activeProviderLabel, setActiveProviderLabel] = useState<string>(
    () => AI_PROVIDER_META[loadAiConfig().provider].label
  );

  const [draftRect, setDraftRect] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);
  const [pendingNoteCoord, setPendingNoteCoord] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [noteInput, setNoteInput] = useState("");
  const [recentHighlightBanner, setRecentHighlightBanner] = useState<{
    id: string;
    text: string;
    page: number;
    rect: { x: number; y: number; w: number; h: number };
  } | null>(null);

  // Whole-document context indexing & AI Area Tutor state
  const [indexedPagesCount, setIndexedPagesCount] = useState<number>(0);
  const [isIndexingDoc, setIsIndexingDoc] = useState<boolean>(false);
  const [aiRegion, setAiRegion] = useState<SelectedAiRegion | null>(null);
  const [aiMessages, setAiMessages] = useState<AiChatMessage[]>([]);
  const [aiQuestionInput, setAiQuestionInput] = useState<string>("");
  const [isAiAsking, setIsAiAsking] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [savedMsgIds, setSavedMsgIds] = useState<Set<string>>(new Set());

  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const markerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const inkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const aiChatEndRef = useRef<HTMLDivElement | null>(null);

  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const fullDocPagesRef = useRef<Map<number, string>>(new Map());
  const textBoxesRef = useRef<ExtractedTextBox[]>([]);
  const currentPageTextRef = useRef<string>("");

  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const activeInkRef = useRef<InkStroke | null>(null);
  const markerHoldTimerRef = useRef<number | null>(null);
  const erasedAnnIdsRef = useRef<Set<string>>(new Set());

  const refreshAiStatus = useCallback(() => {
    const cfg = loadAiConfig();
    setAiKeyReady(hasConfiguredAiKey(cfg));
    setActiveProviderLabel(AI_PROVIDER_META[cfg.provider].label);
  }, []);

  useEffect(() => {
    refreshAiStatus();
  }, [refreshAiStatus]);

  useEffect(() => {
    setPageNum(1);
    setPendingNoteCoord(null);
    setRecentHighlightBanner(null);
    setAiRegion(null);
    setAiMessages([]);
    setAiError(null);
  }, [activePdf?.id]);

  // 1. Load PDFDocumentProxy ONCE per activePdf.id + index ALL pages in background for Whole-Document AI Context!
  useEffect(() => {
    if (!activePdf) return;
    let cancelled = false;
    fullDocPagesRef.current = new Map();
    setIndexedPagesCount(0);
    setIsIndexingDoc(true);

    const copy = activePdf.data.slice(0);
    const loadingTask = pdfjsLib.getDocument({ data: copy });

    loadingTask.promise
      .then(async (doc) => {
        if (cancelled) {
          void doc.cleanup();
          return;
        }
        pdfDocRef.current = doc;
        setTotalPages(doc.numPages);
        setDocReadyVersion((v) => v + 1);

        // Asynchronously extract text across every page of the PDF so AI understands global symbols & sections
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
            setIndexedPagesCount(p);
          } catch {
            // Skip unreadable page without failing index
          }
        }
        if (!cancelled) {
          setIsIndexingDoc(false);
        }
      })
      .catch((err) => {
        console.error("Failed to open PDF document:", err);
        if (!cancelled) setIsIndexingDoc(false);
      });

    return () => {
      cancelled = true;
      const prev = pdfDocRef.current;
      pdfDocRef.current = null;
      if (prev) void prev.cleanup();
      void loadingTask.destroy();
    };
  }, [activePdf?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 2. Render current page & cache normalized text boxes for automatic quote & area extraction!
  useEffect(() => {
    const doc = pdfDocRef.current;
    if (!doc || !activePdf) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    const renderCurrentPage = async () => {
      try {
        const safePage = Math.max(1, Math.min(pageNum, doc.numPages));
        const page = await doc.getPage(safePage);
        if (cancelled) return;

        const viewport = page.getViewport({ scale });
        const canvas = pdfCanvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        setPageSizeCss({ w: viewport.width, h: viewport.height });

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderTask = page.render({ canvasContext: ctx, viewport, canvas });
        await renderTask.promise;
        if (cancelled) return;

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
      } catch (err) {
        if ((err as { name?: string })?.name !== "RenderingCancelledException") {
          console.error("Failed to render PDF page:", err);
        }
      }
    };

    void renderCurrentPage();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [activePdf, pageNum, scale, docReadyVersion]);

  const pageAnnotations = useMemo(
    () => (activePdf?.annotations ?? []).filter((a) => a.page === pageNum),
    [activePdf?.annotations, pageNum]
  );

  // 3. Dual Overlay Canvases:
  //    - markerCanvasRef uses CSS `mix-blend-mode: multiply` so fluorescent marker strokes glow
  //      underneath black PDF text without washing out a single letter!
  //    - inkCanvasRef renders crisp opaque margin pen notes above everything.
  const paintInkAndMarkerOverlays = useCallback(() => {
    const markerCanvas = markerCanvasRef.current;
    const inkCanvas = inkCanvasRef.current;
    if (!markerCanvas || !inkCanvas) return;

    const markerCtx = markerCanvas.getContext("2d");
    const inkCtx = inkCanvas.getContext("2d");
    if (!markerCtx || !inkCtx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const targetW = Math.max(1, Math.round(pageSizeCss.w * dpr));
    const targetH = Math.max(1, Math.round(pageSizeCss.h * dpr));

    for (const c of [markerCanvas, inkCanvas]) {
      if (c.width !== targetW || c.height !== targetH) {
        c.width = targetW;
        c.height = targetH;
      }
    }

    const factor = (pageSizeCss.w / PDF_VIRTUAL_W) * dpr;
    const aspect = pageSizeCss.h / Math.max(1, pageSizeCss.w);

    const toVirtualStroke = (stroke: InkStroke, idOverride?: string): InkStroke => ({
      ...stroke,
      id: idOverride ?? stroke.id,
      points: stroke.points.map((pt) => ({
        x: pt.x * PDF_VIRTUAL_W,
        y: pt.y * PDF_VIRTUAL_W * aspect,
        p: pt.p,
      })),
    });

    const markerStrokes: InkStroke[] = [];
    const penStrokes: InkStroke[] = [];

    for (const ann of pageAnnotations) {
      if (ann.kind !== "ink" || !ann.stroke || erasedAnnIdsRef.current.has(ann.id)) continue;
      const vs = toVirtualStroke(ann.stroke, ann.id);
      if (ann.stroke.tool === "highlighter") {
        markerStrokes.push(vs);
      } else {
        penStrokes.push(vs);
      }
    }

    // Paint Fluorescent Marker Layer (blended with PDF via CSS mix-blend-mode: multiply)
    markerCtx.save();
    markerCtx.setTransform(1, 0, 0, 1, 0, 0);
    markerCtx.clearRect(0, 0, markerCanvas.width, markerCanvas.height);
    markerCtx.setTransform(factor, 0, 0, factor, 0, 0);
    for (const ms of markerStrokes) {
      drawInkStroke(markerCtx, ms, false, false);
    }
    if (activeInkRef.current && activeInkRef.current.tool === "highlighter") {
      drawInkStroke(markerCtx, toVirtualStroke(activeInkRef.current), false, true);
    }
    markerCtx.restore();

    // Paint Crisp Margin Pen Layer
    inkCtx.save();
    inkCtx.setTransform(1, 0, 0, 1, 0, 0);
    inkCtx.clearRect(0, 0, inkCanvas.width, inkCanvas.height);
    inkCtx.setTransform(factor, 0, 0, factor, 0, 0);
    drawInkStrokes(inkCtx, penStrokes, false);
    if (activeInkRef.current && activeInkRef.current.tool !== "highlighter") {
      drawInkStroke(inkCtx, toVirtualStroke(activeInkRef.current), false, true);
    }
    inkCtx.restore();
  }, [pageAnnotations, pageSizeCss]);

  useEffect(() => {
    paintInkAndMarkerOverlays();
  }, [paintInkAndMarkerOverlays]);

  const extractTextInRect = useCallback(
    (r: { x: number; y: number; w: number; h: number }): string => {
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
    },
    []
  );

  const cropPdfRectToPng = useCallback(
    (r: { x: number; y: number; w: number; h: number }): string => {
      const srcCanvas = pdfCanvasRef.current;
      if (!srcCanvas) return "";
      const padNorm = 0.008;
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
      return out.toDataURL("image/png");
    },
    []
  );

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
    (rect: { x: number; y: number; w: number; h: number }) => {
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
  /* Pointer Interaction (Fluorescent Marker, Area Highlight, Ask AI, Ink)    */
  /* ------------------------------------------------------------------------ */

  const getNormalizedCoord = (clientX: number, clientY: number, rect: DOMRect) => ({
    x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
  });

  const cachedRectRef = useRef<DOMRect | null>(null);

  const clearMarkerHoldTimer = () => {
    if (markerHoldTimerRef.current !== null) {
      window.clearTimeout(markerHoldTimerRef.current);
      markerHoldTimerRef.current = null;
    }
  };

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activePdf || tool === "select") return;
    if (e.button !== 0 && e.pointerType === "mouse") return;

    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }

    const rect = overlayRef.current!.getBoundingClientRect();
    cachedRectRef.current = rect;
    const pt = getNormalizedCoord(e.clientX, e.clientY, rect);

    if (tool === "note") {
      setPendingNoteCoord(pt);
      setNoteInput("");
      return;
    }

    if (tool === "highlight" || tool === "ask-ai") {
      dragStartRef.current = pt;
      setDraftRect({ x: pt.x, y: pt.y, w: 0, h: 0 });
      return;
    }

    if (tool === "eraser") {
      erasedAnnIdsRef.current = new Set();
      const aspect = pageSizeCss.h / Math.max(1, pageSizeCss.w);
      const vx = pt.x * PDF_VIRTUAL_W;
      const vy = pt.y * PDF_VIRTUAL_W * aspect;
      for (const ann of pageAnnotations) {
        if (ann.kind === "highlight" && ann.rect) {
          if (
            pt.x >= ann.rect.x &&
            pt.x <= ann.rect.x + ann.rect.w &&
            pt.y >= ann.rect.y &&
            pt.y <= ann.rect.y + ann.rect.h
          ) {
            erasedAnnIdsRef.current.add(ann.id);
          }
          continue;
        }
        if (ann.kind !== "ink" || !ann.stroke) continue;
        const vs: InkStroke = {
          ...ann.stroke,
          points: ann.stroke.points.map((p) => ({
            x: p.x * PDF_VIRTUAL_W,
            y: p.y * PDF_VIRTUAL_W * aspect,
            p: p.p,
          })),
        };
        if (strokeHitTest(vs, vx, vy, 20)) {
          erasedAnnIdsRef.current.add(ann.id);
        }
      }
      paintInkAndMarkerOverlays();
      return;
    }

    if (tool === "marker") {
      clearMarkerHoldTimer();
      activeInkRef.current = {
        id: `pdf-hlk-${Date.now()}`,
        tool: "highlighter",
        color: fluorescentColor,
        width: markerWidth,
        opacity: 0.46,
        points: [{ x: pt.x, y: pt.y, p: 0.5 }],
        simulatePressure: false,
      };
      paintInkAndMarkerOverlays();
      return;
    }

    if (tool === "ink") {
      activeInkRef.current = {
        id: `pdf-ink-${Date.now()}`,
        tool: "pen",
        color: penColor,
        width: 2.6,
        opacity: 1,
        points: [{ x: pt.x, y: pt.y, p: e.pressure > 0 ? e.pressure : 0.5 }],
        simulatePressure: e.pointerType !== "pen",
      };
      paintInkAndMarkerOverlays();
    }
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = cachedRectRef.current ?? overlayRef.current?.getBoundingClientRect();
    if (!rect) return;
    const pt = getNormalizedCoord(e.clientX, e.clientY, rect);

    if ((tool === "highlight" || tool === "ask-ai") && dragStartRef.current) {
      const start = dragStartRef.current;
      setDraftRect({
        x: Math.min(start.x, pt.x),
        y: Math.min(start.y, pt.y),
        w: Math.abs(pt.x - start.x),
        h: Math.abs(pt.y - start.y),
      });
      return;
    }

    if (tool === "eraser" && e.buttons > 0) {
      const aspect = pageSizeCss.h / Math.max(1, pageSizeCss.w);
      const vx = pt.x * PDF_VIRTUAL_W;
      const vy = pt.y * PDF_VIRTUAL_W * aspect;
      let changed = false;
      for (const ann of pageAnnotations) {
        if (erasedAnnIdsRef.current.has(ann.id)) continue;
        if (ann.kind === "highlight" && ann.rect) {
          if (
            pt.x >= ann.rect.x &&
            pt.x <= ann.rect.x + ann.rect.w &&
            pt.y >= ann.rect.y &&
            pt.y <= ann.rect.y + ann.rect.h
          ) {
            erasedAnnIdsRef.current.add(ann.id);
            changed = true;
          }
          continue;
        }
        if (ann.kind !== "ink" || !ann.stroke) continue;
        const vs: InkStroke = {
          ...ann.stroke,
          points: ann.stroke.points.map((p) => ({
            x: p.x * PDF_VIRTUAL_W,
            y: p.y * PDF_VIRTUAL_W * aspect,
            p: p.p,
          })),
        };
        if (strokeHitTest(vs, vx, vy, 20)) {
          erasedAnnIdsRef.current.add(ann.id);
          changed = true;
        }
      }
      if (changed) paintInkAndMarkerOverlays();
      return;
    }

    if ((tool === "marker" || tool === "ink") && activeInkRef.current) {
      const nativeEv = e.nativeEvent;
      const coalesced =
        typeof nativeEv.getCoalescedEvents === "function" &&
        nativeEv.getCoalescedEvents().length > 0
          ? nativeEv.getCoalescedEvents()
          : [nativeEv];

      for (const ev of coalesced) {
        const cpt = getNormalizedCoord(ev.clientX, ev.clientY, rect);
        const pts = activeInkRef.current.points;
        const last = pts[pts.length - 1];
        if (last && Math.hypot(cpt.x - last.x, cpt.y - last.y) < 0.0012) continue;
        pts.push({
          x: cpt.x,
          y: cpt.y,
          p: tool === "marker" ? 0.5 : ev.pressure > 0 ? ev.pressure : 0.5,
        });
      }

      // Draw-and-hold straight fluorescent line snapping for neat PDF text highlighting!
      if (tool === "marker") {
        clearMarkerHoldTimer();
        markerHoldTimerRef.current = window.setTimeout(() => {
          const cur = activeInkRef.current;
          if (!cur || cur.points.length < 4) return;
          const first = cur.points[0];
          const last = cur.points[cur.points.length - 1];
          const dy = Math.abs(last.y - first.y);
          const dx = Math.abs(last.x - first.x);
          const endY = dx > dy * 4 ? first.y : last.y;
          cur.points = [
            { x: first.x, y: first.y, p: 0.5 },
            { x: last.x, y: endY, p: 0.5 },
          ];
          paintInkAndMarkerOverlays();
        }, 380);
      }

      paintInkAndMarkerOverlays();
    }
  };

  const handleOverlayPointerUp = () => {
    clearMarkerHoldTimer();
    if (!activePdf) return;

    if (tool === "ask-ai" && draftRect) {
      const selectedRect = draftRect;
      dragStartRef.current = null;
      setDraftRect(null);
      if (selectedRect.w > 0.012 && selectedRect.h > 0.008) {
        openAiForRect(selectedRect);
      }
      return;
    }

    if (tool === "highlight" && draftRect) {
      const selectedRect = draftRect;
      dragStartRef.current = null;
      setDraftRect(null);
      if (selectedRect.w > 0.012 && selectedRect.h > 0.006) {
        const autoExtracted =
          extractTextInRect(selectedRect) || `Fluorescent highlight (p. ${pageNum})`;
        const annId = `hl-${Date.now()}`;
        const ann: PdfAnnotationItem = {
          id: annId,
          page: pageNum,
          kind: "highlight",
          color: fluorescentColor,
          rect: selectedRect,
          text: autoExtracted,
          createdAt: Date.now(),
        };
        onUpdatePdfAnnotations(activePdf.id, [...activePdf.annotations, ann]);
        setRecentHighlightBanner({
          id: annId,
          text: autoExtracted,
          page: pageNum,
          rect: selectedRect,
        });
      }
      return;
    }

    if (tool === "eraser") {
      if (erasedAnnIdsRef.current.size > 0) {
        const toDrop = erasedAnnIdsRef.current;
        erasedAnnIdsRef.current = new Set();
        onUpdatePdfAnnotations(
          activePdf.id,
          activePdf.annotations.filter((a) => !toDrop.has(a.id))
        );
      }
      return;
    }

    if ((tool === "marker" || tool === "ink") && activeInkRef.current) {
      const completed = activeInkRef.current;
      activeInkRef.current = null;
      if (completed.points.length > 1) {
        // Auto-extract underlying text along a fluorescent marker stroke so it's searchable & quotable!
        let extractedUnderMarker: string | undefined;
        if (completed.tool === "highlighter") {
          let minX = 1,
            minY = 1,
            maxX = 0,
            maxY = 0;
          for (const p of completed.points) {
            minX = Math.min(minX, p.x);
            minY = Math.min(minY, p.y);
            maxX = Math.max(maxX, p.x);
            maxY = Math.max(maxY, p.y);
          }
          const padY = (completed.width / PDF_VIRTUAL_W) * 0.55;
          const found = extractTextInRect({
            x: minX,
            y: Math.max(0, minY - padY),
            w: Math.max(0.01, maxX - minX),
            h: Math.min(1, maxY - minY + padY * 2),
          });
          if (found) extractedUnderMarker = found;
        }

        const nextAnn: PdfAnnotationItem = {
          id: completed.id,
          page: pageNum,
          kind: "ink",
          color: completed.color,
          text: extractedUnderMarker,
          stroke: completed,
          createdAt: Date.now(),
        };
        onUpdatePdfAnnotations(activePdf.id, [...activePdf.annotations, nextAnn]);
      } else {
        paintInkAndMarkerOverlays();
      }
    }
  };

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
    onUpdatePdfAnnotations(activePdf.id, [...activePdf.annotations, ann]);
    setPendingNoteCoord(null);
    setNoteInput("");
  };

  const deleteAnnotation = (annId: string) => {
    if (!activePdf) return;
    onUpdatePdfAnnotations(
      activePdf.id,
      activePdf.annotations.filter((a) => a.id !== annId)
    );
    if (recentHighlightBanner?.id === annId) {
      setRecentHighlightBanner(null);
    }
  };

  const isFluorescentTool = tool === "marker" || tool === "highlight";

  return (
    <div className="relative flex flex-1 h-full overflow-hidden bg-[#F6F7F9] dark:bg-[#0E1117]">
      {showLibraryDrawer && (
        <div
          onClick={() => setShowLibraryDrawer(false)}
          className="fixed inset-0 z-30 bg-slate-950/40"
        />
      )}
      {showAnnotationsDrawer && (
        <div
          onClick={() => setShowAnnotationsDrawer(false)}
          className="fixed inset-0 z-30 bg-slate-950/40 xl:hidden"
        />
      )}

      {/* Left PDF Library Column */}
      <aside
        className={`${
          showLibraryDrawer
            ? "fixed inset-y-0 left-0 z-40 w-72 shadow-2xl flex flex-col"
            : compact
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
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[34px] px-2.5 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload</span>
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
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void onUploadPdf(f);
              e.target.value = "";
            }}
          />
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
                {pdf.pageCount} pages · {pdf.annotations.length} annotations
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
        {/* PDF Annotation & AI Research Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 px-3 py-1.5 bg-white dark:bg-[#11161F] border-b border-[#E2E6EC] dark:border-[#242B38]">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setShowLibraryDrawer(true)}
              className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 ${
                compact ? "" : "md:hidden"
              }`}
              title="Choose or Upload PDF"
            >
              <FolderOpen className="w-4 h-4" />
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
              title="Fluorescent Marker (Apple Pencil freehand highlight — pause at end to snap straight!)"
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
              title="Margin Pen Ink"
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
              title="Erase Fluorescent Highlights or Margin Ink"
              className={`min-h-[36px] min-w-[34px] px-2 rounded-lg text-xs font-medium flex items-center justify-center ${
                tool === "eraser"
                  ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <Eraser className="w-3.5 h-3.5" />
            </button>

            {/* Fluorescent Neon Swatches (or Pen Ink Swatches when Pen is selected) */}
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

          <div className="flex items-center gap-1.5">
            {/* 1-Tap AI Provider Key Setup Button */}
            <button
              type="button"
              onClick={() => setIsAiKeyModalOpen(true)}
              title={
                aiKeyReady
                  ? `AI Key Active (${activeProviderLabel}) — Click to switch provider or key`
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
                className="min-h-[36px] min-w-[32px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono px-1.5 tabular-nums text-slate-600 dark:text-slate-300">
                {pageNum}/{totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPageNum((p) => Math.min(totalPages, p + 1))}
                disabled={pageNum >= totalPages}
                className="min-h-[36px] min-w-[32px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setScale((s) => Math.max(0.6, Number((s - 0.15).toFixed(2))))}
              className="min-h-[36px] min-w-[32px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setScale((s) => Math.min(2.4, Number((s + 0.15).toFixed(2))))}
              className="min-h-[36px] min-w-[32px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>

            {activePdf && !compact && (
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
                compact || aiRegion ? "" : "xl:hidden"
              }`}
              title="Page Annotations"
            >
              <List className="w-4 h-4" />
            </button>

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

        {/* Rendered PDF Page + Multiply Fluorescent Layers + Margin Ink Canvas */}
        <div className="relative flex-1 overflow-auto p-3 sm:p-5 flex justify-center items-start">
          {activePdf ? (
            <div className="relative inline-block shadow-md border border-slate-300 dark:border-slate-700 bg-white select-none">
              <canvas ref={pdfCanvasRef} className="block" />

              {/* Layer 1: Fluorescent Area Highlights SVG (True Multiply Blend so PDF text stays 100% black!) */}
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
                    !erasedAnnIdsRef.current.has(ann.id)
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

              {/* Layer 2: Freehand Fluorescent Marker Canvas (True Multiply Blend!) */}
              <canvas
                ref={markerCanvasRef}
                style={{ mixBlendMode: "multiply" }}
                className="absolute inset-0 w-full h-full pointer-events-none block"
              />

              {/* Layer 3: Ask AI Selection Marquee Overlay */}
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

              {/* Layer 4: Crisp Opaque Margin Pen Ink Canvas */}
              <canvas
                ref={inkCanvasRef}
                className="absolute inset-0 w-full h-full pointer-events-none block"
              />

              {/* Interactive Pointer Surface */}
              <div
                ref={overlayRef}
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={handleOverlayPointerDown}
                onPointerMove={handleOverlayPointerMove}
                onPointerUp={handleOverlayPointerUp}
                onPointerCancel={handleOverlayPointerUp}
                className={`absolute inset-0 ${
                  tool === "select" ? "pointer-events-none" : "cursor-crosshair ink-surface"
                }`}
              >
                {/* Pin Markers for Margin Notes */}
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
            <div className="text-sm text-slate-400 mt-12">
              Upload a PDF paper to begin fluorescent highlighting &amp; AI reading.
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

      {/* Right Context-Aware AI Research Tutor Panel (opens whenever an area is selected with Ask AI) */}
      {aiRegion && (
        <aside className="fixed inset-y-0 right-0 z-40 w-full sm:w-[390px] lg:static lg:w-[380px] shrink-0 border-l border-[#E2E6EC] dark:border-[#242B38] bg-white dark:bg-[#11161F] flex flex-col shadow-2xl lg:shadow-none">
          {/* Header */}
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
                title="Configure AI Provider & API Key"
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

          {/* Scrollable Selected Region Crop + Conversation */}
          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            {/* Cropped PDF Area Snapshot */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-[#F8FAFC] dark:bg-[#161C28] p-2 space-y-1.5">
              <div className="flex items-center justify-between text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                <span>Selected PDF Region (Page {aiRegion.page})</span>
                <button
                  type="button"
                  onClick={() => {
                    setTool("ask-ai");
                  }}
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

            {/* Prompt to add AI key if none configured */}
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

            {/* Quick 1-Tap Research Prompts */}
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

            {/* Conversation Messages */}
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
                  Check AI Provider API Key
                </button>
              </div>
            )}

            <div ref={aiChatEndRef} />
          </div>

          {/* Ask Custom Question / Follow-Up Footer */}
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

      {/* Right Annotations Drawer (shown on XL when AI drawer is closed, or when toggled) */}
      {(!aiRegion || showAnnotationsDrawer) && (
        <aside
          className={`${
            showAnnotationsDrawer
              ? "fixed inset-y-0 right-0 z-40 w-80 shadow-2xl block"
              : compact || aiRegion
              ? "hidden"
              : "hidden xl:block xl:w-72"
          } shrink-0 border-l border-[#E2E6EC] dark:border-[#242B38] bg-white dark:bg-[#11161F] p-4 overflow-y-auto`}
        >
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Annotations on Page {pageNum}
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
              Highlight directly with <strong>Fluorescent</strong> (pause at the end of a line to
              snap straight!), drag <strong>Area Box</strong> over paragraphs, or select any
              confusing region with <strong>Ask AI</strong>.
            </p>
          ) : (
            <div className="space-y-2.5">
              {pageAnnotations.map((ann) => {
                const isFluorescentInk =
                  ann.kind === "ink" && ann.stroke?.tool === "highlighter";
                return (
                  <div
                    key={ann.id}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium capitalize text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full inline-block border border-black/10"
                          style={{ backgroundColor: ann.color }}
                        />
                        <span>
                          {isFluorescentInk ? "Fluorescent" : ann.kind} · p. {ann.page}
                        </span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        {ann.rect && ann.kind === "highlight" && (
                          <button
                            type="button"
                            onClick={() => openAiForRect(ann.rect!)}
                            className="text-violet-600 dark:text-violet-400 hover:underline font-medium"
                            title="Ask AI about this highlighted passage"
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
                            title="Insert quote & page citation into active Bear note"
                          >
                            <span>→ Note</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => deleteAnnotation(ann.id)}
                          className="text-slate-400 hover:text-rose-600"
                          title="Remove Annotation"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                      {ann.text ||
                        (isFluorescentInk
                          ? "Fluorescent Apple Pencil highlight"
                          : "Freehand Apple Pencil margin ink")}
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </aside>
      )}

      {/* Multi-Provider AI API Key Modal */}
      <AiProviderModal
        isOpen={isAiKeyModalOpen}
        onClose={() => setIsAiKeyModalOpen(false)}
        onSaved={() => refreshAiStatus()}
      />
    </div>
  );
};
