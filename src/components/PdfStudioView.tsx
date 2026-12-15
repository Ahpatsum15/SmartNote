import React, { useCallback, useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Eraser,
  FilePlus2,
  FolderOpen,
  Highlighter,
  List,
  MessageSquarePlus,
  MousePointer,
  PenTool,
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

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type PdfTool = "select" | "highlight" | "note" | "ink" | "eraser";

interface ExtractedTextBox {
  str: string;
  nx: number; // 0..1
  ny: number; // 0..1
  nw: number;
  nh: number;
}

interface PdfStudioViewProps {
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
  onCloseCompact?: () => void;
}

const PDF_VIRTUAL_W = 1000;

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

  const [tool, setTool] = useState<PdfTool>("highlight");
  const [highlightColor, setHighlightColor] = useState("#F59E0B");
  const [showLibraryDrawer, setShowLibraryDrawer] = useState(false);
  const [showAnnotationsDrawer, setShowAnnotationsDrawer] = useState(false);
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
  const [highlightQuoteInput, setHighlightQuoteInput] = useState("");
  const [pendingHighlightRect, setPendingHighlightRect] = useState<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);

  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const inkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const textBoxesRef = useRef<ExtractedTextBox[]>([]);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const activeInkRef = useRef<InkStroke | null>(null);
  const erasedAnnIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setPageNum(1);
    setPendingNoteCoord(null);
    setPendingHighlightRect(null);
  }, [activePdf?.id]);

  // 1. Load PDFDocumentProxy ONCE per activePdf.id (fixes memory leak & page-turn lag!)
  useEffect(() => {
    if (!activePdf) return;
    let cancelled = false;
    const copy = activePdf.data.slice(0);
    const loadingTask = pdfjsLib.getDocument({ data: copy });

    loadingTask.promise
      .then((doc) => {
        if (cancelled) {
          void doc.cleanup();
          return;
        }
        pdfDocRef.current = doc;
        setTotalPages(doc.numPages);
        setDocReadyVersion((v) => v + 1);
      })
      .catch((err) => {
        console.error("Failed to open PDF document:", err);
      });

    return () => {
      cancelled = true;
      const prev = pdfDocRef.current;
      pdfDocRef.current = null;
      if (prev) void prev.cleanup();
      void loadingTask.destroy();
    };
  }, [activePdf?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 2. Render current page & cache normalized text boxes for automatic quote extraction!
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

        // Extract normalized text positions so dragging a highlight auto-captures the quote!
        const textContent = await page.getTextContent();
        if (cancelled) return;
        const boxes: ExtractedTextBox[] = [];
        for (const item of textContent.items) {
          if (!("str" in item) || !item.str.trim()) continue;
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

  const pageAnnotations = (activePdf?.annotations ?? []).filter(
    (a) => a.page === pageNum
  );

  // 3. Zero-Lag DPR Canvas for PDF Margin Ink
  const paintInkOverlay = useCallback(() => {
    const canvas = inkCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const targetW = Math.max(1, Math.round(pageSizeCss.w * dpr));
    const targetH = Math.max(1, Math.round(pageSizeCss.h * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Map virtual ink coordinates (x: 0..1000, y: 0..1000*(h/w)) -> physical pixels
    const factor = (pageSizeCss.w / PDF_VIRTUAL_W) * dpr;
    ctx.setTransform(factor, 0, 0, factor, 0, 0);

    const aspect = pageSizeCss.h / Math.max(1, pageSizeCss.w);
    const virtualStrokes: InkStroke[] = [];
    for (const ann of pageAnnotations) {
      if (ann.kind !== "ink" || !ann.stroke || erasedAnnIdsRef.current.has(ann.id)) continue;
      // Stored stroke points are normalized 0..1 -> convert to isotropic virtual units so strokes never stretch!
      virtualStrokes.push({
        ...ann.stroke,
        id: ann.id,
        points: ann.stroke.points.map((pt) => ({
          x: pt.x * PDF_VIRTUAL_W,
          y: pt.y * PDF_VIRTUAL_W * aspect,
          p: pt.p,
        })),
      });
    }

    drawInkStrokes(ctx, virtualStrokes, false);

    if (activeInkRef.current) {
      drawInkStroke(
        ctx,
        {
          ...activeInkRef.current,
          points: activeInkRef.current.points.map((pt) => ({
            x: pt.x * PDF_VIRTUAL_W,
            y: pt.y * PDF_VIRTUAL_W * aspect,
            p: pt.p,
          })),
        },
        false,
        true
      );
    }

    ctx.restore();
  }, [pageAnnotations, pageSizeCss]);

  useEffect(() => {
    paintInkOverlay();
  }, [paintInkOverlay]);

  const extractTextInRect = (r: { x: number; y: number; w: number; h: number }): string => {
    const hits = textBoxesRef.current.filter((b) => {
      const cx = b.nx + b.nw * 0.5;
      const cy = b.ny + b.nh * 0.5;
      const overlapsX = b.nx < r.x + r.w && b.nx + b.nw > r.x;
      const overlapsY = cy >= r.y - 0.008 && cy <= r.y + r.h + 0.008;
      return overlapsX && overlapsY && cx >= r.x - 0.03;
    });
    return hits
      .map((h) => h.str)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  };

  const getNormalizedCoord = (clientX: number, clientY: number, rect: DOMRect) => ({
    x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
  });

  const cachedRectRef = useRef<DOMRect | null>(null);

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activePdf || tool === "select") return;
    // Allow 1-finger touch pan when in ink/eraser mode if user touches with finger while using Apple Pencil?
    // Keep touch working for mouse/finger unless palm rejecting, capture pointer cleanly:
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = overlayRef.current!.getBoundingClientRect();
    cachedRectRef.current = rect;
    const pt = getNormalizedCoord(e.clientX, e.clientY, rect);

    if (tool === "note") {
      setPendingNoteCoord(pt);
      setNoteInput("");
      return;
    }

    if (tool === "highlight") {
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
        if (ann.kind !== "ink" || !ann.stroke) continue;
        const vs: InkStroke = {
          ...ann.stroke,
          points: ann.stroke.points.map((p) => ({
            x: p.x * PDF_VIRTUAL_W,
            y: p.y * PDF_VIRTUAL_W * aspect,
            p: p.p,
          })),
        };
        if (strokeHitTest(vs, vx, vy, 18)) {
          erasedAnnIdsRef.current.add(ann.id);
        }
      }
      paintInkOverlay();
      return;
    }

    if (tool === "ink") {
      activeInkRef.current = {
        id: `pdf-ink-${Date.now()}`,
        tool: "pen",
        color: highlightColor,
        width: 2.8,
        opacity: 1,
        points: [{ x: pt.x, y: pt.y, p: e.pressure > 0 ? e.pressure : 0.5 }],
        simulatePressure: e.pointerType !== "pen",
      };
      paintInkOverlay();
    }
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = cachedRectRef.current ?? overlayRef.current?.getBoundingClientRect();
    if (!rect) return;
    const pt = getNormalizedCoord(e.clientX, e.clientY, rect);

    if (tool === "highlight" && dragStartRef.current) {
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
        if (ann.kind !== "ink" || !ann.stroke || erasedAnnIdsRef.current.has(ann.id)) continue;
        const vs: InkStroke = {
          ...ann.stroke,
          points: ann.stroke.points.map((p) => ({
            x: p.x * PDF_VIRTUAL_W,
            y: p.y * PDF_VIRTUAL_W * aspect,
            p: p.p,
          })),
        };
        if (strokeHitTest(vs, vx, vy, 18)) {
          erasedAnnIdsRef.current.add(ann.id);
          changed = true;
        }
      }
      if (changed) paintInkOverlay();
      return;
    }

    if (tool === "ink" && activeInkRef.current) {
      const nativeEv = e.nativeEvent;
      const coalesced =
        typeof nativeEv.getCoalescedEvents === "function" &&
        nativeEv.getCoalescedEvents().length > 0
          ? nativeEv.getCoalescedEvents()
          : [nativeEv];

      for (const ev of coalesced) {
        const cpt = getNormalizedCoord(ev.clientX, ev.clientY, rect);
        activeInkRef.current.points.push({
          x: cpt.x,
          y: cpt.y,
          p: ev.pressure > 0 ? ev.pressure : 0.5,
        });
      }
      paintInkOverlay();
    }
  };

  const handleOverlayPointerUp = () => {
    if (!activePdf) return;

    if (tool === "highlight" && draftRect) {
      dragStartRef.current = null;
      if (draftRect.w > 0.015 && draftRect.h > 0.008) {
        const autoExtracted = extractTextInRect(draftRect);
        setPendingHighlightRect(draftRect);
        setHighlightQuoteInput(autoExtracted);
      }
      setDraftRect(null);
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

    if (tool === "ink" && activeInkRef.current) {
      const completed = activeInkRef.current;
      activeInkRef.current = null;
      if (completed.points.length > 1) {
        const nextAnn: PdfAnnotationItem = {
          id: completed.id,
          page: pageNum,
          kind: "ink",
          color: completed.color,
          stroke: completed,
          createdAt: Date.now(),
        };
        onUpdatePdfAnnotations(activePdf.id, [...activePdf.annotations, nextAnn]);
      } else {
        paintInkOverlay();
      }
    }
  };

  const commitHighlight = (alsoSendToNote = false) => {
    if (!activePdf || !pendingHighlightRect) return;
    const text = highlightQuoteInput.trim() || `Highlighted region (p. ${pageNum})`;
    const ann: PdfAnnotationItem = {
      id: `hl-${Date.now()}`,
      page: pageNum,
      kind: "highlight",
      color: highlightColor,
      rect: pendingHighlightRect,
      text,
      createdAt: Date.now(),
    };
    onUpdatePdfAnnotations(activePdf.id, [...activePdf.annotations, ann]);
    if (alsoSendToNote && onSendExcerptToNote) {
      onSendExcerptToNote(text, pageNum, linkedCitation?.citeKey);
    }
    setPendingHighlightRect(null);
    setHighlightQuoteInput("");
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
  };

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

      {/* Left PDF Library Column (Drawer in compact Split View) */}
      <aside
        className={`${
          showLibraryDrawer
            ? "fixed inset-y-0 left-0 z-40 w-72 shadow-2xl flex flex-col"
            : compact
            ? "hidden"
            : "hidden md:flex md:w-64"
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
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* PDF Annotation Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 px-3 py-1.5 bg-white dark:bg-[#11161F] border-b border-[#E2E6EC] dark:border-[#242B38]">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
            <button
              type="button"
              onClick={() => setShowLibraryDrawer(true)}
              className={`min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 ${
                compact ? "" : "md:hidden"
              }`}
              title="Choose or Upload PDF"
            >
              <FolderOpen className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setTool("select")}
              className={`min-h-[38px] px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap ${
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
              onClick={() => setTool("highlight")}
              className={`min-h-[38px] px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap ${
                tool === "highlight"
                  ? "bg-[#D97706] text-white"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <Highlighter className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Quote</span>
            </button>
            <button
              type="button"
              onClick={() => setTool("note")}
              className={`min-h-[38px] px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap ${
                tool === "note"
                  ? "bg-[#254EDB] text-white"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Pin</span>
            </button>
            <button
              type="button"
              onClick={() => setTool("ink")}
              className={`min-h-[38px] px-2.5 rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap ${
                tool === "ink"
                  ? "bg-[#254EDB] text-white"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <PenTool className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Ink</span>
            </button>
            <button
              type="button"
              onClick={() => setTool("eraser")}
              title="Erase Margin Ink"
              className={`min-h-[38px] min-w-[36px] px-2 rounded-lg text-xs font-medium flex items-center justify-center ${
                tool === "eraser"
                  ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <Eraser className="w-3.5 h-3.5" />
            </button>

            <div className="flex items-center gap-1 ml-1">
              {["#F59E0B", "#254EDB", "#0F766E", "#BE123C"].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setHighlightColor(c)}
                  className={`w-4.5 h-4.5 rounded-full border ${
                    highlightColor === c
                      ? "ring-2 ring-slate-900 dark:ring-white"
                      : "border-slate-300"
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                disabled={pageNum <= 1}
                className="min-h-[36px] min-w-[34px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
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
                className="min-h-[36px] min-w-[34px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setScale((s) => Math.max(0.6, Number((s - 0.15).toFixed(2))))}
              className="min-h-[36px] min-w-[34px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setScale((s) => Math.min(2.4, Number((s + 0.15).toFixed(2))))}
              className="min-h-[36px] min-w-[34px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>

            {activePdf && !compact && (
              <button
                type="button"
                onClick={() => onExtractToNote(activePdf)}
                className="min-h-[38px] px-3 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] flex items-center gap-1.5 whitespace-nowrap"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Extract Note</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowAnnotationsDrawer(true)}
              className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 ${
                compact ? "" : "xl:hidden"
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
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Rendered PDF Page + Highlight SVG + Zero-Lag Ink Canvas */}
        <div className="flex-1 overflow-auto p-3 sm:p-5 flex justify-center items-start">
          {activePdf ? (
            <div className="relative inline-block shadow-md border border-slate-300 dark:border-slate-700 bg-white">
              <canvas ref={pdfCanvasRef} className="block" />

              {/* Highlight Rectangles SVG */}
              <svg
                className="absolute inset-0 w-full h-full pointer-events-none"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
              >
                {pageAnnotations.map((ann) => {
                  if (ann.kind === "highlight" && ann.rect) {
                    return (
                      <rect
                        key={ann.id}
                        x={ann.rect.x * 100}
                        y={ann.rect.y * 100}
                        width={ann.rect.w * 100}
                        height={ann.rect.h * 100}
                        fill={ann.color}
                        fillOpacity={0.28}
                        stroke={ann.color}
                        strokeOpacity={0.6}
                        strokeWidth={0.22}
                      />
                    );
                  }
                  return null;
                })}

                {draftRect && (
                  <rect
                    x={draftRect.x * 100}
                    y={draftRect.y * 100}
                    width={draftRect.w * 100}
                    height={draftRect.h * 100}
                    fill={highlightColor}
                    fillOpacity={0.25}
                    stroke={highlightColor}
                    strokeWidth={0.3}
                  />
                )}
              </svg>

              {/* High-FPS DPR Margin Ink Canvas */}
              <canvas
                ref={inkCanvasRef}
                className="absolute inset-0 w-full h-full pointer-events-none block"
              />

              {/* Interactive Pointer Surface */}
              <div
                ref={overlayRef}
                onPointerDown={handleOverlayPointerDown}
                onPointerMove={handleOverlayPointerMove}
                onPointerUp={handleOverlayPointerUp}
                onPointerCancel={handleOverlayPointerUp}
                className={`absolute inset-0 ${
                  tool === "select" ? "pointer-events-none" : "cursor-crosshair touch-none"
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

              {/* Popover for Pending Highlight Excerpt (auto-populated from PDF text!) */}
              {pendingHighlightRect && (
                <div className="absolute left-1/2 top-5 -translate-x-1/2 z-30 w-80 max-w-[92%] bg-white dark:bg-[#1A202C] border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl p-3 space-y-2">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Highlighted Passage (p. {pageNum})
                  </div>
                  <textarea
                    rows={3}
                    autoFocus
                    value={highlightQuoteInput}
                    onChange={(e) => setHighlightQuoteInput(e.target.value)}
                    placeholder="Auto-extracted PDF quote or summary..."
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent outline-none focus:border-[#254EDB]"
                  />
                  <div className="flex flex-wrap justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPendingHighlightRect(null)}
                      className="px-2.5 py-1.5 text-xs text-slate-500"
                    >
                      Cancel
                    </button>
                    {onSendExcerptToNote && (
                      <button
                        type="button"
                        onClick={() => commitHighlight(true)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium flex items-center gap-1"
                      >
                        <span>Save &amp; Quote → Note</span>
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => commitHighlight(false)}
                      className="px-3 py-1.5 rounded-lg bg-[#254EDB] text-white text-xs font-medium"
                    >
                      Save
                    </button>
                  </div>
                </div>
              )}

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
              Upload a PDF paper to begin annotating.
            </div>
          )}
        </div>
      </div>

      {/* Right Annotations Drawer */}
      <aside
        className={`${
          showAnnotationsDrawer
            ? "fixed inset-y-0 right-0 z-40 w-80 shadow-2xl block"
            : compact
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
            Drag with <strong>Quote</strong> to auto-extract highlighted PDF text, or draw freehand
            with <strong>Ink</strong>.
          </p>
        ) : (
          <div className="space-y-2.5">
            {pageAnnotations.map((ann) => (
              <div
                key={ann.id}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5"
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium capitalize text-slate-600 dark:text-slate-300">
                    {ann.kind} · p. {ann.page}
                  </span>
                  <div className="flex items-center gap-1.5">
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
                  {ann.text || "Freehand Apple Pencil margin ink"}
                </p>
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
};
