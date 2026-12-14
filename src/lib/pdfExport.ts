import { jsPDF } from "jspdf";
import { CitationEntry, ResearchNote } from "../types/vault";
import { extractCitationKeys, formatCitation, noteToObsidianMarkdown } from "./markdown";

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
  const lineRgb: [number, number, number] = isDark ? [48, 54, 66] : [214, 220, 230];
  const step = note.paperSpacing === "compact" ? 16 : note.paperSpacing === "wide" ? 28 : 22;

  doc.setDrawColor(...lineRgb);
  doc.setLineWidth(0.5);

  if (note.paperTemplate === "grid") {
    for (let x = step; x < pageW; x += step) {
      doc.line(x, 0, x, pageH);
    }
    for (let y = step; y < pageH; y += step) {
      doc.line(0, y, pageW, y);
    }
  } else if (note.paperTemplate === "dotted") {
    const dotRgb: [number, number, number] = isDark ? [75, 85, 101] : [182, 192, 206];
    doc.setFillColor(dotRgb[0], dotRgb[1], dotRgb[2]);
    for (let x = step; x < pageW; x += step) {
      for (let y = step; y < pageH; y += step) {
        doc.circle(x, y, 0.75, "F");
      }
    }
  } else if (note.paperTemplate === "lined") {
    for (let y = 72; y < pageH - 24; y += step) {
      doc.line(0, y, pageW, y);
    }
    if (note.showMarginLine) {
      doc.setDrawColor(239, 120, 120);
      doc.setLineWidth(0.75);
      doc.line(54, 0, 54, pageH);
    }
  } else if (note.paperTemplate === "cornell") {
    // Header line, cue column, summary footer
    doc.setDrawColor(isDark ? 71 : 185, isDark ? 85 : 195, isDark ? 105 : 210);
    doc.setLineWidth(0.9);
    doc.line(24, 68, pageW - 24, 68);
    doc.line(165, 68, 165, pageH - 96);
    doc.line(24, pageH - 96, pageW - 24, pageH - 96);

    doc.setDrawColor(...lineRgb);
    doc.setLineWidth(0.45);
    for (let y = 90; y < pageH - 96; y += step) {
      doc.line(165, y, pageW - 24, y);
    }
  }
}

export function exportNoteToPdf(note: ResearchNote, citations: CitationEntry[]): void {
  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const pageW = doc.internal.pageSize.getWidth(); // 612
  const pageH = doc.internal.pageSize.getHeight(); // 792
  const isDark = note.paperTint === "midnight";

  // Page 1: Paper layout + Title + Ink Layer + Markdown Preview
  drawPaperBackgroundOnPdf(doc, note, pageW, pageH);

  // Header metadata
  doc.setTextColor(isDark ? 241 : 17, isDark ? 245 : 24, isDark ? 249 : 39);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text(note.title || "Untitled Note", 44, 46);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(isDark ? 148 : 100, isDark ? 163 : 116, isDark ? 184 : 139);
  const metaLine = `${note.folder}  ·  ${note.paperTemplate.toUpperCase()} paper  ·  Updated ${new Date(
    note.updatedAt
  ).toLocaleDateString()}`;
  doc.text(metaLine, 44, 60);

  // Render handwritten ink strokes scaled from virtual 1200x1600 -> 612x792
  const scaleX = pageW / 1200;
  const scaleY = pageH / 1600;

  for (const stroke of note.strokes) {
    if (stroke.points.length < 2) continue;
    const [r, g, b] = hexToRgb(stroke.color);
    if (stroke.tool === "highlighter") {
      doc.setDrawColor(
        Math.min(255, Math.round(r * 0.45 + 255 * 0.55)),
        Math.min(255, Math.round(g * 0.45 + 255 * 0.55)),
        Math.min(255, Math.round(b * 0.45 + 255 * 0.55))
      );
    } else {
      doc.setDrawColor(r, g, b);
    }
    doc.setLineWidth(Math.max(0.8, stroke.width * scaleX * 1.1));
    doc.setLineCap("round");
    doc.setLineJoin("round");

    for (let i = 1; i < stroke.points.length; i++) {
      const prev = stroke.points[i - 1];
      const curr = stroke.points[i];
      doc.line(prev.x * scaleX, prev.y * scaleY, curr.x * scaleX, curr.y * scaleY);
    }
  }

  // Render typed Markdown notes cleanly on Page 1 (left/main column) or Page 2 if heavy ink
  const cleanBody = note.content
    .replace(/\[\[([^[\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, alias) => alias || target)
    .trim();

  if (cleanBody.length > 0) {
    const startX = note.paperTemplate === "cornell" ? 180 : 44;
    const maxWidth = note.strokes.length > 0 ? Math.min(300, pageW - startX - 44) : pageW - startX - 44;
    let cursorY = 92;

    doc.setTextColor(isDark ? 226 : 30, isDark ? 232 : 41, isDark ? 240 : 59);
    const paragraphs = cleanBody.split("\n");

    for (const rawLine of paragraphs) {
      const line = rawLine.trimEnd();
      if (!line) {
        cursorY += 8;
        continue;
      }

      const isHeading = line.startsWith("#");
      const text = line.replace(/^#{1,4}\s*/, "").replace(/^[-*]\s+/, "• ").replace(/^>\s*/, "“");

      doc.setFont("helvetica", isHeading ? "bold" : "normal");
      doc.setFontSize(isHeading ? 11.5 : 9.8);

      const wrapped = doc.splitTextToSize(text, maxWidth);
      for (const wLine of wrapped) {
        if (cursorY > pageH - 56) {
          doc.addPage();
          drawPaperBackgroundOnPdf(doc, note, pageW, pageH);
          cursorY = 56;
          doc.setTextColor(isDark ? 226 : 30, isDark ? 232 : 41, isDark ? 240 : 59);
        }
        doc.text(wLine, startX, cursorY);
        cursorY += isHeading ? 15 : 13;
      }
      if (isHeading) cursorY += 3;
    }

    // Citations & OCR transcript footer / second page
    const citeKeys = extractCitationKeys(note.content);
    const usedCitations = citations.filter((c) => citeKeys.includes(c.citeKey));

    if (usedCitations.length > 0 || note.ocrText.trim()) {
      if (cursorY > pageH - 160) {
        doc.addPage();
        drawPaperBackgroundOnPdf(doc, note, pageW, pageH);
        cursorY = 56;
      } else {
        cursorY += 16;
      }

      if (note.ocrText.trim()) {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(10.5);
        doc.setTextColor(37, 78, 219);
        doc.text("Handwritten OCR Transcript", startX, cursorY);
        cursorY += 14;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(9.2);
        doc.setTextColor(isDark ? 203 : 51, isDark ? 213 : 65, isDark ? 225 : 85);
        const ocrWrapped = doc.splitTextToSize(note.ocrText, pageW - startX - 44);
        for (const w of ocrWrapped) {
          if (cursorY > pageH - 48) {
            doc.addPage();
            drawPaperBackgroundOnPdf(doc, note, pageW, pageH);
            cursorY = 56;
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
          const refWrapped = doc.splitTextToSize(refStr, pageW - startX - 44);
          for (const w of refWrapped) {
            if (cursorY > pageH - 48) {
              doc.addPage();
              drawPaperBackgroundOnPdf(doc, note, pageW, pageH);
              cursorY = 56;
            }
            doc.text(w, startX, cursorY);
            cursorY += 12;
          }
          cursorY += 4;
        }
      }
    }
  }

  const safeFileName = (note.title || "smartnote-note")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  doc.save(`${safeFileName || "smartnote-note"}.pdf`);
}

export function downloadMarkdownFile(note: ResearchNote, citations: CitationEntry[]): void {
  const md = noteToObsidianMarkdown(note, citations);
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const safeFileName = (note.title || "note")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  a.href = url;
  a.download = `${safeFileName || "note"}.md`;
  a.click();
  URL.revokeObjectURL(url);
}
