export type PaperTemplate = "grid" | "dotted" | "lined" | "cornell" | "blank";
export type PaperTint = "cream" | "white" | "slate" | "midnight";
export type PaperSpacing = "compact" | "medium" | "wide";

export type InkTool = "pen" | "fineliner" | "highlighter";
export type DrawingTool = InkTool | "eraser" | "lasso";

export interface InkPoint {
  x: number; // Virtual page coordinates (0..1200) or normalized (0..1) for PDF ink
  y: number; // Virtual page coordinates (0..1600) or normalized (0..1) for PDF ink
  p: number; // Pointer pressure (0..1)
}

export interface InkStroke {
  id: string;
  tool: InkTool;
  color: string;
  width: number;
  opacity: number;
  points: InkPoint[];
  /** True when the input device had no real pressure (mouse / finger). */
  simulatePressure?: boolean;
}

export interface ResearchNote {
  id: string;
  title: string;
  folder: string;
  content: string;
  tags: string[];
  paperTemplate: PaperTemplate;
  paperTint: PaperTint;
  paperSpacing: PaperSpacing;
  showMarginLine: boolean;
  /**
   * Legacy full-page ink layer (pre-v2). Migrated into an inline sketch block on
   * load; kept for backwards compatibility with older vaults.
   */
  strokes: InkStroke[];
  /**
   * Inline sketch blocks (Bear-style). Each sketch is referenced from the
   * Markdown body with a line `![sketch](ink:<id>)`, so text and handwriting
   * flow together on the same page.
   */
  sketches?: Record<string, SketchBlockData>;
  pinned?: boolean;
  ocrText: string;
  ocrKeywords: string[];
  ocrEquations: string[];
  ocrUpdatedAt?: number;
  embedding?: number[];
  embeddingHash?: string;
  createdAt: number;
  updatedAt: number;
}

/** Inline sketch. Coordinates use a fixed virtual width (SKETCH_W) so ink scales with the page. */
export interface SketchBlockData {
  id: string;
  height: number; // virtual units (width is always SKETCH_W)
  strokes: InkStroke[];
  ocrText?: string;
  createdAt: number;
}

export interface CitationEntry {
  id: string;
  citeKey: string;
  title: string;
  authors: string[];
  year: number;
  venue: string;
  doi?: string;
  url?: string;
  abstract?: string;
  tags: string[];
  createdAt: number;
}

export interface PdfAnnotationItem {
  id: string;
  page: number;
  kind: "highlight" | "note" | "ink";
  color: string;
  rect?: { x: number; y: number; w: number; h: number }; // normalized 0..1
  text?: string;
  stroke?: InkStroke; // legacy single stroke (points normalized 0..1)
  strokes?: InkStroke[]; // region-grouped strokes (points normalized 0..1)
  linkedNoteId?: string;
  createdAt: number;
}

export interface PdfDocumentRecord {
  id: string;
  title: string;
  fileName: string;
  citationId?: string;
  pageCount: number;
  data: ArrayBuffer;
  annotations: PdfAnnotationItem[];
  updatedAt: number;
}

export type WorkspaceView = "notebook" | "graph" | "pdf" | "citations";

export interface BacklinkMatch {
  sourceNoteId: string;
  sourceTitle: string;
  sourceFolder: string;
  contextSnippet: string;
  isUnlinkedMention: boolean;
}
