import React, { useEffect, useRef, useState } from "react";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  Highlighter,
  MessageSquarePlus,
  PenTool,
  Trash2,
  Upload,
  MousePointer,
  ZoomIn,
  ZoomOut,
  FolderOpen,
  List,
  X,
} from "lucide-react";
import { InkStroke, PdfAnnotationItem, PdfDocumentRecord } from "../types/vault";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type PdfTool = "select" | "highlight" | "note" | "ink";

interface PdfStudioViewProps {
  pdfs: PdfDocumentRecord[];
  activePdfId: string;
  onSelectPdf: (id: string) => void;
  onUploadPdf: (file: File) => Promise<void>;
  onUpdatePdfAnnotations: (pdfId: string, annotations: PdfAnnotationItem[]) => void;
  onExtractToNote: (pdf: PdfDocumentRecord) => void;
}

export const PdfStudioView: React.FC<PdfStudioViewProps> = ({
  pdfs,
  activePdfId,
  onSelectPdf,
  onUploadPdf,
  onUpdatePdfAnnotations,
  onExtractToNote,
}) => {
  const activePdf = pdfs.find((p) => p.id === activePdfId) ?? pdfs[0];
  const [pageNum, setPageNum] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [scale, setScale] = useState(1.25);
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

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const inkStrokeRef = useRef<InkStroke | null>(null);
  const [liveInk, setLiveInk] = useState<InkStroke | null>(null);

  useEffect(() => {
    setPageNum(1);
    setPendingNoteCoord(null);
    setPendingHighlightRect(null);
  }, [activePdf?.id]);

  // Load PDF document via pdfjs-dist
  useEffect(() => {
    if (!activePdf) return;
    let cancelled = false;

    const loadDoc = async () => {
      try {
        // Clone buffer so pdfjs worker transfer doesn't detach IndexedDB copy
        const copy = activePdf.data.slice(0);
        const loadingTask = pdfjsLib.getDocument({ data: copy });
        const doc = await loadingTask.promise;
        if (cancelled) return;
        pdfDocRef.current = doc;
        setTotalPages(doc.numPages);

        const safePage = Math.min(pageNum, doc.numPages);
        const page = await doc.getPage(safePage);
        if (cancelled) return;

        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      } catch (err) {
        console.error("Failed to render PDF page:", err);
      }
    };

    loadDoc();
    return () => {
      cancelled = true;
    };
  }, [activePdf, pageNum, scale]);

  const getNormalizedCoord = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = overlayRef.current!;
    const rect = el.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handleOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activePdf || tool === "select") return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getNormalizedCoord(e);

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

    if (tool === "ink") {
      const stroke: InkStroke = {
        id: `pdf-ink-${Date.now()}`,
        tool: "pen",
        color: "#254EDB",
        width: 2.5,
        opacity: 1,
        points: [{ x: pt.x, y: pt.y, p: e.pressure || 0.5 }],
      };
      inkStrokeRef.current = stroke;
      setLiveInk(stroke);
    }
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pt = getNormalizedCoord(e);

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

    if (tool === "ink" && inkStrokeRef.current) {
      const updated: InkStroke = {
        ...inkStrokeRef.current,
        points: [
          ...inkStrokeRef.current.points,
          { x: pt.x, y: pt.y, p: e.pressure || 0.5 },
        ],
      };
      inkStrokeRef.current = updated;
      setLiveInk(updated);
    }
  };

  const handleOverlayPointerUp = () => {
    if (!activePdf) return;

    if (tool === "highlight" && draftRect) {
      dragStartRef.current = null;
      if (draftRect.w > 0.015 && draftRect.h > 0.01) {
        setPendingHighlightRect(draftRect);
        setHighlightQuoteInput("");
      }
      setDraftRect(null);
      return;
    }

    if (tool === "ink" && inkStrokeRef.current) {
      const completed = inkStrokeRef.current;
      inkStrokeRef.current = null;
      setLiveInk(null);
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
      }
    }
  };

  const commitHighlight = () => {
    if (!activePdf || !pendingHighlightRect) return;
    const ann: PdfAnnotationItem = {
      id: `hl-${Date.now()}`,
      page: pageNum,
      kind: "highlight",
      color: highlightColor,
      rect: pendingHighlightRect,
      text: highlightQuoteInput.trim() || `Highlighted region (p. ${pageNum})`,
      createdAt: Date.now(),
    };
    onUpdatePdfAnnotations(activePdf.id, [...activePdf.annotations, ann]);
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

  const pageAnnotations = (activePdf?.annotations ?? []).filter(
    (a) => a.page === pageNum
  );

  return (
    <div className="relative flex flex-1 h-full overflow-hidden bg-[#F6F7F9] dark:bg-[#0E1117]">
      {showLibraryDrawer && (
        <div
          onClick={() => setShowLibraryDrawer(false)}
          className="fixed inset-0 z-30 bg-slate-950/40 md:hidden"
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
            : "hidden md:flex md:w-64"
        } shrink-0 border-r border-[#E2E6EC] dark:border-[#242B38] bg-white dark:bg-[#11161F] flex-col`}
      >
        <div className="p-3 border-b border-[#E2E6EC] dark:border-[#242B38] flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Research PDFs
          </span>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[36px] px-2.5 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] flex items-center gap-1.5"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onUploadPdf(f);
              e.target.value = "";
            }}
          />
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {pdfs.map((pdf) => (
            <button
              key={pdf.id}
              type="button"
              onClick={() => onSelectPdf(pdf.id)}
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
      </aside>

      {/* Center PDF Viewport */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* PDF Annotation Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2 bg-white dark:bg-[#11161F] border-b border-[#E2E6EC] dark:border-[#242B38]">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setShowLibraryDrawer(true)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 md:hidden"
              title="PDF Library"
            >
              <FolderOpen className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setTool("select")}
              className={`min-h-[44px] px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
                tool === "select"
                  ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <MousePointer className="w-3.5 h-3.5" />
              <span>Pan</span>
            </button>
            <button
              type="button"
              onClick={() => setTool("highlight")}
              className={`min-h-[44px] px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
                tool === "highlight"
                  ? "bg-[#D97706] text-white"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <Highlighter className="w-3.5 h-3.5" />
              <span>Highlight</span>
            </button>
            <button
              type="button"
              onClick={() => setTool("note")}
              className={`min-h-[44px] px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
                tool === "note"
                  ? "bg-[#254EDB] text-white"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span>Margin Note</span>
            </button>
            <button
              type="button"
              onClick={() => setTool("ink")}
              className={`min-h-[44px] px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap ${
                tool === "ink"
                  ? "bg-[#254EDB] text-white"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <PenTool className="w-3.5 h-3.5" />
              <span>Margin Ink</span>
            </button>

            <div className="flex items-center gap-1 ml-2">
              {["#F59E0B", "#254EDB", "#0F766E"].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setHighlightColor(c)}
                  className={`w-5 h-5 rounded-full border ${
                    highlightColor === c ? "ring-2 ring-slate-900 dark:ring-white" : "border-slate-300"
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPageNum((p) => Math.max(1, p - 1))}
                disabled={pageNum <= 1}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono px-2 tabular-nums text-slate-600 dark:text-slate-300">
                {pageNum} / {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPageNum((p) => Math.min(totalPages, p + 1))}
                disabled={pageNum >= totalPages}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setScale((s) => Math.max(0.75, s - 0.15))}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setScale((s) => Math.min(2.2, s + 0.15))}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700"
            >
              <ZoomIn className="w-4 h-4" />
            </button>

            {activePdf && (
              <button
                type="button"
                onClick={() => onExtractToNote(activePdf)}
                className="min-h-[44px] px-3.5 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] flex items-center gap-1.5 whitespace-nowrap"
              >
                <FilePlus2 className="w-4 h-4" />
                <span>Extract to Note</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowAnnotationsDrawer(true)}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 xl:hidden"
              title="Page Annotations"
            >
              <List className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Rendered PDF Page + SVG Annotation Overlay */}
        <div className="flex-1 overflow-auto p-6 flex justify-center items-start">
          {activePdf ? (
            <div className="relative inline-block shadow-md border border-slate-300 dark:border-slate-700 bg-white">
              <canvas ref={canvasRef} className="block" />

              {/* Interactive Overlay */}
              <div
                ref={overlayRef}
                onPointerDown={handleOverlayPointerDown}
                onPointerMove={handleOverlayPointerMove}
                onPointerUp={handleOverlayPointerUp}
                className={`absolute inset-0 ${
                  tool === "select" ? "pointer-events-none" : "cursor-crosshair touch-none"
                }`}
              >
                <svg
                  className="w-full h-full pointer-events-none"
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
                          strokeWidth={0.25}
                        />
                      );
                    }
                    if (ann.kind === "ink" && ann.stroke) {
                      const d = ann.stroke.points
                        .map(
                          (pt, idx) =>
                            `${idx === 0 ? "M" : "L"} ${(pt.x * 100).toFixed(2)} ${(
                              pt.y * 100
                            ).toFixed(2)}`
                        )
                        .join(" ");
                      return (
                        <path
                          key={ann.id}
                          d={d}
                          fill="none"
                          stroke={ann.color}
                          strokeWidth={0.45}
                          strokeLinecap="round"
                          strokeLinejoin="round"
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
                      strokeWidth={0.35}
                    />
                  )}

                  {liveInk && (
                    <path
                      d={liveInk.points
                        .map(
                          (pt, idx) =>
                            `${idx === 0 ? "M" : "L"} ${(pt.x * 100).toFixed(2)} ${(
                              pt.y * 100
                            ).toFixed(2)}`
                        )
                        .join(" ")}
                      fill="none"
                      stroke="#254EDB"
                      strokeWidth={0.45}
                      strokeLinecap="round"
                    />
                  )}
                </svg>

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

              {/* Popover for Pending Highlight Label */}
              {pendingHighlightRect && (
                <div className="absolute left-1/2 top-6 -translate-x-1/2 z-30 w-80 bg-white dark:bg-[#1A202C] border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-3 space-y-2">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Label Highlighted Excerpt
                  </div>
                  <input
                    type="text"
                    autoFocus
                    value={highlightQuoteInput}
                    onChange={(e) => setHighlightQuoteInput(e.target.value)}
                    placeholder="Paste or summarize highlighted quote..."
                    className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent outline-none focus:border-[#254EDB]"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setPendingHighlightRect(null)}
                      className="px-2.5 py-1.5 text-xs text-slate-500"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={commitHighlight}
                      className="px-3 py-1.5 rounded-lg bg-[#254EDB] text-white text-xs font-medium"
                    >
                      Save Highlight
                    </button>
                  </div>
                </div>
              )}

              {/* Popover for Pending Margin Note */}
              {pendingNoteCoord && (
                <div className="absolute left-1/2 top-6 -translate-x-1/2 z-30 w-80 bg-white dark:bg-[#1A202C] border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl p-3 space-y-2">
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
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 xl:hidden"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {pageAnnotations.length === 0 ? (
          <p className="text-xs text-slate-400 leading-relaxed">
            Use Highlight, Margin Note, or Margin Ink to annotate this page.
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
                  <button
                    type="button"
                    onClick={() => deleteAnnotation(ann.id)}
                    className="text-slate-400 hover:text-rose-600"
                    title="Remove Annotation"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  {ann.text || "Freehand margin ink stroke"}
                </p>
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
};
