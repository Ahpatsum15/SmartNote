import type { jsPDF } from "jspdf";
import { CitationEntry, InkStroke, ResearchNote } from "../types/vault";
import { extractCitationKeys, formatCitation, noteToObsidianMarkdown } from "./markdown";
import { adaptInkColor, SKETCH_W, unionBBox } from "./ink";
import { SKETCH_TOKEN_RE } from "./paperStyles";
import { exportOrShareFile } from "./fileExport";

const TINT_HEX: Record<ResearchNote["paperTint"], [number, number, number]> = {
  cream: [250, 248, 243],
  white: [255, 255, 255],
  slate: [241, 245, 249],
  midnight: [24, 26, 31],
};

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return [30, 41, 59];
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

function drawPaperBackgroundOnPdf(doc: jsPDF, note: ResearchNote, pageW: number, pageH: number) {
  const [br, bg, bb] = TINT_HEX[note.paperTint];
  doc.setFillColor(br, bg, bb);
  doc.rect(0, 0, pageW, pageH, "F");

  const isDark = note.paperTint === "midnight";
  const lineRgb: [number, number, number] = isDark ? [44, 50, 62] : [222, 228, 236];
  const step = note.paperSpacing === "compact" ? 16 : note.paperSpacing === "wide" ? 28 : 22;

  doc.setDrawColor(...lineRgb);
  doc.setLineWidth(0.45);

  if (note.paperTemplate === "grid") {
    for (let x = step; x < pageW; x += step) doc.line(x, 0, x, pageH);
    for (let y = step; y < pageH; y += step) doc.line(0, y, pageW, y);
  } else if (note.paperTemplate === "dotted") {
    const dotRgb: [number, number, number] = isDark ? [75, 85, 101] : [188, 198, 212];
    doc.setFillColor(dotRgb[0], dotRgb[1], dotRgb[2]);
    for (let x = step; x < pageW; x += step) {
      for (let y = step; y < pageH; y += step) {
        doc.circle(x, y, 0.7, "F");
      }
    }
  } else if (note.paperTemplate === "lined" || note.paperTemplate === "cornell") {
    for (let y = 76; y < pageH - 28; y += step) {
      doc.line(0, y, pageW, y);
    }
    if (note.showMarginLine) {
      doc.setDrawColor(232, 130, 134);
      doc.setLineWidth(0.75);
      doc.line(52, 0, 52, pageH);
    }
  }
}

function drawStrokesInBox(
  doc: jsPDF,
  strokes: InkStroke[],
  isDark: boolean,
  startX: number,
  startY: number,
  boxWidthPt: number,
  virtualWidth: number
) {
  const scale = boxWidthPt / virtualWidth;
  for (const stroke of strokes) {
    if (stroke.points.length === 0) continue;
    const adaptedHex = adaptInkColor(stroke.color, isDark);
    const [r, g, b] = hexToRgb(adaptedHex);

    if (stroke.tool === "highlighter") {
      doc.setDrawColor(
        Math.min(255, Math.round(r * 0.5 + (isDark ? 40 : 255) * 0.5)),
        Math.min(255, Math.round(g * 0.5 + (isDark ? 40 : 255) * 0.5)),
        Math.min(255, Math.round(b * 0.5 + (isDark ? 40 : 255) * 0.5))
      );
    } else {
      doc.setDrawColor(r, g, b);
    }

    doc.setLineWidth(Math.max(0.75, stroke.width * scale * 0.95));
    doc.setLineCap("round");
    doc.setLineJoin("round");

    if (stroke.points.length === 1) {
      const pt = stroke.points[0];
      doc.setFillColor(r, g, b);
      doc.circle(
        startX + pt.x * scale,
        startY + pt.y * scale,
        Math.max(0.8, stroke.width * scale * 0.5),
        "F"
      );
      continue;
    }

    for (let i = 1; i < stroke.points.length; i++) {
      const prev = stroke.points[i - 1];
      const curr = stroke.points[i];
      doc.line(
        startX + prev.x * scale,
        startY + prev.y * scale,
        startX + curr.x * scale,
        startY + curr.y * scale
      );
    }
  }
}

export async function exportNoteToPdf(
  note: ResearchNote,
  citations: CitationEntry[]
): Promise<void> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const pageW = doc.internal.pageSize.getWidth(); // 612
  const pageH = doc.internal.pageSize.getHeight(); // 792
  const isDark = note.paperTint === "midnight";

  const startX =
    (note.paperTemplate === "lined" || note.paperTemplate === "cornell") &&
    note.showMarginLine
      ? 66
      : 48;
  const maxWidth = pageW - startX - 48;

  const newSheet = () => {
    doc.addPage();
    drawPaperBackgroundOnPdf(doc, note, pageW, pageH);
    doc.setTextColor(isDark ? 226 : 30, isDark ? 232 : 41, isDark ? 240 : 59);
  };

  drawPaperBackgroundOnPdf(doc, note, pageW, pageH);

  // Header metadata
  doc.setTextColor(isDark ? 241 : 17, isDark ? 245 : 24, isDark ? 249 : 39);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text(note.title || "Untitled Note", startX, 48);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(isDark ? 148 : 100, isDark ? 163 : 116, isDark ? 184 : 139);
  const tagStr = note.tags.length > 0 ? `  ·  #${note.tags.join(" #")}` : "";
  const metaLine = `${note.folder}  ·  ${note.paperTemplate.toUpperCase()} paper  ·  Updated ${new Date(
    note.updatedAt
  ).toLocaleDateString()}${tagStr}`;
  doc.text(metaLine, startX, 62);

  let cursorY = 88;
  doc.setTextColor(isDark ? 226 : 30, isDark ? 232 : 41, isDark ? 240 : 59);

  // Render Bear-style unified document sequentially (Markdown blocks + Inline Sketches in exact flow!)
  const lines = note.content.split("\n");
  let inCodeFence = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (trimmed.startsWith("```")) {
      inCodeFence = !inCodeFence;
      cursorY += 4;
      continue;
    }

    // Inline Bear Sketch Block -> render strokes sequentially in document flow!
    if (!inCodeFence) {
      const skMatch = trimmed.match(SKETCH_TOKEN_RE);
      if (skMatch) {
        const sk = note.sketches?.[skMatch[1]];
        if (sk && sk.strokes.length > 0) {
          const scale = maxWidth / SKETCH_W;
          const bbox = unionBBox(sk.strokes);
          const effectiveVirtualH = bbox
            ? Math.min(sk.height, Math.max(140, bbox.maxY + 24))
            : sk.height;
          const blockHeightPt = Math.min(pageH - 110, effectiveVirtualH * scale);

          if (cursorY + blockHeightPt > pageH - 48) {
            newSheet();
            cursorY = 54;
          }

          drawStrokesInBox(doc, sk.strokes, isDark, startX, cursorY, maxWidth, SKETCH_W);
          cursorY += blockHeightPt + 14;
          doc.setTextColor(isDark ? 226 : 30, isDark ? 232 : 41, isDark ? 240 : 59);
        }
        continue;
      }
    }

    if (!trimmed) {
      cursorY += 7;
      continue;
    }

    const cleanLine = rawLine
      .replace(/\[\[([^[\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, alias) => alias || target)
      .trimEnd();

    const isHeading = !inCodeFence && cleanLine.startsWith("#");
    const text = inCodeFence
      ? cleanLine
      : cleanLine
          .replace(/^#{1,4}\s*/, "")
          .replace(/^[-*]\s+\[([ xX])\]\s+/, (_m, c) => (c.toLowerCase() === "x" ? "[x] " : "[ ] "))
          .replace(/^[-*]\s+/, "• ")
          .replace(/^>\s*/, "“");

    doc.setFont(inCodeFence ? "courier" : "helvetica", isHeading ? "bold" : "normal");
    doc.setFontSize(isHeading ? 12 : inCodeFence ? 9 : 10);

    const wrapped = doc.splitTextToSize(text, maxWidth);
    for (const wLine of wrapped) {
      if (cursorY > pageH - 52) {
        newSheet();
        cursorY = 54;
      }
      doc.text(wLine, startX, cursorY);
      cursorY += isHeading ? 15.5 : 13.5;
    }
    if (isHeading) cursorY += 3;
  }

  // Fallback for any un-migrated legacy strokes (placed sequentially below prose, never overlapping!)
  if (note.strokes && note.strokes.length > 0) {
    const bbox = unionBBox(note.strokes);
    if (bbox) {
      const scale = maxWidth / 1200;
      const hPt = Math.min(pageH - 110, (bbox.maxY + 32) * scale);
      if (cursorY + hPt > pageH - 48) {
        newSheet();
        cursorY = 54;
      }
      drawStrokesInBox(doc, note.strokes, isDark, startX, cursorY, maxWidth, 1200);
      cursorY += hPt + 14;
    }
  }

  // Citations & OCR transcript footer
  const citeKeys = extractCitationKeys(note.content);
  const usedCitations = citations.filter((c) => citeKeys.includes(c.citeKey));

  if (usedCitations.length > 0 || note.ocrText.trim()) {
    if (cursorY > pageH - 140) {
      newSheet();
      cursorY = 54;
    } else {
      cursorY += 16;
    }

    if (note.ocrText.trim()) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10.5);
      doc.setTextColor(37, 78, 219);
      doc.text("Indexed Handwriting OCR Transcript", startX, cursorY);
      cursorY += 14;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9.2);
      doc.setTextColor(isDark ? 203 : 51, isDark ? 213 : 65, isDark ? 225 : 85);
      const ocrWrapped = doc.splitTextToSize(note.ocrText, maxWidth);
      for (const w of ocrWrapped) {
        if (cursorY > pageH - 48) {
          newSheet();
          cursorY = 54;
        }
        doc.text(w, startX, cursorY);
        cursorY += 12;
      }
      cursorY += 12;
    }

    if (usedCitations.length > 0) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10.5);
      doc.setTextColor(37, 78, 219);
      doc.text("References", startX, cursorY);
      cursorY += 14;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(isDark ? 203 : 51, isDark ? 213 : 65, isDark ? 225 : 85);
      for (const cit of usedCitations) {
        const refStr = `[${cit.citeKey}] ${formatCitation(cit, "apa")}`;
        const refWrapped = doc.splitTextToSize(refStr, maxWidth);
        for (const w of refWrapped) {
          if (cursorY > pageH - 48) {
            newSheet();
            cursorY = 54;
          }
          doc.text(w, startX, cursorY);
          cursorY += 12;
        }
        cursorY += 4;
      }
    }
  }

  const safeFileName = (note.title || "smartnote-note")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

  const arrayBuf = doc.output("arraybuffer");
  await exportOrShareFile({
    fileName: `${safeFileName || "smartnote-note"}.pdf`,
    mimeType: "application/pdf",
    data: arrayBuf,
    title: note.title || "SmartNote PDF",
  });
}

export async function downloadMarkdownFile(
  note: ResearchNote,
  citations: CitationEntry[]
): Promise<void> {
  const md = noteToObsidianMarkdown(note, citations);
  const safeFileName = (note.title || "note")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

  await exportOrShareFile({
    fileName: `${safeFileName || "note"}.md`,
    mimeType: "text/markdown;charset=utf-8",
    data: md,
    title: `${note.title}.md`,
  });
}
