import type {
  InkStroke,
  PaperSpacing,
  PaperTemplate,
  PaperTint,
  ResearchNote,
  SketchBlockData,
} from "../types/vault";
import { newId, SKETCH_W, unionBBox } from "./ink";

export const TINT_STYLES: Record<
  PaperTint,
  {
    bg: string;
    cardBg: string;
    line: string;
    dot: string;
    margin: string;
    text: string;
    mutedText: string;
    border: string;
  }
> = {
  cream: {
    bg: "#FAF8F3",
    cardBg: "#F4F0E6",
    line: "#E6E0D3",
    dot: "#CDC3B2",
    margin: "#E5989B",
    text: "#1F2937",
    mutedText: "#6B7280",
    border: "#E2DACB",
  },
  white: {
    bg: "#FFFFFF",
    cardBg: "#F8FAFC",
    line: "#E8EEF5",
    dot: "#CBD5E1",
    margin: "#F0A8A8",
    text: "#111827",
    mutedText: "#64748B",
    border: "#E2E8F0",
  },
  slate: {
    bg: "#F3F6FA",
    cardBg: "#E9EEF5",
    line: "#DCE4EE",
    dot: "#94A3B8",
    margin: "#E5989B",
    text: "#0F172A",
    mutedText: "#64748B",
    border: "#D5DFEC",
  },
  midnight: {
    bg: "#16181D",
    cardBg: "#1E222A",
    line: "#262B35",
    dot: "#3F4756",
    margin: "#7F3F47",
    text: "#F1F5F9",
    mutedText: "#94A3B8",
    border: "#2B313D",
  },
};

export const SPACING_PX: Record<PaperSpacing, number> = {
  compact: 28,
  medium: 36,
  wide: 48,
};

/** Generates a crisp CSS backgroundImage string matching the chosen paper template. */
export function getPaperBackgroundStyle(
  template: PaperTemplate,
  tint: PaperTint,
  spacing: PaperSpacing
): React.CSSProperties {
  const palette = TINT_STYLES[tint];
  const step = SPACING_PX[spacing];

  if (template === "grid") {
    return {
      backgroundColor: palette.bg,
      backgroundImage: `linear-gradient(to right, ${palette.line} 1px, transparent 1px), linear-gradient(to bottom, ${palette.line} 1px, transparent 1px)`,
      backgroundSize: `${step}px ${step}px`,
    };
  }

  if (template === "dotted") {
    return {
      backgroundColor: palette.bg,
      backgroundImage: `radial-gradient(${palette.dot} 1.35px, transparent 1.35px)`,
      backgroundSize: `${step}px ${step}px`,
      backgroundPosition: `${step / 2}px ${step / 2}px`,
    };
  }

  if (template === "lined" || template === "cornell") {
    return {
      backgroundColor: palette.bg,
      backgroundImage: `linear-gradient(to bottom, transparent ${step - 1.2}px, ${palette.line} ${step - 1.2}px)`,
      backgroundSize: `100% ${step}px`,
    };
  }

  return {
    backgroundColor: palette.bg,
  };
}

export const SKETCH_TOKEN_RE = /^!\[sketch\]\(ink:([a-zA-Z0-9_-]+)\)\s*$/;

export function makeSketchMarkdownLine(sketchId: string): string {
  return `![sketch](ink:${sketchId})`;
}

/**
 * Migrates any legacy full-page `note.strokes` into a first-class Bear-style
 * inline sketch block (`![sketch](ink:<id>)`) so text and pencil strokes flow
 * sequentially on the same paper without overlapping one above the other.
 */
export function migrateNoteToInlineSketches(note: ResearchNote): {
  note: ResearchNote;
  migrated: boolean;
} {
  const existingSketches = note.sketches ?? {};
  if (!note.strokes || note.strokes.length === 0) {
    if (note.sketches) return { note, migrated: false };
    return { note: { ...note, sketches: existingSketches }, migrated: false };
  }

  // Convert legacy 1200x1600 strokes into a tight inline sketch block of width SKETCH_W (1000)
  const box = unionBBox(note.strokes);
  const sketchId = newId("sk");

  let normalizedStrokes: InkStroke[] = note.strokes;
  let height = 300;

  if (box) {
    const rawW = Math.max(1, box.maxX - box.minX);
    const rawH = Math.max(1, box.maxY - box.minY);
    const maxAllowedW = SKETCH_W - 96;
    const scale = rawW > maxAllowedW ? maxAllowedW / rawW : Math.min(1, SKETCH_W / 1200);
    const targetCenterX = SKETCH_W / 2;
    const srcCenterX = (box.minX + box.maxX) / 2;
    const topPad = 36;

    normalizedStrokes = note.strokes.map((s) => ({
      ...s,
      width: s.width * scale,
      points: s.points.map((pt) => ({
        x: (pt.x - srcCenterX) * scale + targetCenterX,
        y: (pt.y - box.minY) * scale + topPad,
        p: pt.p,
      })),
    }));

    height = Math.max(220, Math.min(900, Math.round(rawH * scale + topPad * 2 + 16)));
  }

  const sketchBlock: SketchBlockData = {
    id: sketchId,
    height,
    strokes: normalizedStrokes,
    ocrText: note.ocrText || undefined,
    createdAt: note.updatedAt || Date.now(),
  };

  // Place inline sketch thoughtfully after the first section or at the bottom of the prose
  const trimmedContent = note.content.trimEnd();
  const paragraphs = trimmedContent.split(/\n\n+/);
  let nextContent: string;
  if (paragraphs.length >= 3) {
    // Insert right after the opening section (headings + first formula/paragraph) like a Bear research note!
    const insertIdx = Math.min(3, paragraphs.length - 1);
    nextContent = [
      ...paragraphs.slice(0, insertIdx),
      makeSketchMarkdownLine(sketchId),
      ...paragraphs.slice(insertIdx),
    ].join("\n\n");
  } else if (trimmedContent.length > 0) {
    nextContent = `${trimmedContent}\n\n${makeSketchMarkdownLine(sketchId)}`;
  } else {
    nextContent = makeSketchMarkdownLine(sketchId);
  }

  return {
    migrated: true,
    note: {
      ...note,
      content: nextContent,
      strokes: [],
      sketches: {
        ...existingSketches,
        [sketchId]: sketchBlock,
      },
    },
  };
}

/** Counts total ink strokes across all active inline sketches in a note. */
export function countNoteInkStrokes(note: ResearchNote): number {
  let count = note.strokes?.length ?? 0;
  if (note.sketches) {
    for (const sk of Object.values(note.sketches)) {
      count += sk.strokes.length;
    }
  }
  return count;
}
