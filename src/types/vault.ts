export type PaperTemplate = "grid" | "dotted" | "lined" | "cornell" | "blank";
export type PaperTint = "cream" | "white" | "slate" | "midnight";
export type PaperSpacing = "compact" | "medium" | "wide";

export type DrawingTool = "pen" | "fineliner" | "highlighter" | "eraser";

export interface InkPoint {
  x: number; // Virtual page coordinates (0..1200) or normalized (0..1) for PDF ink
  y: number; // Virtual page coordinates (0..1600) or normalized (0..1) for PDF ink
  p: number; // Pointer pressure (0..1)
}

export interface InkStroke {
  id: string;
  tool: "pen" | "fineliner" | "highlighter";
  color: string;
  width: number;
  opacity: number;
  points: InkPoint[];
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
  strokes: InkStroke[];
  ocrText: string;
  ocrKeywords: string[];
  ocrEquations: string[];
  ocrUpdatedAt?: number;
  embedding?: number[];
  embeddingHash?: string;
  createdAt: number;
  updatedAt: number;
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
  stroke?: InkStroke; // points normalized 0..1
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
