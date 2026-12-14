import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Eraser,
  Highlighter,
  PenTool,
  Pencil,
  Redo2,
  ScanText,
  Trash2,
  Undo2,
  Loader2,
  Hand,
} from "lucide-react";
import {
  DrawingTool,
  InkPoint,
  InkStroke,
  PaperSpacing,
  PaperTemplate,
  PaperTint,
} from "../types/vault";

export const VIRTUAL_W = 1200;
export const VIRTUAL_H = 1600;

const TINT_STYLES: Record<
  PaperTint,
  { bg: string; line: string; dot: string; margin: string; text: string }
> = {
  cream: {
    bg: "#FAF8F3",
    line: "#E5DFD3",
    dot: "#C9C0B0",
    margin: "#E5989B",
    text: "#1F2937",
  },
  white: {
    bg: "#FFFFFF",
    line: "#E2E8F0",
    dot: "#CBD5E1",
    margin: "#F0A8A8",
    text: "#111827",
  },
  slate: {
    bg: "#F1F5F9",
    line: "#CBD5E1",
    dot: "#94A3B8",
    margin: "#E5989B",
    text: "#0F172A",
  },
  midnight: {
    bg: "#181A1F",
    line: "#2B303A",
    dot: "#4B5563",
    margin: "#7F3F47",
    text: "#F1F5F9",
  },
};

const SPACING_PX: Record<PaperSpacing, number> = {
  compact: 32,
  medium: 44,
  wide: 58,
};

const PEN_COLORS = [
  { label: "Ink Slate", value: "#1E293B" },
  { label: "Cobalt", value: "#254EDB" },
  { label: "Crimson", value: "#BE123C" },
  { label: "Teal", value: "#0F766E" },
  { label: "Amber", value: "#D97706" },
  { label: "Chalk White", value: "#F8FAFC" },
];

interface PaperCanvasProps {
  strokes: InkStroke[];
  paperTemplate: PaperTemplate;
  paperTint: PaperTint;
  paperSpacing: PaperSpacing;
  showMarginLine: boolean;
  onChangeStrokes: (next: InkStroke[]) => void;
  onRunOcr: (imageBase64: string) => Promise<void>;
  isOcrRunning: boolean;
}

function drawSmoothStroke(ctx: CanvasRenderingContext2D, stroke: InkStroke) {
  if (stroke.points.length === 0) return;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.globalAlpha = stroke.opacity;

  if (stroke.points.length === 1) {
    const pt = stroke.points[0];
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, Math.max(1, stroke.width * 0.5), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  for (let i = 1; i < stroke.points.length; i++) {
    const prev = stroke.points[i - 1];
    const curr = stroke.points[i];
    const pressureFactor =
      stroke.tool === "pen" ? 0.65 + (curr.p || 0.5) * 0.85 : 1;
    ctx.lineWidth = Math.max(1, stroke.width * pressureFactor);

    ctx.beginPath();
    if (i === 1) {
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(curr.x, curr.y);
    } else {
      const p0 = stroke.points[i - 2];
      const mid1x = (p0.x + prev.x) / 2;
      const mid1y = (p0.y + prev.y) / 2;
      const mid2x = (prev.x + curr.x) / 2;
      const mid2y = (prev.y + curr.y) / 2;
      ctx.moveTo(mid1x, mid1y);
      ctx.quadraticCurveTo(prev.x, prev.y, mid2x, mid2y);
    }
    ctx.stroke();
  }
  ctx.restore();
}

export const PaperCanvas: React.FC<PaperCanvasProps> = ({
  strokes,
  paperTemplate,
  paperTint,
  paperSpacing,
  showMarginLine,
  onChangeStrokes,
  onRunOcr,
  isOcrRunning,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [tool, setTool] = useState<DrawingTool>("pen");
  const [color, setColor] = useState<string>("#254EDB");
  const [strokeWidth, setStrokeWidth] = useState<number>(3.5);
  const [pencilOnly, setPencilOnly] = useState<boolean>(false);
  const [redoStack, setRedoStack] = useState<InkStroke[][]>([]);
  const [undoStack, setUndoStack] = useState<InkStroke[][]>([]);

  const activeStrokeRef = useRef<InkStroke | null>(null);
  const isDrawingRef = useRef(false);

  const tintPalette = TINT_STYLES[paperTint];
  const step = SPACING_PX[paperSpacing];

  // Auto-switch ink contrast if user moves to midnight dark paper with dark ink
  useEffect(() => {
    if (paperTint === "midnight" && color === "#1E293B") {
      setColor("#F8FAFC");
    } else if (paperTint !== "midnight" && color === "#F8FAFC") {
      setColor("#1E293B");
    }
  }, [paperTint, color]);

  const redrawCanvas = useCallback(
    (currentStrokes: InkStroke[], inProgress: InkStroke | null = null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.clearRect(0, 0, VIRTUAL_W, VIRTUAL_H);
      for (const s of currentStrokes) {
        drawSmoothStroke(ctx, s);
      }
      if (inProgress) {
        drawSmoothStroke(ctx, inProgress);
      }
    },
    []
  );

  useEffect(() => {
    redrawCanvas(strokes, activeStrokeRef.current);
  }, [strokes, redrawCanvas]);

  const toVirtualPoint = (e: React.PointerEvent<HTMLCanvasElement>): InkPoint => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * VIRTUAL_W;
    const y = ((e.clientY - rect.top) / rect.height) * VIRTUAL_H;
    const p = e.pressure && e.pressure > 0 ? e.pressure : 0.55;
    return { x, y, p };
  };

  const eraseNearPoint = (pt: InkPoint, current: InkStroke[]): InkStroke[] | null => {
    const hitRadius = 22;
    const filtered = current.filter((s) => {
      return !s.points.some((sp) => Math.hypot(sp.x - pt.x, sp.y - pt.y) <= hitRadius);
    });
    return filtered.length !== current.length ? filtered : null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pencilOnly && e.pointerType === "touch") {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toVirtualPoint(e);
    isDrawingRef.current = true;

    if (tool === "eraser") {
      const erased = eraseNearPoint(pt, strokes);
      if (erased) {
        setUndoStack((u) => [...u.slice(-24), strokes]);
        setRedoStack([]);
        onChangeStrokes(erased);
      }
      return;
    }

    const newStroke: InkStroke = {
      id: `stk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tool,
      color,
      width: tool === "highlighter" ? 22 : tool === "fineliner" ? 2.2 : strokeWidth,
      opacity: tool === "highlighter" ? 0.34 : 1,
      points: [pt],
    };

    activeStrokeRef.current = newStroke;
    redrawCanvas(strokes, newStroke);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const pt = toVirtualPoint(e);

    if (tool === "eraser") {
      const erased = eraseNearPoint(pt, strokes);
      if (erased) {
        onChangeStrokes(erased);
      }
      return;
    }

    if (!activeStrokeRef.current) return;
    const pts = activeStrokeRef.current.points;
    const last = pts[pts.length - 1];
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 1.5) return;

    activeStrokeRef.current.points.push(pt);
    redrawCanvas(strokes, activeStrokeRef.current);
  };

  const handlePointerUp = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    if (tool === "eraser") return;

    if (activeStrokeRef.current && activeStrokeRef.current.points.length > 0) {
      const completed = activeStrokeRef.current;
      activeStrokeRef.current = null;
      setUndoStack((u) => [...u.slice(-24), strokes]);
      setRedoStack([]);
      onChangeStrokes([...strokes, completed]);
    }
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, strokes]);
    onChangeStrokes(prev);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, strokes]);
    onChangeStrokes(next);
  };

  const handleClear = () => {
    if (strokes.length === 0) return;
    setUndoStack((u) => [...u.slice(-24), strokes]);
    setRedoStack([]);
    onChangeStrokes([]);
  };

  const handleTriggerOcr = async () => {
    // Render strokes cleanly on high-contrast white sheet for accurate OCR
    const offscreen = document.createElement("canvas");
    offscreen.width = VIRTUAL_W;
    offscreen.height = VIRTUAL_H;
    const ctx = offscreen.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    for (const s of strokes) {
      const adjustedColor =
        s.color.toLowerCase() === "#f8fafc" || s.color.toLowerCase() === "#ffffff"
          ? "#111827"
          : s.color;
      drawSmoothStroke(ctx, { ...s, color: adjustedColor });
    }
    const base64 = offscreen.toDataURL("image/png");
    await onRunOcr(base64);
  };

  return (
    <div className="flex flex-col h-full bg-[#EDF0F4] dark:bg-[#131720] border-l border-[#E2E6EC] dark:border-[#242B38]">
      {/* Stylus / Touch-Ready Toolbar (44px+ touch targets) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-white dark:bg-[#161B24] border-b border-[#E2E6EC] dark:border-[#242B38]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setTool("pen")}
            title="Fountain Pen (Pressure Sensitive)"
            className={`min-h-[44px] min-w-[44px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tool === "pen"
                ? "bg-[#254EDB] text-white"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            <PenTool className="w-4 h-4" />
            <span className="hidden sm:inline">Pen</span>
          </button>

          <button
            type="button"
            onClick={() => setTool("fineliner")}
            title="Technical Fineliner"
            className={`min-h-[44px] min-w-[44px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tool === "fineliner"
                ? "bg-[#254EDB] text-white"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            <Pencil className="w-4 h-4" />
            <span className="hidden sm:inline">Fine</span>
          </button>

          <button
            type="button"
            onClick={() => setTool("highlighter")}
            title="Highlighter"
            className={`min-h-[44px] min-w-[44px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tool === "highlighter"
                ? "bg-[#D97706] text-white"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            <Highlighter className="w-4 h-4" />
            <span className="hidden sm:inline">Mark</span>
          </button>

          <button
            type="button"
            onClick={() => setTool("eraser")}
            title="Stroke Eraser"
            className={`min-h-[44px] min-w-[44px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              tool === "eraser"
                ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            <Eraser className="w-4 h-4" />
            <span className="hidden sm:inline">Erase</span>
          </button>
        </div>

        {/* Ink Colors & Width */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-100 dark:bg-[#1E2532]">
            {PEN_COLORS.map((c) => (
              <button
                key={c.value}
                type="button"
                aria-label={c.label}
                title={c.label}
                onClick={() => {
                  setColor(c.value);
                  if (tool === "eraser") setTool("pen");
                }}
                className={`w-6 h-6 rounded-full border transition-transform ${
                  color === c.value
                    ? "scale-115 ring-2 ring-[#254EDB] ring-offset-1 dark:ring-offset-[#1E2532]"
                    : "border-slate-300 dark:border-slate-600"
                }`}
                style={{ backgroundColor: c.value }}
              />
            ))}
          </div>

          <select
            aria-label="Pen Stroke Width"
            value={strokeWidth}
            onChange={(e) => setStrokeWidth(Number(e.target.value))}
            className="h-9 px-2 rounded-lg text-xs font-mono bg-slate-100 dark:bg-[#1E2532] text-slate-700 dark:text-slate-200 border border-transparent focus:border-[#254EDB] outline-none"
          >
            <option value={2}>1.5pt</option>
            <option value={3.5}>3.0pt</option>
            <option value={5.5}>5.0pt</option>
            <option value={8}>8.0pt</option>
          </select>
        </div>

        {/* History & OCR */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleUndo}
            disabled={undoStack.length === 0}
            title="Undo"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={redoStack.length === 0}
            title="Redo"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35"
          >
            <Redo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setPencilOnly((p) => !p)}
            title={
              pencilOnly
                ? "Apple Pencil Only (Palm Rejection ON — fingers scroll)"
                : "Draw with Touch, Mouse, or Apple Pencil"
            }
            className={`min-h-[44px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              pencilOnly
                ? "bg-emerald-600 text-white"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            <Hand className="w-4 h-4" />
            <span className="hidden md:inline">
              {pencilOnly ? "Pencil Only" : "Palm Reject"}
            </span>
          </button>

          <button
            type="button"
            onClick={handleClear}
            disabled={strokes.length === 0}
            title="Clear Ink Layer"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 disabled:opacity-35"
          >
            <Trash2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleTriggerOcr}
            disabled={isOcrRunning || strokes.length === 0}
            className="min-h-[44px] px-3.5 flex items-center gap-2 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
          >
            {isOcrRunning ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ScanText className="w-4 h-4" />
            )}
            <span>{isOcrRunning ? "Reading Ink..." : "OCR Handwriting"}</span>
          </button>
        </div>
      </div>

      {/* Scrollable Paper Sheet Viewport */}
      <div className="flex-1 overflow-auto p-4 sm:p-6 flex justify-center items-start">
        <div
          className="relative w-full max-w-[760px] shadow-sm border border-[#D8DEE6] dark:border-[#2C3444] rounded-sm overflow-hidden"
          style={{
            aspectRatio: `${VIRTUAL_W} / ${VIRTUAL_H}`,
            backgroundColor: tintPalette.bg,
          }}
        >
          {/* Crisp SVG Paper Template Layer */}
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none"
            viewBox={`0 0 ${VIRTUAL_W} ${VIRTUAL_H}`}
            preserveAspectRatio="none"
          >
            <defs>
              <pattern
                id={`pattern-grid-${paperSpacing}-${paperTint}`}
                width={step}
                height={step}
                patternUnits="userSpaceOnUse"
              >
                <path
                  d={`M ${step} 0 L 0 0 0 ${step}`}
                  fill="none"
                  stroke={tintPalette.line}
                  strokeWidth="1.1"
                />
              </pattern>

              <pattern
                id={`pattern-dotted-${paperSpacing}-${paperTint}`}
                width={step}
                height={step}
                patternUnits="userSpaceOnUse"
              >
                <circle cx={step / 2} cy={step / 2} r="1.7" fill={tintPalette.dot} />
              </pattern>

              <pattern
                id={`pattern-lined-${paperSpacing}-${paperTint}`}
                width={VIRTUAL_W}
                height={step}
                patternUnits="userSpaceOnUse"
              >
                <line
                  x1="0"
                  y1={step}
                  x2={VIRTUAL_W}
                  y2={step}
                  stroke={tintPalette.line}
                  strokeWidth="1.2"
                />
              </pattern>
            </defs>

            {paperTemplate === "grid" && (
              <rect
                width={VIRTUAL_W}
                height={VIRTUAL_H}
                fill={`url(#pattern-grid-${paperSpacing}-${paperTint})`}
              />
            )}

            {paperTemplate === "dotted" && (
              <rect
                width={VIRTUAL_W}
                height={VIRTUAL_H}
                fill={`url(#pattern-dotted-${paperSpacing}-${paperTint})`}
              />
            )}

            {paperTemplate === "lined" && (
              <>
                <rect
                  y="110"
                  width={VIRTUAL_W}
                  height={VIRTUAL_H - 110}
                  fill={`url(#pattern-lined-${paperSpacing}-${paperTint})`}
                />
                {showMarginLine && (
                  <line
                    x1="128"
                    y1="0"
                    x2="128"
                    y2={VIRTUAL_H}
                    stroke={tintPalette.margin}
                    strokeWidth="1.8"
                  />
                )}
              </>
            )}

            {paperTemplate === "cornell" && (
              <>
                <rect
                  x="340"
                  y="140"
                  width={VIRTUAL_W - 380}
                  height={VIRTUAL_H - 360}
                  fill={`url(#pattern-lined-${paperSpacing}-${paperTint})`}
                />
                <line
                  x1="40"
                  y1="140"
                  x2={VIRTUAL_W - 40}
                  y2="140"
                  stroke={tintPalette.dot}
                  strokeWidth="2"
                />
                <line
                  x1="340"
                  y1="140"
                  x2="340"
                  y2={VIRTUAL_H - 220}
                  stroke={tintPalette.margin}
                  strokeWidth="2"
                />
                <line
                  x1="40"
                  y1={VIRTUAL_H - 220}
                  x2={VIRTUAL_W - 40}
                  y2={VIRTUAL_H - 220}
                  stroke={tintPalette.dot}
                  strokeWidth="2"
                />
                <text
                  x="48"
                  y="174"
                  fill={tintPalette.dot}
                  fontSize="18"
                  fontFamily="Public Sans, sans-serif"
                  fontWeight="600"
                >
                  CUES &amp; QUESTIONS
                </text>
                <text
                  x="362"
                  y="174"
                  fill={tintPalette.dot}
                  fontSize="18"
                  fontFamily="Public Sans, sans-serif"
                  fontWeight="600"
                >
                  RESEARCH NOTES
                </text>
                <text
                  x="48"
                  y={VIRTUAL_H - 188}
                  fill={tintPalette.dot}
                  fontSize="18"
                  fontFamily="Public Sans, sans-serif"
                  fontWeight="600"
                >
                  SYNTHESIS SUMMARY
                </text>
              </>
            )}
          </svg>

          {/* Interactive Pointer / Stylus Ink Layer */}
          <canvas
            ref={canvasRef}
            width={VIRTUAL_W}
            height={VIRTUAL_H}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className={`${
              pencilOnly ? "touch-pan-y select-none" : "ink-surface"
            } relative z-10 w-full h-full cursor-crosshair`}
            style={{ WebkitTouchCallout: "none" }}
          />
        </div>
      </div>
    </div>
  );
};
