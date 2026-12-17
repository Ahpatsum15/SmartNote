import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Copy,
  GripHorizontal,
  Loader2,
  Plus,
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
  const lastPenTimeRef = useRef<number>(0);
  const penUnlockTimerRef = useRef<number | null>(null);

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

  // Keep parent callback props in a ref so inline arrow handlers passed by BearNoteEditor
  // never invalidate handleUndo/handleRedo/notifyActive and trigger an infinite update loop.
  const callbacksRef = useRef({
    onActivate,
    onChangeSketch,
    onRunSketchOcr,
  });
  callbacksRef.current = {
    onActivate,
    onChangeSketch,
    onRunSketchOcr,
  };

  const commitStrokes = useCallback((nextStrokes: InkStroke[], nextHeight?: number) => {
    const cur = stateRef.current.sketch;
    setUndoStack((u) => [...u.slice(-29), cur.strokes]);
    setRedoStack([]);
    callbacksRef.current.onChangeSketch({
      ...cur,
      height: nextHeight ?? stateRef.current.liveHeight,
      strokes: nextStrokes,
    });
  }, []);

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const prev = u[u.length - 1];
      const cur = stateRef.current.sketch;
      setRedoStack((r) => [...r, cur.strokes]);
      setSelectedIds(new Set());
      callbacksRef.current.onChangeSketch({ ...cur, strokes: prev });
      return u.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      const cur = stateRef.current.sketch;
      setUndoStack((u) => [...u, cur.strokes]);
      setSelectedIds(new Set());
      callbacksRef.current.onChangeSketch({ ...cur, strokes: next });
      return r.slice(0, -1);
    });
  }, []);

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
      await callbacksRef.current.onRunSketchOcr(png, true);
    },
    [renderStrokesToPng]
  );

  const runOcrToMarkdown = useCallback(() => {
    void triggerOcr(false);
  }, [triggerOcr]);

  const canUndo = undoStack.length > 0;
  const canRedo = redoStack.length > 0;
  const strokeCount = sketch.strokes.length;

  // Keep parent controller synced whenever this sketch is active
  const notifyActive = useCallback(() => {
    callbacksRef.current.onActivate({
      sketchId: sketch.id,
      canUndo,
      canRedo,
      strokeCount,
      undo: handleUndo,
      redo: handleRedo,
      runOcrToMarkdown,
    });
  }, [sketch.id, canUndo, canRedo, strokeCount, handleUndo, handleRedo, runOcrToMarkdown]);

  useEffect(() => {
    if (isActive) notifyActive();
  }, [isActive, notifyActive]);

  // Keep latest callbacks in a ref so the 240Hz native pointer/touch listeners bind ONCE
  // on mount and NEVER tear down / re-bind between consecutive Apple Pencil strokes.
  const actionsRef = useRef({
    commitStrokes,
    handleUndo,
    handleRedo,
    notifyActive,
    onDetectedApplePencil,
    onGestureNotice,
    paintStaticLayer,
    scheduleWetPaint,
  });
  actionsRef.current = {
    commitStrokes,
    handleUndo,
    handleRedo,
    notifyActive,
    onDetectedApplePencil,
    onGestureNotice,
    paintStaticLayer,
    scheduleWetPaint,
  };

  /* ---------------------------------------------------------------------- */
  /* Native 240Hz Pointer & Multi-Touch Gesture Engine                      */
  /* ---------------------------------------------------------------------- */

  useEffect(() => {
    const canvas = wetCanvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const findScrollParent = (el: HTMLElement | null): HTMLElement | null => {
      let cur = el?.parentElement ?? null;
      while (cur) {
        const style = window.getComputedStyle(cur);
        if (/(auto|scroll)/.test(style.overflowY) && cur.scrollHeight > cur.clientHeight) {
          return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    };

    const lockDocumentSelection = () => {
      lastPenTimeRef.current = performance.now();
      if (penUnlockTimerRef.current !== null) {
        window.clearTimeout(penUnlockTimerRef.current);
        penUnlockTimerRef.current = null;
      }
      document.documentElement.classList.add("is-pen-active");
      const activeEl = document.activeElement;
      if (
        activeEl &&
        activeEl.tagName !== "INPUT" &&
        activeEl.tagName !== "TEXTAREA"
      ) {
        window.getSelection()?.removeAllRanges();
      } else if (!activeEl || activeEl === document.body) {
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
          actionsRef.current.onGestureNotice(`Snapped to ${snapped.kind}`);
        }
      }, 560);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;

      const isPen = e.pointerType === "pen";
      if (isPen) {
        lockDocumentSelection();
        actionsRef.current.onDetectedApplePencil();
      }

      // Palm rejection: ignore finger/palm touches on pointer track (handled safely by touch engine)
      if (!isPen && e.pointerType === "touch" && stateRef.current.palmRejection) {
        if (
          activePointerIdRef.current !== null ||
          performance.now() - lastPenTimeRef.current < 850
        ) {
          e.preventDefault();
        }
        return;
      }

      // If an orphaned pointer was stuck without pointerup, recover cleanly when Apple Pencil touches down
      if (activePointerIdRef.current !== null && activePointerIdRef.current !== e.pointerId) {
        if (!isPen) {
          e.preventDefault();
          return;
        }
        // Commit any previous half-finished pen stroke rather than dropping the new stroke!
        if (activeStrokeRef.current && activeStrokeRef.current.points.length > 0) {
          const prevCompleted = activeStrokeRef.current;
          activeStrokeRef.current = null;
          actionsRef.current.commitStrokes([...stateRef.current.sketch.strokes, prevCompleted]);
        }
        activePointerIdRef.current = null;
      }

      e.preventDefault();
      e.stopPropagation();
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events
      }

      metricsRef.current.rect = container.getBoundingClientRect();
      metricsRef.current.scale = metricsRef.current.rect.width / SKETCH_W;
      activePointerIdRef.current = e.pointerId;
      hoverCursorRef.current = null;

      actionsRef.current.notifyActive();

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
        if (hitAny) actionsRef.current.paintStaticLayer();
        actionsRef.current.scheduleWetPaint();
        return;
      }

      if (curTool === "lasso") {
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
            actionsRef.current.paintStaticLayer();
            actionsRef.current.scheduleWetPaint();
            return;
          }
        }
        setSelectedIds(new Set());
        lassoPolyRef.current = [pt];
        actionsRef.current.scheduleWetPaint();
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
      actionsRef.current.scheduleWetPaint();
    };

    const onPointerMove = (e: PointerEvent) => {
      const isPen = e.pointerType === "pen";
      if (isPen) {
        lastPenTimeRef.current = performance.now();
      }

      // Apple Pencil hover preview (no contact yet)
      if (activePointerIdRef.current === null) {
        if (isPen && e.buttons === 0 && stateRef.current.pencilSettings.hoverPreview) {
          metricsRef.current.rect = container.getBoundingClientRect();
          const pt = toVirtual(e.clientX, e.clientY, 0.5, true);
          hoverCursorRef.current = { x: pt.x, y: pt.y };
          actionsRef.current.scheduleWetPaint();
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
        if (newlyErased) actionsRef.current.paintStaticLayer();
        actionsRef.current.scheduleWetPaint();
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
        actionsRef.current.scheduleWetPaint();
        return;
      }

      const active = activeStrokeRef.current;
      if (!active) return;

      // If shape already snapped while holding, dragging endpoints adjusts straight line end
      if (shapeSnappedRef.current) {
        const anchor = holdAnchorRef.current;
        const curPt = toVirtual(e.clientX, e.clientY, e.pressure, isPen);
        if (anchor && Math.hypot(curPt.x - anchor.x, curPt.y - anchor.y) > 18) {
          const first = active.points[0];
          if (first && active.points.length >= 2) {
            active.points = [first, curPt];
            actionsRef.current.scheduleWetPaint();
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
          Math.hypot(latest.x - holdAnchorRef.current.x, latest.y - holdAnchorRef.current.y) > 3.6
        ) {
          armHoldToSnap(latest);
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
        if (canvas.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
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
          actionsRef.current.commitStrokes(sk.strokes.filter((s) => !toRemove.has(s.id)));
        } else {
          actionsRef.current.scheduleWetPaint();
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
            actionsRef.current.commitStrokes(moved);
          } else {
            actionsRef.current.paintStaticLayer();
            actionsRef.current.scheduleWetPaint();
          }
          return;
        }
        const poly = lassoPolyRef.current;
        lassoPolyRef.current = [];
        if (poly.length >= 4) {
          const hits = strokesInLasso(sk.strokes, poly);
          setSelectedIds(hits);
        }
        actionsRef.current.scheduleWetPaint();
        return;
      }

      const completed = activeStrokeRef.current;
      activeStrokeRef.current = null;
      if (!completed || completed.points.length === 0) {
        actionsRef.current.scheduleWetPaint();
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
          actionsRef.current.commitStrokes(sk.strokes.filter((s) => !scratched.has(s.id)));
          actionsRef.current.onGestureNotice(
            `Scratched out ${scratched.size} stroke${scratched.size > 1 ? "s" : ""}`
          );
          actionsRef.current.scheduleWetPaint();
          return;
        }
      }

      shapeSnappedRef.current = false;

      // Auto-expand inline sketch canvas downward cleanly on pointerup (no CSS animation thrash!)
      let maxY = 0;
      for (const p of completed.points) {
        if (p.y > maxY) maxY = p.y;
      }
      let nextH: number | undefined;
      if (maxY > curH - 36) {
        nextH = Math.min(2200, Math.round(Math.max(curH + 180, maxY + 145)));
        setLiveHeight(nextH);
      }

      actionsRef.current.commitStrokes([...sk.strokes, completed], nextH);
      actionsRef.current.scheduleWetPaint();
    };

    const onPointerLeave = () => {
      if (hoverCursorRef.current) {
        hoverCursorRef.current = null;
        actionsRef.current.scheduleWetPaint();
      }
    };

    // Multi-touch 2-finger Undo / 3-finger Redo + Palm-safe 1-finger scroll engine
    let touchGesture: {
      maxTouches: number;
      startTime: number;
      moved: boolean;
      origins: Array<{ x: number; y: number }>;
    } | null = null;

    let fingerScroll: {
      scrollEl: HTMLElement;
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
      // 1. If iPadOS WebKit reports an Apple Pencil stylus touch, prevent native scroll/selection immediately!
      if (hasStylusTouch(e.changedTouches) || hasStylusTouch(e.touches)) {
        lockDocumentSelection();
        fingerScroll = null;
        touchGesture = null;
        if (e.cancelable) e.preventDefault();
        return;
      }

      // 2. If Apple Pencil is currently drawing OR just lifted (<850ms ago), this touch is a resting palm!
      // Block it completely so it cannot trigger scroll jumps or native "Select All Sections"!
      const penRecentlyActive =
        activePointerIdRef.current !== null ||
        performance.now() - lastPenTimeRef.current < 850;

      if (penRecentlyActive) {
        fingerScroll = null;
        touchGesture = null;
        if (e.cancelable) e.preventDefault();
        return;
      }

      const count = e.touches.length;

      // 3. Deliberate 1-finger scroll over canvas when Palm Rejection ("Pencil Only") is ON
      if (stateRef.current.palmRejection && count === 1) {
        const scrollEl = findScrollParent(container);
        if (scrollEl) {
          fingerScroll = { scrollEl, lastY: e.touches[0].clientY };
        }
      } else {
        fingerScroll = null;
      }

      // 4. 2-finger Undo / 3-finger Redo tap tracking
      if (stateRef.current.pencilSettings.twoFingerUndo) {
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
      if (hasStylusTouch(e.touches) || activePointerIdRef.current !== null) {
        fingerScroll = null;
        if (e.cancelable) e.preventDefault();
        return;
      }

      if (performance.now() - lastPenTimeRef.current < 850) {
        if (e.cancelable) e.preventDefault();
        return;
      }

      // Smooth manual 1-finger scroll while keeping `touch-action: none` permanently on the canvas!
      if (fingerScroll && e.touches.length === 1 && stateRef.current.palmRejection) {
        const curY = e.touches[0].clientY;
        const dy = fingerScroll.lastY - curY;
        fingerScroll.lastY = curY;
        fingerScroll.scrollEl.scrollTop += dy;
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
        fingerScroll = null;
      }
      if (!touchGesture || e.touches.length > 0) return;
      const elapsed = performance.now() - touchGesture.startTime;
      const { maxTouches, moved } = touchGesture;
      touchGesture = null;

      if (!moved && elapsed < 300) {
        if (maxTouches === 2) {
          if (e.cancelable) e.preventDefault();
          actionsRef.current.handleUndo();
          actionsRef.current.onGestureNotice("2-Finger Undo");
        } else if (maxTouches === 3) {
          if (e.cancelable) e.preventDefault();
          actionsRef.current.handleRedo();
          actionsRef.current.onGestureNotice("3-Finger Redo");
        }
      }
    };

    const blockSelection = (e: Event) => {
      e.preventDefault();
    };

    canvas.addEventListener("pointerdown", onPointerDown, { passive: false });
    canvas.addEventListener("pointermove", onPointerMove, { passive: false });
    canvas.addEventListener("pointerup", finishPointer);
    canvas.addEventListener("pointercancel", finishPointer);
    canvas.addEventListener("pointerleave", onPointerLeave);
    canvas.addEventListener("selectstart", blockSelection);

    canvas.addEventListener("touchstart", onTouchStart, { passive: false });
    canvas.addEventListener("touchmove", onTouchMove, { passive: false });
    canvas.addEventListener("touchend", onTouchEnd, { passive: false });

    return () => {
      clearHoldTimer();
      if (penUnlockTimerRef.current !== null) {
        window.clearTimeout(penUnlockTimerRef.current);
      }
      document.documentElement.classList.remove("is-pen-active");
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", finishPointer);
      canvas.removeEventListener("pointercancel", finishPointer);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("selectstart", blockSelection);
      canvas.removeEventListener("touchstart", onTouchStart);
      canvas.removeEventListener("touchmove", onTouchMove);
      canvas.removeEventListener("touchend", onTouchEnd);
    };
  }, []);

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

  const expandPaperQuick = (e: React.MouseEvent) => {
    e.stopPropagation();
    const next = Math.min(2200, liveHeight + 180);
    setLiveHeight(next);
    onChangeSketch({ ...stateRef.current.sketch, height: next });
  };

  return (
    <div
      onClick={() => notifyActive()}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      className={`group/sketch relative my-3 rounded-xl select-none transition-shadow ${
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
          className="absolute inset-0 w-full h-full block cursor-crosshair select-none ink-surface"
          style={{ WebkitTouchCallout: "none", WebkitUserSelect: "none" }}
        />
      </div>

      {/* Bear-style Expandable Bottom Height Drag Handle + 1-Tap Add Space */}
      <div
        onPointerDown={handleResizePointerDown}
        title="Drag to add or trim sketch paper space"
        className="relative h-7 flex items-center justify-center cursor-ns-resize touch-none select-none rounded-b-xl border-t border-dashed border-slate-300/60 dark:border-slate-700/60 hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.03] transition-colors"
      >
        <GripHorizontal className="w-4 h-3.5 text-slate-400/70" />
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={expandPaperQuick}
          title="Add more sketch paper space below"
          className="absolute right-2.5 px-2 py-0.5 rounded-md text-[10.5px] font-medium text-slate-500 dark:text-slate-400 hover:text-[#254EDB] dark:hover:text-[#60A5FA] hover:bg-blue-500/10 flex items-center gap-0.5 transition-colors"
        >
          <Plus className="w-3 h-3" />
          <span>Space</span>
        </button>
      </div>
    </div>
  );
};
