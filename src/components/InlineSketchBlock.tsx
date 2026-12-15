import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Copy,
  GripHorizontal,
  Loader2,
  ScanText,
  Trash2,
} from "lucide-react";
import type {
  DrawingTool,
  InkPoint,
  InkStroke,
  PaperTint,
  SketchBlockData,
} from "../types/vault";
import {
  adaptInkColor,
  detectScratchOut,
  drawInkStroke,
  drawInkStrokes,
  INK_COLORS,
  newId,
  recognizeShape,
  SKETCH_W,
  strokeHitTest,
  strokesInLasso,
  strokeStyleFor,
  translateStroke,
  unionBBox,
  type BBox,
} from "../lib/ink";
import type { PencilSettings } from "../lib/pencil";
import type { ActiveSketchController } from "./PencilToolbelt";

interface InlineSketchBlockProps {
  sketch: SketchBlockData;
  isActive: boolean;
  tool: DrawingTool;
  color: string;
  strokeWidth: number;
  paperTint: PaperTint;
  palmRejection: boolean;
  pencilSettings: PencilSettings;
  isOcrRunning: boolean;
  onActivate: (controller: ActiveSketchController) => void;
  onChangeSketch: (next: SketchBlockData) => void;
  onDeleteSketch: () => void;
  onRunSketchOcr: (imageBase64: string, insertIntoMarkdown: boolean) => Promise<void>;
  onDetectedApplePencil: () => void;
  onGestureNotice: (label: string) => void;
}

const ERASER_RADIUS = 16;

export const InlineSketchBlock: React.FC<InlineSketchBlockProps> = ({
  sketch,
  isActive,
  tool,
  color,
  strokeWidth,
  paperTint,
  palmRejection,
  pencilSettings,
  isOcrRunning,
  onActivate,
  onChangeSketch,
  onDeleteSketch,
  onRunSketchOcr,
  onDetectedApplePencil,
  onGestureNotice,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const staticCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wetCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [undoStack, setUndoStack] = useState<InkStroke[][]>([]);
  const [redoStack, setRedoStack] = useState<InkStroke[][]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [liveHeight, setLiveHeight] = useState<number>(sketch.height);

  // Sync external height changes
  useEffect(() => {
    setLiveHeight(sketch.height);
  }, [sketch.height]);

  const darkPaper = paperTint === "midnight";

  // Mutable refs so high-frequency 240Hz pointer listeners never re-bind or read stale closures
  const stateRef = useRef({
    sketch,
    tool,
    color,
    strokeWidth,
    darkPaper,
    palmRejection,
    pencilSettings,
    liveHeight,
    selectedIds,
  });
  stateRef.current = {
    sketch,
    tool,
    color,
    strokeWidth,
    darkPaper,
    palmRejection,
    pencilSettings,
    liveHeight,
    selectedIds,
  };

  // Cached bounding rect + DPR scale to avoid getBoundingClientRect() during pointermove
  const metricsRef = useRef<{
    rect: DOMRect | null;
    dpr: number;
    pixelW: number;
    pixelH: number;
    scale: number; // virtual (SKETCH_W) -> CSS px
  }>({ rect: null, dpr: 1, pixelW: SKETCH_W, pixelH: sketch.height, scale: 1 });

  // Active interaction refs (zero React re-renders during stroke)
  const activeStrokeRef = useRef<InkStroke | null>(null);
  const predictedPointsRef = useRef<InkPoint[]>([]);
  const shapeSnappedRef = useRef<boolean>(false);
  const holdTimerRef = useRef<number | null>(null);
  const holdAnchorRef = useRef<InkPoint | null>(null);

  const erasedIdsRef = useRef<Set<string>>(new Set());
  const eraserCursorRef = useRef<{ x: number; y: number } | null>(null);
  const hoverCursorRef = useRef<{ x: number; y: number } | null>(null);

  const lassoPolyRef = useRef<InkPoint[]>([]);
  const lassoDraggingRef = useRef<{
    startX: number;
    startY: number;
    dx: number;
    dy: number;
  } | null>(null);

  const activePointerIdRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);

  /* ---------------------------------------------------------------------- */
  /* Canvas sizing & Dual-layer rendering                                   */
  /* ---------------------------------------------------------------------- */

  const paintStaticLayer = useCallback(() => {
    const canvas = staticCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const { dpr, scale } = metricsRef.current;
    const { sketch: sk, darkPaper: dark, selectedIds: sel } = stateRef.current;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // Transform virtual coordinates (0..SKETCH_W, 0..liveHeight) -> physical device pixels
    const factor = scale * dpr;
    ctx.setTransform(factor, 0, 0, factor, 0, 0);

    // Hide strokes currently erased mid-drag or currently dragged by lasso
    const hidden = new Set<string>(erasedIdsRef.current);
    if (lassoDraggingRef.current) {
      for (const id of sel) hidden.add(id);
    }

    drawInkStrokes(ctx, sk.strokes, dark, hidden.size > 0 ? hidden : undefined);
    ctx.restore();
  }, []);

  const paintWetLayer = useCallback(() => {
    rafIdRef.current = null;
    const canvas = wetCanvasRef.current;
    if (!canvas) return;
    // Try low-latency desynchronized context where supported
    const ctx =
      canvas.getContext("2d", { desynchronized: true }) ?? canvas.getContext("2d");
    if (!ctx) return;

    const { dpr, scale } = metricsRef.current;
    const {
      sketch: sk,
      tool: curTool,
      color: curColor,
      strokeWidth: curWidth,
      darkPaper: dark,
      selectedIds: sel,
    } = stateRef.current;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const factor = scale * dpr;
    ctx.setTransform(factor, 0, 0, factor, 0, 0);

    // 1. Active wet ink stroke (+ predicted Apple Pencil tip points)
    if (activeStrokeRef.current) {
      const s = activeStrokeRef.current;
      const pts =
        predictedPointsRef.current.length > 0 && !shapeSnappedRef.current
          ? [...s.points, ...predictedPointsRef.current]
          : s.points;
      drawInkStroke(ctx, { ...s, points: pts }, dark, true);
    }

    // 2. Lasso in-progress loop
    if (lassoPolyRef.current.length > 1) {
      const poly = lassoPolyRef.current;
      ctx.save();
      ctx.strokeStyle = "#7C3AED";
      ctx.lineWidth = 1.8;
      ctx.setLineDash([6, 5]);
      ctx.fillStyle = "rgba(124, 58, 237, 0.08)";
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 3. Lasso selected strokes (being dragged or highlighted box)
    if (sel.size > 0) {
      const drag = lassoDraggingRef.current;
      const selectedStrokes = sk.strokes
        .filter((s) => sel.has(s.id))
        .map((s) => (drag ? translateStroke(s, drag.dx, drag.dy) : s));

      if (drag) {
        drawInkStrokes(ctx, selectedStrokes, dark);
      }

      const box = unionBBox(selectedStrokes);
      if (box) {
        ctx.save();
        ctx.strokeStyle = "#7C3AED";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(
          box.minX - 8,
          box.minY - 8,
          box.maxX - box.minX + 16,
          box.maxY - box.minY + 16
        );
        ctx.restore();
      }
    }

    // 4. Eraser ring while erasing
    if (eraserCursorRef.current) {
      const { x, y } = eraserCursorRef.current;
      ctx.save();
      ctx.strokeStyle = dark ? "rgba(241,245,249,0.75)" : "rgba(15,23,42,0.55)";
      ctx.fillStyle = dark ? "rgba(241,245,249,0.12)" : "rgba(15,23,42,0.08)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(x, y, ERASER_RADIUS, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 5. Apple Pencil hover preview ring (before nib touches screen)
    if (hoverCursorRef.current && !activeStrokeRef.current && !eraserCursorRef.current) {
      const { x, y } = hoverCursorRef.current;
      ctx.save();
      if (curTool === "eraser") {
        ctx.strokeStyle = dark ? "rgba(241,245,249,0.5)" : "rgba(15,23,42,0.4)";
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(x, y, ERASER_RADIUS, 0, Math.PI * 2);
        ctx.stroke();
      } else if (curTool === "lasso") {
        ctx.strokeStyle = "#7C3AED";
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(x, y, 7, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        const st = strokeStyleFor(curTool, curWidth);
        const c = adaptInkColor(curColor, dark);
        ctx.fillStyle = c;
        ctx.globalAlpha = curTool === "highlighter" ? 0.35 : 0.7;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(2, st.width * 0.65), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.restore();
  }, []);

  const scheduleWetPaint = useCallback(() => {
    if (rafIdRef.current === null) {
      rafIdRef.current = requestAnimationFrame(paintWetLayer);
    }
  }, [paintWetLayer]);

  const syncCanvasDimensions = useCallback(() => {
    const container = containerRef.current;
    const staticCanvas = staticCanvasRef.current;
    const wetCanvas = wetCanvasRef.current;
    if (!container || !staticCanvas || !wetCanvas) return;

    const rect = container.getBoundingClientRect();
    if (rect.width < 10) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const scale = rect.width / SKETCH_W;
    const cssH = Math.round(stateRef.current.liveHeight * scale);
    const pixelW = Math.max(1, Math.round(rect.width * dpr));
    const pixelH = Math.max(1, Math.round(cssH * dpr));

    metricsRef.current = { rect, dpr, pixelW, pixelH, scale };

    if (staticCanvas.width !== pixelW || staticCanvas.height !== pixelH) {
      staticCanvas.width = pixelW;
      staticCanvas.height = pixelH;
    }
    if (wetCanvas.width !== pixelW || wetCanvas.height !== pixelH) {
      wetCanvas.width = pixelW;
      wetCanvas.height = pixelH;
    }
    paintStaticLayer();
    paintWetLayer();
  }, [paintStaticLayer, paintWetLayer]);

  useEffect(() => {
    syncCanvasDimensions();
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => syncCanvasDimensions());
    ro.observe(el);
    return () => ro.disconnect();
  }, [syncCanvasDimensions, liveHeight]);

  useEffect(() => {
    paintStaticLayer();
    scheduleWetPaint();
  }, [sketch.strokes, darkPaper, selectedIds, paintStaticLayer, scheduleWetPaint]);

  /* ---------------------------------------------------------------------- */
  /* Undo / Redo & OCR Actions                                              */
  /* ---------------------------------------------------------------------- */

  const commitStrokes = useCallback(
    (nextStrokes: InkStroke[], nextHeight?: number) => {
      const cur = stateRef.current.sketch;
      setUndoStack((u) => [...u.slice(-29), cur.strokes]);
      setRedoStack([]);
      onChangeSketch({
        ...cur,
        height: nextHeight ?? stateRef.current.liveHeight,
        strokes: nextStrokes,
      });
    },
    [onChangeSketch]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const prev = u[u.length - 1];
      const cur = stateRef.current.sketch;
      setRedoStack((r) => [...r, cur.strokes]);
      setSelectedIds(new Set());
      onChangeSketch({ ...cur, strokes: prev });
      return u.slice(0, -1);
    });
  }, [onChangeSketch]);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      const cur = stateRef.current.sketch;
      setUndoStack((u) => [...u, cur.strokes]);
      setSelectedIds(new Set());
      onChangeSketch({ ...cur, strokes: next });
      return r.slice(0, -1);
    });
  }, [onChangeSketch]);

  const renderStrokesToPng = useCallback((targetStrokes: InkStroke[]): string | null => {
    if (targetStrokes.length === 0) return null;
    const box = unionBBox(targetStrokes);
    if (!box) return null;
    const pad = 36;
    const w = Math.max(240, Math.ceil(box.maxX - box.minX + pad * 2));
    const h = Math.max(140, Math.ceil(box.maxY - box.minY + pad * 2));

    const offscreen = document.createElement("canvas");
    offscreen.width = w * 2;
    offscreen.height = h * 2;
    const ctx = offscreen.getContext("2d");
    if (!ctx) return null;

    ctx.scale(2, 2);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, w, h);
    ctx.translate(-box.minX + pad, -box.minY + pad);
    drawInkStrokes(ctx, targetStrokes, false);
    return offscreen.toDataURL("image/png");
  }, []);

  const triggerOcr = useCallback(
    async (onlySelected = false) => {
      const cur = stateRef.current.sketch;
      const sel = stateRef.current.selectedIds;
      const list =
        onlySelected && sel.size > 0
          ? cur.strokes.filter((s) => sel.has(s.id))
          : cur.strokes;
      const png = renderStrokesToPng(list);
      if (!png) return;
      await onRunSketchOcr(png, true);
    },
    [onRunSketchOcr, renderStrokesToPng]
  );

  // Keep parent controller synced whenever this sketch is active
  const notifyActive = useCallback(() => {
    onActivate({
      sketchId: sketch.id,
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      strokeCount: sketch.strokes.length,
      undo: handleUndo,
      redo: handleRedo,
      runOcrToMarkdown: () => void triggerOcr(false),
    });
  }, [
    onActivate,
    sketch.id,
    sketch.strokes.length,
    undoStack.length,
    redoStack.length,
    handleUndo,
    handleRedo,
    triggerOcr,
  ]);

  useEffect(() => {
    if (isActive) notifyActive();
  }, [isActive, notifyActive]);

  /* ---------------------------------------------------------------------- */
  /* Native 240Hz Pointer & Multi-Touch Gesture Engine                      */
  /* ---------------------------------------------------------------------- */

  useEffect(() => {
    const canvas = wetCanvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const clearHoldTimer = () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    };

    const toVirtual = (clientX: number, clientY: number, pressure: number, isPen: boolean): InkPoint => {
      const rect = metricsRef.current.rect ?? canvas.getBoundingClientRect();
      const scale = rect.width / SKETCH_W;
      const x = Math.max(0, Math.min(SKETCH_W, (clientX - rect.left) / scale));
      const y = Math.max(0, (clientY - rect.top) / scale);
      const p = isPen ? (pressure > 0 ? pressure : 0.5) : 0.5;
      return { x, y, p };
    };

    const armHoldToSnap = (latestPt: InkPoint) => {
      clearHoldTimer();
      if (!stateRef.current.pencilSettings.holdToSnapShapes) return;
      if (shapeSnappedRef.current) return;
      holdAnchorRef.current = latestPt;
      holdTimerRef.current = window.setTimeout(() => {
        const active = activeStrokeRef.current;
        if (!active || active.points.length < 7) return;
        const snapped = recognizeShape(active.points);
        if (snapped) {
          activeStrokeRef.current = {
            ...active,
            points: snapped.points,
            simulatePressure: false,
          };
          predictedPointsRef.current = [];
          shapeSnappedRef.current = true;
          scheduleWetPaint();
          onGestureNotice(`Snapped to ${snapped.kind}`);
        }
      }, 420);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;

      const isPen = e.pointerType === "pen";
      if (isPen) {
        onDetectedApplePencil();
      }

      // Palm rejection: ignore finger/palm touches so 1-finger touch scrolls the Bear paper!
      if (!isPen && e.pointerType === "touch" && stateRef.current.palmRejection) {
        return;
      }

      // Ignore secondary pointers while a stroke is already in progress
      if (activePointerIdRef.current !== null) return;

      e.preventDefault();
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events
      }

      metricsRef.current.rect = container.getBoundingClientRect();
      metricsRef.current.scale = metricsRef.current.rect.width / SKETCH_W;
      activePointerIdRef.current = e.pointerId;
      hoverCursorRef.current = null;

      notifyActive();

      const pt = toVirtual(e.clientX, e.clientY, e.pressure, isPen);
      const { tool: curTool, color: curColor, strokeWidth: curWidth, sketch: sk, selectedIds: sel } =
        stateRef.current;

      // Clear selection if switching away from lasso
      if (curTool !== "lasso" && sel.size > 0) {
        setSelectedIds(new Set());
      }

      if (curTool === "eraser") {
        erasedIdsRef.current = new Set();
        eraserCursorRef.current = { x: pt.x, y: pt.y };
        let hitAny = false;
        for (const s of sk.strokes) {
          if (strokeHitTest(s, pt.x, pt.y, ERASER_RADIUS)) {
            erasedIdsRef.current.add(s.id);
            hitAny = true;
          }
        }
        if (hitAny) paintStaticLayer();
        scheduleWetPaint();
        return;
      }

      if (curTool === "lasso") {
        // Check if tapping inside current lasso bounding box -> drag selection!
        if (sel.size > 0) {
          const selStrokes = sk.strokes.filter((s) => sel.has(s.id));
          const box = unionBBox(selStrokes);
          if (
            box &&
            pt.x >= box.minX - 14 &&
            pt.x <= box.maxX + 14 &&
            pt.y >= box.minY - 14 &&
            pt.y <= box.maxY + 14
          ) {
            lassoDraggingRef.current = { startX: pt.x, startY: pt.y, dx: 0, dy: 0 };
            paintStaticLayer();
            scheduleWetPaint();
            return;
          }
        }
        setSelectedIds(new Set());
        lassoPolyRef.current = [pt];
        scheduleWetPaint();
        return;
      }

      // Drawing tool: pen | fineliner | highlighter
      const style = strokeStyleFor(curTool, curWidth);
      shapeSnappedRef.current = false;
      predictedPointsRef.current = [];
      activeStrokeRef.current = {
        id: newId("stk"),
        tool: curTool,
        color: curColor,
        width: style.width,
        opacity: style.opacity,
        points: [pt],
        simulatePressure: !isPen,
      };
      scheduleWetPaint();
    };

    const onPointerMove = (e: PointerEvent) => {
      const isPen = e.pointerType === "pen";

      // Apple Pencil hover preview (no contact yet)
      if (activePointerIdRef.current === null) {
        if (isPen && e.buttons === 0 && stateRef.current.pencilSettings.hoverPreview) {
          metricsRef.current.rect = container.getBoundingClientRect();
          const pt = toVirtual(e.clientX, e.clientY, 0.5, true);
          hoverCursorRef.current = { x: pt.x, y: pt.y };
          scheduleWetPaint();
        }
        return;
      }

      if (e.pointerId !== activePointerIdRef.current) return;
      e.preventDefault();

      const { tool: curTool, sketch: sk } = stateRef.current;

      // Read all 240Hz coalesced Apple Pencil samples
      const coalesced =
        typeof e.getCoalescedEvents === "function" && e.getCoalescedEvents().length > 0
          ? e.getCoalescedEvents()
          : [e];

      if (curTool === "eraser") {
        let newlyErased = false;
        for (const ev of coalesced) {
          const pt = toVirtual(ev.clientX, ev.clientY, ev.pressure, isPen);
          eraserCursorRef.current = { x: pt.x, y: pt.y };
          for (const s of sk.strokes) {
            if (!erasedIdsRef.current.has(s.id) && strokeHitTest(s, pt.x, pt.y, ERASER_RADIUS)) {
              erasedIdsRef.current.add(s.id);
              newlyErased = true;
            }
          }
        }
        if (newlyErased) paintStaticLayer();
        scheduleWetPaint();
        return;
      }

      if (curTool === "lasso") {
        const pt = toVirtual(e.clientX, e.clientY, e.pressure, isPen);
        if (lassoDraggingRef.current) {
          lassoDraggingRef.current.dx = pt.x - lassoDraggingRef.current.startX;
          lassoDraggingRef.current.dy = pt.y - lassoDraggingRef.current.startY;
        } else {
          lassoPolyRef.current.push(pt);
        }
        scheduleWetPaint();
        return;
      }

      const active = activeStrokeRef.current;
      if (!active) return;

      // If shape already snapped while holding, dragging endpoints adjusts line end or keeps snapped
      if (shapeSnappedRef.current) {
        const anchor = holdAnchorRef.current;
        const curPt = toVirtual(e.clientX, e.clientY, e.pressure, isPen);
        if (anchor && Math.hypot(curPt.x - anchor.x, curPt.y - anchor.y) > 18) {
          // If it's a snapped straight line, let the researcher rotate/stretch the endpoint live!
          const first = active.points[0];
          if (first && active.points.length >= 2) {
            active.points = [first, curPt];
            scheduleWetPaint();
          }
        }
        return;
      }

      for (const ev of coalesced) {
        const pt = toVirtual(ev.clientX, ev.clientY, ev.pressure, isPen);
        const pts = active.points;
        const last = pts[pts.length - 1];
        if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 0.75) continue;
        pts.push(pt);
      }

      // Read predicted events for zero-lag visual tip extension (never stored permanently)
      const predicted =
        isPen && typeof e.getPredictedEvents === "function" ? e.getPredictedEvents() : [];
      predictedPointsRef.current = predicted
        .slice(0, 2)
        .map((pev) => toVirtual(pev.clientX, pev.clientY, pev.pressure, true));

      const latest = active.points[active.points.length - 1];
      if (latest) {
        if (
          !holdAnchorRef.current ||
          Math.hypot(latest.x - holdAnchorRef.current.x, latest.y - holdAnchorRef.current.y) > 4.2
        ) {
          armHoldToSnap(latest);
        }
      }

      scheduleWetPaint();
    };

    const finishPointer = (e: PointerEvent) => {
      if (e.pointerId !== activePointerIdRef.current) return;
      activePointerIdRef.current = null;
      clearHoldTimer();
      predictedPointsRef.current = [];

      const { tool: curTool, sketch: sk, pencilSettings: pSettings, liveHeight: curH, selectedIds: sel } =
        stateRef.current;

      if (curTool === "eraser") {
        eraserCursorRef.current = null;
        if (erasedIdsRef.current.size > 0) {
          const toRemove = erasedIdsRef.current;
          erasedIdsRef.current = new Set();
          commitStrokes(sk.strokes.filter((s) => !toRemove.has(s.id)));
        } else {
          scheduleWetPaint();
        }
        return;
      }

      if (curTool === "lasso") {
        if (lassoDraggingRef.current) {
          const { dx, dy } = lassoDraggingRef.current;
          lassoDraggingRef.current = null;
          if (Math.hypot(dx, dy) > 1.5 && sel.size > 0) {
            const moved = sk.strokes.map((s) =>
              sel.has(s.id) ? translateStroke(s, dx, dy) : s
            );
            commitStrokes(moved);
          } else {
            paintStaticLayer();
            scheduleWetPaint();
          }
          return;
        }
        const poly = lassoPolyRef.current;
        lassoPolyRef.current = [];
        if (poly.length >= 4) {
          const hits = strokesInLasso(sk.strokes, poly);
          setSelectedIds(hits);
        }
        scheduleWetPaint();
        return;
      }

      const completed = activeStrokeRef.current;
      activeStrokeRef.current = null;
      if (!completed || completed.points.length === 0) {
        scheduleWetPaint();
        return;
      }

      // Check Apple Pencil scratch-out erase gesture!
      if (
        pSettings.scratchToErase &&
        !shapeSnappedRef.current &&
        (completed.tool === "pen" || completed.tool === "fineliner") &&
        sk.strokes.length > 0
      ) {
        const scratched = detectScratchOut(completed.points, sk.strokes);
        if (scratched && scratched.size > 0) {
          shapeSnappedRef.current = false;
          commitStrokes(sk.strokes.filter((s) => !scratched.has(s.id)));
          onGestureNotice(
            `Scratched out ${scratched.size} stroke${scratched.size > 1 ? "s" : ""}`
          );
          scheduleWetPaint();
          return;
        }
      }

      shapeSnappedRef.current = false;

      // Auto-expand inline sketch canvas downward like Bear if drawing near bottom edge!
      let maxY = 0;
      for (const p of completed.points) {
        if (p.y > maxY) maxY = p.y;
      }
      let nextH: number | undefined;
      if (maxY > curH - 42) {
        nextH = Math.min(1800, Math.round(Math.max(curH + 140, maxY + 110)));
        setLiveHeight(nextH);
      }

      commitStrokes([...sk.strokes, completed], nextH);
      scheduleWetPaint();
    };

    const onPointerLeave = () => {
      if (hoverCursorRef.current) {
        hoverCursorRef.current = null;
        scheduleWetPaint();
      }
    };

    // Multi-touch 2-finger tap (Undo) & 3-finger tap (Redo) gesture recognizer
    let touchGesture: {
      maxTouches: number;
      startTime: number;
      moved: boolean;
      origins: Array<{ x: number; y: number }>;
    } | null = null;

    const onTouchStart = (e: TouchEvent) => {
      if (!stateRef.current.pencilSettings.twoFingerUndo) return;
      if (activePointerIdRef.current !== null) {
        touchGesture = null;
        return;
      }
      const count = e.touches.length;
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
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!touchGesture) return;
      for (let i = 0; i < e.touches.length; i++) {
        const orig = touchGesture.origins[i];
        if (
          orig &&
          Math.hypot(e.touches[i].clientX - orig.x, e.touches[i].clientY - orig.y) > 18
        ) {
          touchGesture.moved = true;
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!touchGesture || e.touches.length > 0) return;
      const elapsed = performance.now() - touchGesture.startTime;
      const { maxTouches, moved } = touchGesture;
      touchGesture = null;

      if (!moved && elapsed < 300) {
        if (maxTouches === 2) {
          e.preventDefault();
          handleUndo();
          onGestureNotice("2-Finger Undo");
        } else if (maxTouches === 3) {
          e.preventDefault();
          handleRedo();
          onGestureNotice("3-Finger Redo");
        }
      }
    };

    canvas.addEventListener("pointerdown", onPointerDown, { passive: false });
    canvas.addEventListener("pointermove", onPointerMove, { passive: false });
    canvas.addEventListener("pointerup", finishPointer);
    canvas.addEventListener("pointercancel", finishPointer);
    canvas.addEventListener("pointerleave", onPointerLeave);

    container.addEventListener("touchstart", onTouchStart, { passive: true });
    container.addEventListener("touchmove", onTouchMove, { passive: true });
    container.addEventListener("touchend", onTouchEnd, { passive: false });

    return () => {
      clearHoldTimer();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", finishPointer);
      canvas.removeEventListener("pointercancel", finishPointer);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      container.removeEventListener("touchstart", onTouchStart);
      container.removeEventListener("touchmove", onTouchMove);
      container.removeEventListener("touchend", onTouchEnd);
    };
  }, [
    commitStrokes,
    handleRedo,
    handleUndo,
    notifyActive,
    onDetectedApplePencil,
    onGestureNotice,
    paintStaticLayer,
    scheduleWetPaint,
  ]);

  /* ---------------------------------------------------------------------- */
  /* Bottom Resize Handle (Bear-style expandable inline canvas)             */
  /* ---------------------------------------------------------------------- */

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const startY = e.clientY;
    const startH = liveHeight;
    const scale = metricsRef.current.scale || 1;
    const box = unionBBox(sketch.strokes);
    const minH = Math.max(150, box ? Math.ceil(box.maxY + 28) : 150);

    const onMove = (ev: PointerEvent) => {
      const deltaVirtual = (ev.clientY - startY) / scale;
      const next = Math.max(minH, Math.min(1800, Math.round(startH + deltaVirtual)));
      setLiveHeight(next);
    };

    const onUp = (ev: PointerEvent) => {
      const deltaVirtual = (ev.clientY - startY) / scale;
      const finalH = Math.max(minH, Math.min(1800, Math.round(startH + deltaVirtual)));
      setLiveHeight(finalH);
      onChangeSketch({ ...stateRef.current.sketch, height: finalH });
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
    };

    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  };

  /* ---------------------------------------------------------------------- */
  /* Lasso Selection Actions                                                */
  /* ---------------------------------------------------------------------- */

  const selectedBox: BBox | null =
    selectedIds.size > 0
      ? unionBBox(sketch.strokes.filter((s) => selectedIds.has(s.id)))
      : null;

  const duplicateSelection = () => {
    const copies: InkStroke[] = [];
    const nextIds = new Set<string>();
    for (const s of sketch.strokes) {
      if (!selectedIds.has(s.id)) continue;
      const id = newId("stk");
      nextIds.add(id);
      copies.push({
        ...translateStroke(s, 22, 22),
        id,
      });
    }
    if (copies.length > 0) {
      commitStrokes([...sketch.strokes, ...copies]);
      setSelectedIds(nextIds);
    }
  };

  const recolorSelection = (hex: string) => {
    commitStrokes(
      sketch.strokes.map((s) => (selectedIds.has(s.id) ? { ...s, color: hex } : s))
    );
  };

  const deleteSelection = () => {
    commitStrokes(sketch.strokes.filter((s) => !selectedIds.has(s.id)));
    setSelectedIds(new Set());
  };

  return (
    <div
      onClick={() => notifyActive()}
      className={`group/sketch relative my-3 rounded-xl transition-all ${
        isActive
          ? "ring-1 ring-[#254EDB]/45 dark:ring-[#60A5FA]/45"
          : "hover:ring-1 hover:ring-slate-300/70 dark:hover:ring-slate-700/70"
      }`}
    >
      {/* Subtle Bear-style Sketch Header Pills (appear on active or hover) */}
      <div
        className={`absolute top-2 right-2 z-20 flex items-center gap-1 px-1.5 py-1 rounded-lg bg-white/90 dark:bg-[#181D27]/90 backdrop-blur-sm border border-slate-200/80 dark:border-slate-700/80 shadow-xs transition-opacity ${
          isActive || sketch.strokes.length > 0
            ? "opacity-100"
            : "opacity-0 group-hover/sketch:opacity-100"
        }`}
      >
        {sketch.strokes.length > 0 && (
          <button
            type="button"
            disabled={isOcrRunning}
            onClick={(e) => {
              e.stopPropagation();
              void triggerOcr(false);
            }}
            title="Transcribe sketch handwriting & equations to LaTeX Markdown below"
            className="px-2 py-1 rounded-md text-[11px] font-medium text-[#254EDB] dark:text-[#60A5FA] hover:bg-blue-50 dark:hover:bg-blue-950/40 flex items-center gap-1"
          >
            {isOcrRunning ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <ScanText className="w-3 h-3" />
            )}
            <span>Ink → LaTeX</span>
          </button>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDeleteSketch();
          }}
          title="Remove inline sketch block"
          className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Floating Lasso Action Bar */}
      {selectedBox && selectedIds.size > 0 && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute left-3 top-2 z-20 flex items-center gap-1.5 px-2 py-1 rounded-xl bg-white/95 dark:bg-[#181D27]/95 backdrop-blur-md border border-violet-300 dark:border-violet-800 shadow-md"
        >
          <span className="text-[11px] font-semibold text-violet-700 dark:text-violet-300 px-1">
            {selectedIds.size} selected
          </span>
          <div className="flex items-center gap-1 px-1 border-l border-slate-200 dark:border-slate-700">
            {INK_COLORS.slice(0, 5).map((c) => (
              <button
                key={c.value}
                type="button"
                title={`Recolor ${c.label}`}
                onClick={() => recolorSelection(c.value)}
                className="w-4 h-4 rounded-full border border-slate-300"
                style={{ backgroundColor: c.value }}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={duplicateSelection}
            title="Duplicate selected strokes"
            className="p-1 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={isOcrRunning}
            onClick={() => void triggerOcr(true)}
            title="Convert selected strokes to LaTeX / Markdown"
            className="px-1.5 py-0.5 rounded-md text-[11px] font-medium text-[#254EDB] dark:text-[#60A5FA] hover:bg-blue-50 dark:hover:bg-blue-950/40"
          >
            → LaTeX
          </button>
          <button
            type="button"
            onClick={deleteSelection}
            title="Delete selected strokes"
            className="p-1 rounded-md text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Dual-Layer Drawing Surface (Transparent over unified paper lines/grid!) */}
      <div
        ref={containerRef}
        className="relative w-full overflow-hidden rounded-t-xl"
        style={{
          aspectRatio: `${SKETCH_W} / ${liveHeight}`,
        }}
      >
        {sketch.strokes.length === 0 && (
          <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
            <span className="text-xs text-slate-400/80 dark:text-slate-500 select-none">
              Sketch equations or diagrams directly on this paper with Apple Pencil…
            </span>
          </div>
        )}

        {/* Layer 1: Cached Committed Strokes */}
        <canvas
          ref={staticCanvasRef}
          className="absolute inset-0 w-full h-full pointer-events-none block"
        />

        {/* Layer 2: Zero-Lag Wet Ink, Predicted Tip & Hover Preview */}
        <canvas
          ref={wetCanvasRef}
          className={`absolute inset-0 w-full h-full block cursor-crosshair select-none ${
            palmRejection ? "touch-pan-y" : "ink-surface"
          }`}
          style={{ WebkitTouchCallout: "none" }}
        />
      </div>

      {/* Bear-style Expandable Bottom Height Drag Handle */}
      <div
        onPointerDown={handleResizePointerDown}
        title="Drag to add or trim sketch paper space"
        className="h-6 flex items-center justify-center cursor-ns-resize touch-none rounded-b-xl border-t border-dashed border-slate-300/60 dark:border-slate-700/60 hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.03] transition-colors"
      >
        <GripHorizontal className="w-4 h-3.5 text-slate-400/70" />
      </div>
    </div>
  );
};
