import { getStroke } from "perfect-freehand";
import type { InkPoint, InkStroke, InkTool } from "../types/vault";

/** Virtual width of every inline sketch block. Heights are free. */
export const SKETCH_W = 1000;

export const newId = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/* ------------------------------------------------------------------------ */
/* Colour handling                                                          */
/* ------------------------------------------------------------------------ */

function luminance(hex: string): number {
  const c = hex.replace("#", "");
  if (c.length !== 6) return 0.5;
  const r = parseInt(c.slice(0, 2), 16) / 255;
  const g = parseInt(c.slice(2, 4), 16) / 255;
  const b = parseInt(c.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * "Smart ink": near-black ink is shown as near-white on dark paper (and
 * vice-versa) at render time, so switching paper tint never makes ink
 * invisible and never rewrites the stored colour.
 */
export function adaptInkColor(hex: string, darkPaper: boolean): string {
  const l = luminance(hex);
  if (darkPaper && l < 0.22) return "#E8EDF5";
  if (!darkPaper && l > 0.9) return "#1E293B";
  return hex;
}

/* ------------------------------------------------------------------------ */
/* Rendering                                                                */
/* ------------------------------------------------------------------------ */

type FreehandOpts = Parameters<typeof getStroke>[1];

function freehandOptions(stroke: InkStroke, last: boolean): FreehandOpts {
  const sim = !!stroke.simulatePressure;
  if (stroke.tool === "fineliner") {
    return {
      size: stroke.width,
      thinning: 0.08,
      smoothing: 0.5,
      // Low streamline = ink stays glued to the pencil tip (less visual lag).
      streamline: 0.22,
      simulatePressure: false,
      last,
    };
  }
  return {
    size: stroke.width * 1.7,
    thinning: sim ? 0.45 : 0.62,
    smoothing: 0.55,
    streamline: 0.25,
    simulatePressure: sim,
    easing: (t: number) => Math.sin((t * Math.PI) / 2),
    start: { taper: 0, cap: true },
    end: { taper: last ? 0 : 0, cap: true },
    last,
  };
}

function toFreehandInput(points: InkPoint[]): number[][] {
  const out = new Array(points.length);
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    out[i] = [p.x, p.y, p.p];
  }
  return out;
}

function outlineToPath(outline: number[][]): Path2D {
  const path = new Path2D();
  const len = outline.length;
  if (len === 0) return path;
  if (len < 4) {
    path.moveTo(outline[0][0], outline[0][1]);
    for (let i = 1; i < len; i++) path.lineTo(outline[i][0], outline[i][1]);
    path.closePath();
    return path;
  }
  path.moveTo(outline[0][0], outline[0][1]);
  for (let i = 1; i < len - 1; i++) {
    const a = outline[i];
    const b = outline[i + 1];
    path.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  }
  path.closePath();
  return path;
}

function centerlinePath(points: InkPoint[]): Path2D {
  const path = new Path2D();
  if (points.length === 0) return path;
  path.moveTo(points[0].x, points[0].y);
  if (points.length === 1) {
    path.lineTo(points[0].x + 0.01, points[0].y);
    return path;
  }
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    path.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
  }
  const lastPt = points[points.length - 1];
  path.lineTo(lastPt.x, lastPt.y);
  return path;
}

/** Committed strokes are immutable, so their geometry can be cached forever. */
const pathCache = new WeakMap<InkStroke, Path2D>();

function strokePath(stroke: InkStroke, live: boolean): Path2D {
  if (!live) {
    const cached = pathCache.get(stroke);
    if (cached) return cached;
  }
  const path =
    stroke.tool === "highlighter"
      ? centerlinePath(stroke.points)
      : outlineToPath(getStroke(toFreehandInput(stroke.points), freehandOptions(stroke, !live)));
  if (!live) pathCache.set(stroke, path);
  return path;
}

export function drawInkStroke(
  ctx: CanvasRenderingContext2D,
  stroke: InkStroke,
  darkPaper: boolean,
  live = false
) {
  if (stroke.points.length === 0) return;
  const color = adaptInkColor(stroke.color, darkPaper);
  const path = strokePath(stroke, live);
  if (stroke.tool === "highlighter") {
    ctx.save();
    ctx.globalAlpha = stroke.opacity;
    ctx.globalCompositeOperation = darkPaper ? "screen" : "multiply";
    ctx.strokeStyle = color;
    ctx.lineWidth = stroke.width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke(path);
    ctx.restore();
    return;
  }
  ctx.fillStyle = color;
  ctx.globalAlpha = stroke.opacity;
  ctx.fill(path);
  ctx.globalAlpha = 1;
}

/** Draws highlighters first so they sit *under* the ink, like real paper. */
export function drawInkStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: InkStroke[],
  darkPaper: boolean,
  hidden?: Set<string>
) {
  for (const s of strokes) {
    if (s.tool === "highlighter" && !hidden?.has(s.id)) drawInkStroke(ctx, s, darkPaper);
  }
  for (const s of strokes) {
    if (s.tool !== "highlighter" && !hidden?.has(s.id)) drawInkStroke(ctx, s, darkPaper);
  }
}

/* ------------------------------------------------------------------------ */
/* Geometry                                                                 */
/* ------------------------------------------------------------------------ */

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const bboxCache = new WeakMap<InkStroke, BBox>();

export function strokeBBox(stroke: InkStroke): BBox {
  const cached = bboxCache.get(stroke);
  if (cached) return cached;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const p of stroke.points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const pad = stroke.width;
  const box = { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
  bboxCache.set(stroke, box);
  return box;
}

export function unionBBox(strokes: InkStroke[]): BBox | null {
  if (strokes.length === 0) return null;
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const s of strokes) {
    const sb = strokeBBox(s);
    b.minX = Math.min(b.minX, sb.minX);
    b.minY = Math.min(b.minY, sb.minY);
    b.maxX = Math.max(b.maxX, sb.maxX);
    b.maxY = Math.max(b.maxY, sb.maxY);
  }
  return b;
}

function distToSegmentSq(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx - px;
  const cy = ay + t * dy - py;
  return cx * cx + cy * cy;
}

/** Hit-test against stroke *segments* (not just sample points) so fast strokes can't slip past the eraser. */
export function strokeHitTest(stroke: InkStroke, x: number, y: number, radius: number): boolean {
  const b = strokeBBox(stroke);
  if (x < b.minX - radius || x > b.maxX + radius || y < b.minY - radius || y > b.maxY + radius) {
    return false;
  }
  const r = radius + stroke.width / 2;
  const r2 = r * r;
  const pts = stroke.points;
  if (pts.length === 1) {
    const dx = pts[0].x - x;
    const dy = pts[0].y - y;
    return dx * dx + dy * dy <= r2;
  }
  for (let i = 1; i < pts.length; i++) {
    if (distToSegmentSq(x, y, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y) <= r2) return true;
  }
  return false;
}

export function pointInPolygon(x: number, y: number, poly: InkPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x,
      yi = poly[i].y,
      xj = poly[j].x,
      yj = poly[j].y;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi) inside = !inside;
  }
  return inside;
}

/** Strokes with at least ~55% of their points inside the lasso polygon. */
export function strokesInLasso(strokes: InkStroke[], lasso: InkPoint[]): Set<string> {
  const ids = new Set<string>();
  if (lasso.length < 3) return ids;
  for (const s of strokes) {
    const step = Math.max(1, Math.floor(s.points.length / 24));
    let inside = 0;
    let total = 0;
    for (let i = 0; i < s.points.length; i += step) {
      total++;
      if (pointInPolygon(s.points[i].x, s.points[i].y, lasso)) inside++;
    }
    if (total > 0 && inside / total >= 0.55) ids.add(s.id);
  }
  return ids;
}

export function translateStroke(stroke: InkStroke, dx: number, dy: number): InkStroke {
  return {
    ...stroke,
    points: stroke.points.map((p) => ({ x: p.x + dx, y: p.y + dy, p: p.p })),
  };
}

function segmentsIntersect(a: InkPoint, b: InkPoint, c: InkPoint, d: InkPoint): boolean {
  const d1 = (d.x - c.x) * (a.y - c.y) - (d.y - c.y) * (a.x - c.x);
  const d2 = (d.x - c.x) * (b.y - c.y) - (d.y - c.y) * (b.x - c.x);
  const d3 = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d4 = (b.x - a.x) * (d.y - a.y) - (b.y - a.y) * (d.x - a.x);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

function pathLength(points: InkPoint[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return len;
}

/* ------------------------------------------------------------------------ */
/* Gesture: scratch-out to erase                                            */
/* ------------------------------------------------------------------------ */

/**
 * Detects a fast zig-zag "scratch-out" (like iPadOS Scribble) and returns the
 * ids of strokes it scribbled over. Returns null when the stroke is not a
 * scratch-out or does not cover any ink (so shading is never eaten).
 */
export function detectScratchOut(points: InkPoint[], strokes: InkStroke[]): Set<string> | null {
  if (points.length < 10) return null;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const diag = Math.hypot(w, h);
  if (diag < 26 || diag > 520) return null;
  const len = pathLength(points);
  if (len / diag < 3.4) return null;

  // Count direction reversals along the dominant axis (with hysteresis).
  const horizontal = w >= h;
  let reversals = 0;
  let dir = 0;
  let anchor = horizontal ? points[0].x : points[0].y;
  const hysteresis = Math.max(5, (horizontal ? w : h) * 0.22);
  for (const p of points) {
    const v = horizontal ? p.x : p.y;
    const delta = v - anchor;
    if (Math.abs(delta) < hysteresis) continue;
    const nd = Math.sign(delta);
    if (dir !== 0 && nd !== dir) reversals++;
    dir = nd;
    anchor = v;
  }
  if (reversals < 5) return null;

  const scribbleBox = { minX, minY, maxX, maxY };
  const hits = new Set<string>();
  for (const s of strokes) {
    const b = strokeBBox(s);
    if (b.maxX < scribbleBox.minX || b.minX > scribbleBox.maxX) continue;
    if (b.maxY < scribbleBox.minY || b.minY > scribbleBox.maxY) continue;
    // Either most of the stroke lies under the scribble, or the scribble crosses it.
    let inside = 0;
    for (const p of s.points) {
      if (p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY) inside++;
    }
    if (inside / s.points.length >= 0.6) {
      hits.add(s.id);
      continue;
    }
    let crossed = false;
    for (let i = 1; i < points.length && !crossed; i++) {
      for (let j = 1; j < s.points.length; j++) {
        if (segmentsIntersect(points[i - 1], points[i], s.points[j - 1], s.points[j])) {
          crossed = true;
          break;
        }
      }
    }
    if (crossed && inside / s.points.length >= 0.25) hits.add(s.id);
  }
  return hits.size > 0 ? hits : null;
}

/* ------------------------------------------------------------------------ */
/* Gesture: draw-and-hold shape snapping                                    */
/* ------------------------------------------------------------------------ */

function densify(vertices: { x: number; y: number }[], pressure: number, closed: boolean): InkPoint[] {
  const out: InkPoint[] = [];
  const verts = closed ? [...vertices, vertices[0]] : vertices;
  for (let i = 1; i < verts.length; i++) {
    const a = verts[i - 1];
    const b = verts[i];
    const n = Math.max(2, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 5));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, p: pressure });
    }
  }
  const lastV = verts[verts.length - 1];
  out.push({ x: lastV.x, y: lastV.y, p: pressure });
  return out;
}

function rdp(points: { x: number; y: number }[], eps: number): { x: number; y: number }[] {
  if (points.length < 3) return points;
  const a = points[0];
  const b = points[points.length - 1];
  let maxD = 0;
  let idx = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = Math.sqrt(distToSegmentSq(points[i].x, points[i].y, a.x, a.y, b.x, b.y));
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD <= eps) return [a, b];
  const left = rdp(points.slice(0, idx + 1), eps);
  const right = rdp(points.slice(idx), eps);
  return [...left.slice(0, -1), ...right];
}

export type RecognizedShape = "line" | "circle" | "ellipse" | "rectangle" | "polygon" | "polyline";

/** Recognises a hand-drawn shape and returns clean geometry for it. */
export function recognizeShape(points: InkPoint[]): { kind: RecognizedShape; points: InkPoint[] } | null {
  if (points.length < 8) return null;
  const len = pathLength(points);
  if (len < 55) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const chord = Math.hypot(last.x - first.x, last.y - first.y);
  const pressure = points.reduce((s, p) => s + p.p, 0) / points.length;

  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const diag = Math.hypot(w, h);
  if (diag < 42) return null;

  // Straight line
  if (chord / len > 0.9) {
    let maxDev = 0;
    for (const p of points) {
      maxDev = Math.max(maxDev, Math.sqrt(distToSegmentSq(p.x, p.y, first.x, first.y, last.x, last.y)));
    }
    if (maxDev <= Math.max(6, chord * 0.07)) {
      // Snap near-horizontal / near-vertical lines.
      let end = { x: last.x, y: last.y };
      const angle = Math.abs(Math.atan2(last.y - first.y, last.x - first.x) * (180 / Math.PI));
      if (angle < 4 || angle > 176) end = { x: last.x, y: first.y };
      else if (Math.abs(angle - 90) < 4) end = { x: first.x, y: last.y };
      return { kind: "line", points: densify([first, end], pressure, false) };
    }
  }

  const closed = chord < Math.max(24, len * 0.18);
  if (closed && diag > 20) {
    // Ellipse fit
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const rx = Math.max(1, w / 2);
    const ry = Math.max(1, h / 2);
    let err = 0;
    for (const p of points) {
      const v = ((p.x - cx) / rx) ** 2 + ((p.y - cy) / ry) ** 2;
      err += Math.abs(Math.sqrt(v) - 1);
    }
    err /= points.length;

    const simplified = rdp(points, diag * 0.06);
    // rdp keeps both start and (≈start) end points for closed paths
    let verts = simplified.slice(0, -1);
    if (verts.length >= 3 && Math.hypot(verts[0].x - simplified[simplified.length - 1].x, verts[0].y - simplified[simplified.length - 1].y) > diag * 0.15) {
      verts = simplified;
    }

    if (verts.length === 4 || verts.length === 5) {
      // Rectangle if the corners sit near the bounding box corners
      const corners = [
        { x: minX, y: minY },
        { x: maxX, y: minY },
        { x: maxX, y: maxY },
        { x: minX, y: maxY },
      ];
      const near = verts.filter((v) =>
        corners.some((c) => Math.hypot(c.x - v.x, c.y - v.y) < diag * 0.16)
      ).length;
      if (near >= 4 && err > 0.08) {
        return { kind: "rectangle", points: densify(corners, pressure, true) };
      }
    }

    if (err < 0.14) {
      const isCircle = Math.abs(rx - ry) / Math.max(rx, ry) < 0.15;
      const r = (rx + ry) / 2;
      const ex = isCircle ? r : rx;
      const ey = isCircle ? r : ry;
      const n = Math.max(36, Math.round((Math.PI * (ex + ey)) / 5));
      const out: InkPoint[] = [];
      for (let i = 0; i <= n; i++) {
        const t = (i / n) * Math.PI * 2;
        out.push({ x: cx + Math.cos(t) * ex, y: cy + Math.sin(t) * ey, p: pressure });
      }
      return { kind: isCircle ? "circle" : "ellipse", points: out };
    }

    if (verts.length >= 3 && verts.length <= 8) {
      return { kind: "polygon", points: densify(verts, pressure, true) };
    }
    return null;
  }

  // Open poly-line (angles, arrows, axes)
  const simplified = rdp(points, Math.max(8, diag * 0.05));
  if (simplified.length >= 3 && simplified.length <= 6) {
    return { kind: "polyline", points: densify(simplified, pressure, false) };
  }
  return null;
}

/* ------------------------------------------------------------------------ */
/* Tool presets                                                             */
/* ------------------------------------------------------------------------ */

export function strokeStyleFor(tool: InkTool, baseWidth: number): { width: number; opacity: number } {
  switch (tool) {
    case "highlighter":
      return { width: Math.max(14, baseWidth * 5), opacity: 0.38 };
    case "fineliner":
      return { width: Math.max(1.2, baseWidth * 0.6), opacity: 1 };
    default:
      return { width: baseWidth, opacity: 1 };
  }
}

export const INK_COLORS = [
  { label: "Graphite", value: "#1E293B" },
  { label: "Cobalt", value: "#254EDB" },
  { label: "Crimson", value: "#BE123C" },
  { label: "Teal", value: "#0F766E" },
  { label: "Violet", value: "#7C3AED" },
  { label: "Amber", value: "#D97706" },
  { label: "Lemon", value: "#EAB308" },
];

export const WIDTH_PRESETS = [
  { label: "Fine", value: 1.8 },
  { label: "Medium", value: 3 },
  { label: "Bold", value: 4.8 },
  { label: "Marker", value: 7.5 },
];
