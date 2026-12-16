import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bold,
  BookOpen,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Code2,
  Edit3,
  Eye,
  Heading2,
  Italic,
  Link2,
  Minimize2,
  PenTool,
  Plus,
  Quote,
  Sigma,
} from "lucide-react";
import type {
  CitationEntry,
  DrawingTool,
  ResearchNote,
  SketchBlockData,
} from "../types/vault";
import { extractCitationKeys, formatCitation } from "../lib/markdown";
import { newId } from "../lib/ink";
import {
  getPaperBackgroundStyle,
  makeSketchMarkdownLine,
  SKETCH_TOKEN_RE,
  TINT_STYLES,
} from "../lib/paperStyles";
import type { PencilSettings } from "../lib/pencil";
import { LatexMath, extractLatexExpressions } from "./LatexMath";
import { InlineSketchBlock } from "./InlineSketchBlock";
import { PencilToolbelt, type ActiveSketchController } from "./PencilToolbelt";

interface BearNoteEditorProps {
  note: ResearchNote;
  allNotes: ResearchNote[];
  citations: CitationEntry[];
  tool: DrawingTool;
  color: string;
  strokeWidth: number;
  palmRejection: boolean;
  pencilDetected: boolean;
  pencilSettings: PencilSettings;
  isOcrRunning: boolean;
  isFullScreen?: boolean;
  onToggleFullScreen?: () => void;
  activeSketch: ActiveSketchController | null;
  onActivateSketch: (ctrl: ActiveSketchController | null) => void;
  onSelectTool: (tool: DrawingTool) => void;
  onSelectColor: (color: string) => void;
  onSelectWidth: (width: number) => void;
  onTogglePalmRejection: () => void;
  onDetectedApplePencil: () => void;
  onOpenPencilSettings: () => void;
  onUpdateNote: (patch: Partial<ResearchNote>) => void;
  onNavigateNoteByTitle: (title: string) => void;
  onOpenCitation: (citeKey: string) => void;
  onRunOcrImage: (imageBase64: string) => Promise<{
    transcript: string;
    keywords: string[];
    equations: string[];
  } | null>;
  onGestureNotice: (msg: string) => void;
}

type DocSegment =
  | { kind: "markdown"; id: string; text: string; startLine: number; endLine: number }
  | { kind: "sketch"; id: string; sketchId: string; lineIndex: number };

/**
 * Splits note.content into alternating Markdown prose blocks and inline
 * Bear-style sketch blocks (`![sketch](ink:<id>)`).
 * Also splits Markdown prose on blank-line boundaries (outside fenced code and
 * `$$...$$` math blocks) so clicking any paragraph edits just that block!
 */
function parseUnifiedDocument(content: string): DocSegment[] {
  const lines = content.split("\n");
  const segments: DocSegment[] = [];

  let buf: string[] = [];
  let bufStart = 0;
  let inFence = false;
  let inMathBlock = false;

  const flushMarkdown = (endLineExclusive: number) => {
    if (buf.length === 0) return;
    const text = buf.join("\n");
    if (text.trim().length > 0) {
      segments.push({
        kind: "markdown",
        id: `md-${bufStart}`,
        text,
        startLine: bufStart,
        endLine: endLineExclusive - 1,
      });
    }
    buf = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!inFence && !inMathBlock) {
      const skMatch = trimmed.match(SKETCH_TOKEN_RE);
      if (skMatch) {
        flushMarkdown(i);
        segments.push({
          kind: "sketch",
          id: `skseg-${i}-${skMatch[1]}`,
          sketchId: skMatch[1],
          lineIndex: i,
        });
        bufStart = i + 1;
        continue;
      }
    }

    if (trimmed.startsWith("```")) {
      inFence = !inFence;
    } else if (!inFence && trimmed === "$$") {
      inMathBlock = !inMathBlock;
    }

    // Split paragraphs on blank lines when outside fenced code or multi-line $$
    if (!inFence && !inMathBlock && trimmed === "") {
      if (buf.length > 0) {
        flushMarkdown(i);
      }
      bufStart = i + 1;
      continue;
    }

    if (buf.length === 0) {
      bufStart = i;
    }
    buf.push(line);
  }

  flushMarkdown(lines.length);
  return segments;
}

const MATH_QUICK_SYMBOLS: Array<{ label: string; before: string; after?: string; title: string }> = [
  { label: "a/b", before: "\\frac{", after: "}{}", title: "Fraction \\frac{}{}" },
  { label: "∑", before: "\\sum_{i=1}^{n} ", title: "Summation" },
  { label: "∫", before: "\\int_{a}^{b} ", title: "Integral" },
  { label: "∇", before: "\\nabla ", title: "Nabla / Gradient" },
  { label: "∂", before: "\\partial ", title: "Partial Derivative" },
  { label: "𝔼", before: "\\mathbb{E}[", after: "]", title: "Expectation" },
  { label: "ℝ", before: "\\mathbb{R}", title: "Real Numbers" },
  { label: "α", before: "\\alpha", title: "Alpha" },
  { label: "θ", before: "\\theta", title: "Theta" },
  { label: "λ", before: "\\lambda", title: "Lambda" },
  { label: "≈", before: "\\approx ", title: "Approximately" },
  { label: "∈", before: "\\in ", title: "Element of" },
];

export const BearNoteEditor: React.FC<BearNoteEditorProps> = ({
  note,
  allNotes,
  citations,
  tool,
  color,
  strokeWidth,
  palmRejection,
  pencilDetected,
  pencilSettings,
  isOcrRunning,
  isFullScreen = false,
  onToggleFullScreen,
  activeSketch,
  onActivateSketch,
  onSelectTool,
  onSelectColor,
  onSelectWidth,
  onTogglePalmRejection,
  onDetectedApplePencil,
  onOpenPencilSettings,
  onUpdateNote,
  onNavigateNoteByTitle,
  onOpenCitation,
  onRunOcrImage,
  onGestureNotice,
}) => {
  const [rawSourceMode, setRawSourceMode] = useState(false);
  const [editingSegmentId, setEditingSegmentId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState<string>("");
  const [showMathRibbon, setShowMathRibbon] = useState(false);
  const [hideFormatBarInFull, setHideFormatBarInFull] = useState(false);

  const [autocompleteMode, setAutocompleteMode] = useState<"wikilink" | "citation" | null>(null);
  const [autocompleteQuery, setAutocompleteQuery] = useState("");

  const activeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const lastEditedRangeRef = useRef<{ startLine: number; endLine: number } | null>(null);

  // Reset editing state on note change
  useEffect(() => {
    setEditingSegmentId(null);
    setAutocompleteMode(null);
    onActivateSketch(null);
  }, [note.id, onActivateSketch]);

  const palette = TINT_STYLES[note.paperTint];
  const darkPaper = note.paperTint === "midnight";
  const paperBgStyle = useMemo(
    () => getPaperBackgroundStyle(note.paperTemplate, note.paperTint, note.paperSpacing),
    [note.paperTemplate, note.paperTint, note.paperSpacing]
  );

  const segments = useMemo(() => parseUnifiedDocument(note.content), [note.content]);

  const usedCitations = useMemo(() => {
    const keys = extractCitationKeys(note.content);
    return citations.filter((c) => keys.includes(c.citeKey));
  }, [note.content, citations]);

  const wordCount = useMemo(() => {
    const stripped = note.content.replace(/!\[sketch\]\(ink:[^)]+\)/g, " ").trim();
    return stripped ? stripped.split(/\s+/).length : 0;
  }, [note.content]);

  // Auto-size inline block textarea
  const autoResizeTextarea = (el: HTMLTextAreaElement | null) => {
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.max(44, el.scrollHeight)}px`;
  };

  useEffect(() => {
    if (editingSegmentId && activeTextareaRef.current) {
      autoResizeTextarea(activeTextareaRef.current);
    }
  }, [editingDraft, editingSegmentId]);

  /* ---------------------------------------------------------------------- */
  /* Block editing & inline sketch insertion                                */
  /* ---------------------------------------------------------------------- */

  const replaceLineRange = useCallback(
    (startLine: number, endLine: number, replacement: string) => {
      const lines = note.content.split("\n");
      const before = lines.slice(0, startLine);
      const after = lines.slice(endLine + 1);
      const trimmedRep = replacement.trim();
      const nextLines = trimmedRep
        ? [...before, replacement, ...after]
        : [...before, ...after];
      const joined = nextLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
      onUpdateNote({ content: joined });
    },
    [note.content, onUpdateNote]
  );

  const commitActiveBlock = useCallback(() => {
    if (!editingSegmentId) return;
    const seg = segments.find((s) => s.id === editingSegmentId);
    setEditingSegmentId(null);
    setAutocompleteMode(null);
    if (!seg || seg.kind !== "markdown") return;
    if (editingDraft !== seg.text) {
      replaceLineRange(seg.startLine, seg.endLine, editingDraft);
    }
  }, [editingDraft, editingSegmentId, replaceLineRange, segments]);

  const beginEditSegment = (seg: Extract<DocSegment, { kind: "markdown" }>) => {
    // Prevent accidental palm touches while writing with Apple Pencil from popping open raw textareas
    if (document.documentElement.classList.contains("is-pen-active")) {
      return;
    }
    if (editingSegmentId && editingSegmentId !== seg.id) {
      commitActiveBlock();
    }
    onActivateSketch(null);
    setEditingSegmentId(seg.id);
    setEditingDraft(seg.text);
    lastEditedRangeRef.current = { startLine: seg.startLine, endLine: seg.endLine };
    setTimeout(() => {
      const el = activeTextareaRef.current;
      if (el) {
        autoResizeTextarea(el);
        el.focus();
      }
    }, 0);
  };

  const insertInlineSketch = useCallback(
    (afterLineIndex?: number) => {
      const sketchId = newId("sk");
      const newSketch: SketchBlockData = {
        id: sketchId,
        height: 360,
        strokes: [],
        createdAt: Date.now(),
      };
      const nextSketches = {
        ...(note.sketches ?? {}),
        [sketchId]: newSketch,
      };
      const tokenLine = makeSketchMarkdownLine(sketchId);

      // If currently editing a block in-place, split right at the cursor!
      if (editingSegmentId && activeTextareaRef.current) {
        const seg = segments.find((s) => s.id === editingSegmentId);
        if (seg && seg.kind === "markdown") {
          const el = activeTextareaRef.current;
          const pos = el.selectionStart ?? editingDraft.length;
          const partA = editingDraft.slice(0, pos).trimEnd();
          const partB = editingDraft.slice(pos).trimStart();
          const combined = [partA, tokenLine, partB].filter(Boolean).join("\n\n");

          const lines = note.content.split("\n");
          const nextContent = [
            ...lines.slice(0, seg.startLine),
            combined,
            ...lines.slice(seg.endLine + 1),
          ]
            .join("\n")
            .replace(/\n{3,}/g, "\n\n")
            .trim();

          setEditingSegmentId(null);
          setAutocompleteMode(null);
          onUpdateNote({ content: nextContent, sketches: nextSketches });
          return;
        }
      }

      // If in raw source mode, insert at cursor
      if (rawSourceMode && activeTextareaRef.current) {
        const el = activeTextareaRef.current;
        const pos = el.selectionStart ?? note.content.length;
        const before = note.content.slice(0, pos).trimEnd();
        const after = note.content.slice(pos).trimStart();
        const nextContent = [before, tokenLine, after].filter(Boolean).join("\n\n");
        onUpdateNote({ content: nextContent, sketches: nextSketches });
        return;
      }

      // If an explicit line index was passed, insert after that line
      if (typeof afterLineIndex === "number") {
        const lines = note.content.split("\n");
        const before = lines.slice(0, afterLineIndex + 1).join("\n").trimEnd();
        const after = lines.slice(afterLineIndex + 1).join("\n").trimStart();
        const nextContent = [before, tokenLine, after].filter(Boolean).join("\n\n");
        onUpdateNote({ content: nextContent, sketches: nextSketches });
        return;
      }

      // Default: append cleanly to the bottom of the unified paper
      const base = note.content.trimEnd();
      const nextContent = base ? `${base}\n\n${tokenLine}` : tokenLine;
      onUpdateNote({ content: nextContent, sketches: nextSketches });
    },
    [
      editingDraft,
      editingSegmentId,
      note.content,
      note.sketches,
      onUpdateNote,
      rawSourceMode,
      segments,
    ]
  );

  const appendNewTextParagraph = () => {
    commitActiveBlock();
    const placeholder = "";
    const base = note.content.trimEnd();
    const nextContent = base ? `${base}\n\nType here…` : "Type here…";
    void placeholder;
    onUpdateNote({ content: nextContent });
    setTimeout(() => {
      const nextSegs = parseUnifiedDocument(nextContent);
      const last = [...nextSegs].reverse().find((s) => s.kind === "markdown");
      if (last && last.kind === "markdown") {
        setEditingSegmentId(last.id);
        setEditingDraft("");
        setTimeout(() => activeTextareaRef.current?.focus(), 0);
      }
    }, 0);
  };

  /* ---------------------------------------------------------------------- */
  /* Formatting & Autocomplete Helpers                                      */
  /* ---------------------------------------------------------------------- */

  const detectAutocomplete = (text: string, cursorPos: number) => {
    const beforeCursor = text.slice(0, cursorPos);
    // Support typing `/sketch` inline just like Bear / Notion!
    if (/\/sketch\s$/i.test(beforeCursor)) {
      const cleaned = text.slice(0, cursorPos - 8) + text.slice(cursorPos);
      setEditingDraft(cleaned);
      setTimeout(() => insertInlineSketch(), 0);
      return;
    }

    const wikiMatch = beforeCursor.match(/\[\[([^[\]\n]*)$/);
    const citeMatch = beforeCursor.match(/\[@([a-zA-Z0-9_:-]*)$/);
    if (wikiMatch) {
      setAutocompleteMode("wikilink");
      setAutocompleteQuery(wikiMatch[1]);
    } else if (citeMatch) {
      setAutocompleteMode("citation");
      setAutocompleteQuery(citeMatch[1]);
    } else {
      setAutocompleteMode(null);
    }
  };

  const insertFormattingSnippet = (before: string, after = "") => {
    const el = activeTextareaRef.current;
    if (!el) {
      // No block currently focused: append to end of note and open editor
      const addition = `${before}${after}`;
      const base = note.content.trimEnd();
      const next = base ? `${base}\n\n${addition}` : addition;
      onUpdateNote({ content: next });
      return;
    }

    const sourceText = rawSourceMode ? note.content : editingDraft;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = sourceText.slice(start, end);
    const next =
      sourceText.slice(0, start) + before + selected + after + sourceText.slice(end);

    if (rawSourceMode) {
      onUpdateNote({ content: next });
    } else {
      setEditingDraft(next);
    }

    setTimeout(() => {
      el.focus();
      const pos = start + before.length + selected.length;
      el.setSelectionRange(pos, pos);
      autoResizeTextarea(el);
    }, 0);
  };

  const applyAutocomplete = (token: string) => {
    const el = activeTextareaRef.current;
    if (!el) return;
    const sourceText = rawSourceMode ? note.content : editingDraft;
    const cursor = el.selectionStart;
    const before = sourceText.slice(0, cursor);
    const after = sourceText.slice(cursor);

    let replaced = before;
    if (autocompleteMode === "wikilink") {
      replaced = before.replace(/\[\[([^[\]\n]*)$/, `[[${token}]]`);
    } else if (autocompleteMode === "citation") {
      replaced = before.replace(/\[@([a-zA-Z0-9_:-]*)$/, `[@${token}]`);
    }

    if (rawSourceMode) {
      onUpdateNote({ content: replaced + after });
    } else {
      setEditingDraft(replaced + after);
    }
    setAutocompleteMode(null);
    setTimeout(() => el.focus(), 0);
  };

  const toggleCheckboxAtLine = (globalLineIndex: number) => {
    const lines = note.content.split("\n");
    const target = lines[globalLineIndex];
    if (typeof target !== "string") return;
    if (/^\s*[-*]\s+\[ \]\s/.test(target)) {
      lines[globalLineIndex] = target.replace(/\[ \]/, "[x]");
    } else if (/^\s*[-*]\s+\[[xX]\]\s/.test(target)) {
      lines[globalLineIndex] = target.replace(/\[[xX]\]/, "[ ]");
    }
    onUpdateNote({ content: lines.join("\n") });
  };

  /* ---------------------------------------------------------------------- */
  /* Rich Markdown Renderer (Code fences, Tables, Tasks, Math, Links)       */
  /* ---------------------------------------------------------------------- */

  const renderInlineTokens = (line: string, keyPrefix: string) => {
    const tokenRegex =
      /(`[^`]+`|\$\$[^$\n]+?\$\$|\$(?!\s)[^$\n]+?(?<!\s)\$|\[\[[^[\]]+\]\]|\[@[a-zA-Z0-9_:-]+(?:,\s*p\.\s*\d+)?\]|\*\*\*[^*]+\*\*\*|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\(https?:\/\/[^)]+\)|(?:^|\s)#[a-zA-Z][a-zA-Z0-9_-]{1,30})/g;
    const parts = line.split(tokenRegex);

    return parts.map((part, idx) => {
      if (!part) return null;
      const k = `${keyPrefix}-${idx}`;

      if (part.startsWith("`") && part.endsWith("`")) {
        return (
          <code
            key={k}
            className="px-1.5 py-0.5 rounded-md font-mono text-[13px] bg-black/[0.06] dark:bg-white/[0.09]"
          >
            {part.slice(1, -1)}
          </code>
        );
      }

      if (part.startsWith("$$") && part.endsWith("$$") && part.length > 4) {
        return <LatexMath key={k} math={part.slice(2, -2)} displayMode />;
      }

      if (part.startsWith("$") && part.endsWith("$") && part.length > 2) {
        const inner = part.slice(1, -1).trim();
        if (!/^\d+(?:[.,]\d+)?$/.test(inner)) {
          return (
            <LatexMath
              key={k}
              math={inner}
              className={darkPaper ? "!text-slate-100" : "!text-slate-900"}
            />
          );
        }
      }

      if (part.startsWith("[[") && part.endsWith("]]")) {
        const inner = part.slice(2, -2);
        const [target, alias] = inner.split("|");
        const exists = allNotes.some(
          (n) => n.title.toLowerCase() === target.trim().toLowerCase()
        );
        return (
          <button
            key={k}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onNavigateNoteByTitle(target.trim());
            }}
            className={`inline font-medium underline underline-offset-3 decoration-1 transition-colors ${
              exists
                ? darkPaper
                  ? "text-[#7DD3FC] hover:text-white"
                  : "text-[#254EDB] hover:text-[#1E3A8A]"
                : darkPaper
                ? "text-amber-400 decoration-dashed"
                : "text-amber-700 decoration-dashed"
            }`}
          >
            {alias?.trim() || target.trim()}
          </button>
        );
      }

      if (part.startsWith("[@") && part.endsWith("]")) {
        const inner = part.slice(2, -1);
        const citeKey = inner.split(",")[0].trim();
        return (
          <button
            key={k}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenCitation(citeKey);
            }}
            className={`inline font-mono text-[12.5px] px-1 py-0.5 rounded transition-colors ${
              darkPaper
                ? "bg-blue-500/15 text-[#93C5FD] hover:bg-blue-500/25"
                : "bg-blue-600/10 text-[#254EDB] hover:bg-blue-600/15"
            }`}
          >
            [@{inner}]
          </button>
        );
      }

      if (part.startsWith("***") && part.endsWith("***")) {
        return (
          <strong key={k}>
            <em>{part.slice(3, -3)}</em>
          </strong>
        );
      }

      if (part.startsWith("**") && part.endsWith("**")) {
        return <strong key={k}>{part.slice(2, -2)}</strong>;
      }

      if (part.startsWith("*") && part.endsWith("*")) {
        return <em key={k}>{part.slice(1, -1)}</em>;
      }

      const mdLink = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
      if (mdLink) {
        return (
          <a
            key={k}
            href={mdLink[2]}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="underline text-[#254EDB] dark:text-[#60A5FA]"
          >
            {mdLink[1]}
          </a>
        );
      }

      if (/^\s?#[a-zA-Z][a-zA-Z0-9_-]{1,30}$/.test(part)) {
        const leading = part.startsWith(" ") ? " " : "";
        const tag = part.trim();
        return (
          <React.Fragment key={k}>
            {leading}
            <span
              className={`inline-block px-1.5 py-0.5 rounded-full text-[12px] font-medium ${
                darkPaper
                  ? "bg-white/10 text-slate-300"
                  : "bg-slate-900/[0.06] text-slate-700"
              }`}
            >
              {tag}
            </span>
          </React.Fragment>
        );
      }

      return <React.Fragment key={k}>{part}</React.Fragment>;
    });
  };

  const renderMarkdownSegment = (seg: Extract<DocSegment, { kind: "markdown" }>) => {
    const trimmedSeg = seg.text.trim();

    // 1. Standalone fenced code block
    if (trimmedSeg.startsWith("```") && trimmedSeg.endsWith("```") && trimmedSeg.length >= 6) {
      const rawLines = seg.text.split("\n");
      const lang = rawLines[0].trim().slice(3).trim();
      const codeBody = rawLines.slice(1, -1).join("\n");
      return (
        <div
          className="my-2 rounded-xl overflow-hidden border"
          style={{
            backgroundColor: palette.cardBg,
            borderColor: palette.border,
          }}
        >
          {lang && (
            <div
              className="px-3.5 py-1 text-[11px] font-mono uppercase tracking-wider border-b"
              style={{ color: palette.mutedText, borderColor: palette.border }}
            >
              {lang}
            </div>
          )}
          <pre className="p-3.5 overflow-x-auto font-mono text-[13px] leading-relaxed">
            <code>{codeBody}</code>
          </pre>
        </div>
      );
    }

    // 2. Markdown table block
    const rawLines = seg.text.split("\n");
    if (
      rawLines.length >= 2 &&
      rawLines[0].includes("|") &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(rawLines[1])
    ) {
      const parseRow = (r: string) =>
        r
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseRow(rawLines[0]);
      const rows = rawLines.slice(2).filter((r) => r.trim().includes("|")).map(parseRow);
      return (
        <div className="my-2 overflow-x-auto rounded-xl border" style={{ borderColor: palette.border }}>
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr style={{ backgroundColor: palette.cardBg }}>
                {headers.map((h, idx) => (
                  <th
                    key={idx}
                    className="px-3 py-2 font-semibold border-b"
                    style={{ borderColor: palette.border }}
                  >
                    {renderInlineTokens(h, `th-${seg.id}-${idx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, rIdx) => (
                <tr key={rIdx} className="border-b last:border-b-0" style={{ borderColor: palette.border }}>
                  {r.map((cell, cIdx) => (
                    <td key={cIdx} className="px-3 py-2">
                      {renderInlineTokens(cell, `td-${seg.id}-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    // 3. Split out multi-line $$...$$ display math blocks inside the segment
    const parts = seg.text.split(/(\$\$[\s\S]+?\$\$)/g);
    const elements: React.ReactNode[] = [];
    let runningLineOffset = 0;

    parts.forEach((part, pIdx) => {
      if (!part) return;
      if (part.startsWith("$$") && part.endsWith("$$") && part.length > 4) {
        elements.push(
          <LatexMath
            key={`math-${seg.id}-${pIdx}`}
            math={part.slice(2, -2)}
            displayMode
            className={darkPaper ? "!text-slate-100" : "!text-slate-900"}
          />
        );
        runningLineOffset += part.split("\n").length - 1;
        return;
      }

      const subLines = part.split("\n");
      subLines.forEach((line, lIdx) => {
        const globalLine = seg.startLine + runningLineOffset + lIdx;
        const k = `${seg.id}-${pIdx}-${lIdx}`;
        const t = line.trim();
        if (!t) return;

        if (/^(-{3,}|\*{3,})$/.test(t)) {
          elements.push(
            <hr key={k} className="my-3 border-t" style={{ borderColor: palette.border }} />
          );
          return;
        }
        if (t.startsWith("### ")) {
          elements.push(
            <h3 key={k} className="text-[17px] font-display font-semibold mt-3 mb-1">
              {renderInlineTokens(t.slice(4), `h3-${k}`)}
            </h3>
          );
          return;
        }
        if (t.startsWith("## ")) {
          elements.push(
            <h2 key={k} className="text-[20px] font-display font-semibold mt-4 mb-1.5">
              {renderInlineTokens(t.slice(3), `h2-${k}`)}
            </h2>
          );
          return;
        }
        if (t.startsWith("# ")) {
          elements.push(
            <h1 key={k} className="text-[23px] font-display font-bold mt-4 mb-2">
              {renderInlineTokens(t.slice(2), `h1-${k}`)}
            </h1>
          );
          return;
        }
        if (t.startsWith("> ")) {
          elements.push(
            <blockquote
              key={k}
              className="my-1.5 pl-3.5 pr-3 py-2 rounded-r-lg border-l-3 italic"
              style={{
                backgroundColor: palette.cardBg,
                borderLeftColor: "#254EDB",
              }}
            >
              {renderInlineTokens(t.slice(2), `q-${k}`)}
            </blockquote>
          );
          return;
        }

        // Interactive Task Checkbox (- [ ] / - [x])
        const taskMatch = t.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
        if (taskMatch) {
          const checked = taskMatch[1].toLowerCase() === "x";
          elements.push(
            <div key={k} className="flex items-start gap-2.5 my-1 pl-0.5 text-[15.5px] leading-7">
              <input
                type="checkbox"
                checked={checked}
                onClick={(e) => e.stopPropagation()}
                onChange={() => toggleCheckboxAtLine(globalLine)}
                className="mt-1.5 w-4 h-4 rounded accent-[#254EDB] cursor-pointer shrink-0"
              />
              <span className={checked ? "line-through opacity-60" : ""}>
                {renderInlineTokens(taskMatch[2], `chk-${k}`)}
              </span>
            </div>
          );
          return;
        }

        if (t.startsWith("- ") || t.startsWith("* ")) {
          elements.push(
            <div key={k} className="flex items-start gap-2.5 my-1 pl-1 text-[15.5px] leading-7">
              <span style={{ color: palette.mutedText }} className="select-none">
                •
              </span>
              <span>{renderInlineTokens(t.slice(2), `li-${k}`)}</span>
            </div>
          );
          return;
        }

        if (/^\d+\.\s/.test(t)) {
          const num = t.match(/^(\d+\.)\s/)?.[1] ?? "1.";
          const rest = t.replace(/^\d+\.\s/, "");
          elements.push(
            <div key={k} className="flex items-start gap-2 my-1 pl-1 text-[15.5px] leading-7">
              <span
                style={{ color: palette.mutedText }}
                className="font-mono text-xs mt-1.5 tabular-nums shrink-0"
              >
                {num}
              </span>
              <span>{renderInlineTokens(rest, `ol-${k}`)}</span>
            </div>
          );
          return;
        }

        elements.push(
          <p key={k} className="text-[15.5px] leading-7 my-1">
            {renderInlineTokens(line, `p-${k}`)}
          </p>
        );
      });

      runningLineOffset += subLines.length - 1;
    });

    return elements;
  };

  /* ---------------------------------------------------------------------- */
  /* Autocomplete Suggestions                                               */
  /* ---------------------------------------------------------------------- */

  const wikiSuggestions = useMemo(() => {
    const q = autocompleteQuery.toLowerCase();
    return allNotes
      .filter((n) => n.id !== note.id && n.title.toLowerCase().includes(q))
      .slice(0, 6);
  }, [allNotes, note.id, autocompleteQuery]);

  const citationSuggestions = useMemo(() => {
    const q = autocompleteQuery.toLowerCase();
    return citations
      .filter(
        (c) =>
          c.citeKey.toLowerCase().includes(q) || c.title.toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [citations, autocompleteQuery]);

  const activeDraftMath = useMemo(
    () => (editingSegmentId ? extractLatexExpressions(editingDraft) : []),
    [editingDraft, editingSegmentId]
  );

  /* ---------------------------------------------------------------------- */
  /* Sketch OCR Handler (Inserts LaTeX/Markdown right below that sketch!)   */
  /* ---------------------------------------------------------------------- */

  const handleSketchOcr = async (
    sketchId: string,
    lineIndex: number,
    imageBase64: string,
    insertBelow: boolean
  ) => {
    const res = await onRunOcrImage(imageBase64);
    if (!res) return;

    const sk = note.sketches?.[sketchId];
    const nextSketches = sk
      ? {
          ...(note.sketches ?? {}),
          [sketchId]: { ...sk, ocrText: res.transcript },
        }
      : note.sketches;

    if (insertBelow && res.transcript.trim()) {
      const lines = note.content.split("\n");
      const before = lines.slice(0, lineIndex + 1).join("\n");
      const after = lines.slice(lineIndex + 1).join("\n").trimStart();
      const nextContent = [before, res.transcript.trim(), after]
        .filter(Boolean)
        .join("\n\n");
      onUpdateNote({ content: nextContent, sketches: nextSketches });
    } else if (nextSketches) {
      onUpdateNote({ sketches: nextSketches });
    }
  };

  const handleDeleteSketch = (sketchId: string, lineIndex: number) => {
    const lines = note.content.split("\n");
    lines.splice(lineIndex, 1);
    const nextSketches = { ...(note.sketches ?? {}) };
    delete nextSketches[sketchId];
    if (activeSketch?.sketchId === sketchId) {
      onActivateSketch(null);
    }
    onUpdateNote({
      content: lines.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
      sketches: nextSketches,
    });
  };

  return (
    <div className="flex flex-col h-full overflow-hidden bg-[#EDF0F5] dark:bg-[#0D1017]">
      {/* Unified Apple Pencil + Bear Formatting Toolbelt */}
      <PencilToolbelt
        tool={tool}
        color={color}
        strokeWidth={strokeWidth}
        palmRejection={palmRejection}
        pencilDetected={pencilDetected}
        activeSketch={activeSketch}
        isOcrRunning={isOcrRunning}
        isFullScreen={isFullScreen}
        onToggleFullScreen={onToggleFullScreen}
        onSelectTool={onSelectTool}
        onSelectColor={onSelectColor}
        onSelectWidth={onSelectWidth}
        onTogglePalmRejection={onTogglePalmRejection}
        onInsertSketch={() => insertInlineSketch()}
        onOpenPencilSettings={onOpenPencilSettings}
      />

      {/* Slim Bear Markdown & iPad Research Math Bar (collapsible in Full Screen mode) */}
      {(!isFullScreen || !hideFormatBarInFull) && (
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-1 bg-[#F8FAFC] dark:bg-[#11161F] border-b border-[#E2E6EC] dark:border-[#242B38]">
        <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insertFormattingSnippet("## ")}
            title="Section Heading"
            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800"
          >
            <Heading2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insertFormattingSnippet("**", "**")}
            title="Bold"
            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800"
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insertFormattingSnippet("*", "*")}
            title="Italic"
            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800"
          >
            <Italic className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insertFormattingSnippet("- [ ] ")}
            title="Interactive Task Item"
            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800"
          >
            <CheckSquare className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insertFormattingSnippet("`", "`")}
            title="Inline Code"
            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800"
          >
            <Code2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insertFormattingSnippet("> ")}
            title="Quote / Research Callout"
            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800"
          >
            <Quote className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insertFormattingSnippet("$", "$")}
            title="Inline LaTeX ($...$)"
            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800"
          >
            <Sigma className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => insertFormattingSnippet("\n$$\n", "\n$$\n")}
            title="Display LaTeX Equation Block"
            className="min-h-[34px] px-2 flex items-center justify-center rounded-md font-mono text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800"
          >
            $$
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setShowMathRibbon((v) => !v)}
            className={`min-h-[34px] px-2 flex items-center gap-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
              showMathRibbon
                ? "bg-blue-100 dark:bg-blue-950/50 text-[#254EDB] dark:text-[#60A5FA]"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800"
            }`}
          >
            <span>Math Keys</span>
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              insertFormattingSnippet("[[");
              setAutocompleteMode("wikilink");
              setAutocompleteQuery("");
            }}
            className="min-h-[34px] px-2 flex items-center gap-1 rounded-md text-xs font-medium text-[#254EDB] dark:text-[#60A5FA] hover:bg-blue-50 dark:hover:bg-blue-950/30 whitespace-nowrap"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>[[Link]]</span>
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              insertFormattingSnippet("[@");
              setAutocompleteMode("citation");
              setAutocompleteQuery("");
            }}
            className="min-h-[34px] px-2 flex items-center gap-1 rounded-md text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>[@Cite]</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <span className="hidden md:inline text-[11px] font-mono text-slate-400 tabular-nums">
            {wordCount} words
          </span>
          <button
            type="button"
            onClick={() => {
              commitActiveBlock();
              setRawSourceMode((m) => !m);
            }}
            title={
              rawSourceMode
                ? "Switch back to Unified Bear Paper (Markdown + inline Pencil sketches)"
                : "Inspect raw Markdown source"
            }
            className="min-h-[32px] px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 bg-white dark:bg-[#1C2331] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-[#254EDB] transition-colors"
          >
            {rawSourceMode ? (
              <>
                <Eye className="w-3.5 h-3.5 text-[#254EDB]" />
                <span>Bear Paper</span>
              </>
            ) : (
              <>
                <Edit3 className="w-3.5 h-3.5" />
                <span>Source</span>
              </>
            )}
          </button>

          {isFullScreen && (
            <button
              type="button"
              onClick={() => setHideFormatBarInFull(true)}
              title="Hide formatting bar for maximum paper area"
              className="min-h-[32px] px-2 rounded-md text-xs text-slate-500 hover:bg-slate-200/60 dark:hover:bg-slate-800 flex items-center gap-1"
            >
              <ChevronUp className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Pure Paper</span>
            </button>
          )}
        </div>
      </div>
      )}

      {isFullScreen && hideFormatBarInFull && (
        <div className="fixed bottom-4 right-4 z-30 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setHideFormatBarInFull(false)}
            className="px-2.5 py-1.5 rounded-full text-xs font-medium bg-white/90 dark:bg-[#181E29]/90 backdrop-blur-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 shadow-md flex items-center gap-1"
          >
            <ChevronDown className="w-3.5 h-3.5" />
            <span>Format Bar</span>
          </button>
          {onToggleFullScreen && (
            <button
              type="button"
              onClick={onToggleFullScreen}
              className="px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-900/90 dark:bg-slate-100/90 backdrop-blur-md text-white dark:text-slate-900 shadow-md flex items-center gap-1.5"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>Exit Full Screen</span>
            </button>
          )}
        </div>
      )}

      {/* Collapsible iPad Virtual-Keyboard Math Symbol Ribbon */}
      {showMathRibbon && (
        <div className="flex items-center gap-1 px-3 sm:px-4 py-1.5 overflow-x-auto bg-slate-50 dark:bg-[#141A24] border-b border-[#E2E6EC] dark:border-[#242B38]">
          <span className="text-[11px] font-medium text-slate-400 mr-1 shrink-0">LaTeX:</span>
          {MATH_QUICK_SYMBOLS.map((sym) => (
            <button
              key={sym.label}
              type="button"
              title={sym.title}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertFormattingSnippet(sym.before, sym.after ?? "")}
              className="min-h-[32px] px-2.5 rounded-md bg-white dark:bg-[#1D2534] border border-slate-200 dark:border-slate-700 font-mono text-xs text-slate-800 dark:text-slate-100 hover:border-[#254EDB] shrink-0"
            >
              {sym.label}
            </button>
          ))}
        </div>
      )}

      {/* Scrollable Single Unified Bear Paper Sheet */}
      <div
        className={`relative flex-1 overflow-y-auto ${
          isFullScreen ? "px-2 sm:px-8 py-3 sm:py-6" : "px-2 sm:px-6 py-4 sm:py-7"
        }`}
      >
        <article
          onContextMenu={(e) => {
            if (document.documentElement.classList.contains("is-pen-active")) {
              e.preventDefault();
            }
          }}
          style={{
            ...paperBgStyle,
            color: palette.text,
            borderColor: palette.border,
          }}
          className={`relative mx-auto w-full ${
            isFullScreen ? "max-w-[1040px]" : "max-w-[840px]"
          } min-h-full rounded-2xl shadow-sm border px-5 sm:px-12 py-7 sm:py-10 transition-colors`}
        >
          {/* Optional Lined / Cornell Left Margin Rule */}
          {(note.paperTemplate === "lined" || note.paperTemplate === "cornell") &&
            note.showMarginLine && (
              <div
                className="pointer-events-none absolute top-0 bottom-0 left-9 sm:left-16 w-[1.5px]"
                style={{ backgroundColor: palette.margin, opacity: 0.65 }}
              />
            )}

          <div
            className={
              (note.paperTemplate === "lined" || note.paperTemplate === "cornell") &&
              note.showMarginLine
                ? "sm:pl-8"
                : ""
            }
          >
            {/* Bear-Style Inline Paper Title & Tags */}
            <header className="mb-5 pb-3 border-b" style={{ borderColor: palette.border }}>
              <input
                type="text"
                value={note.title}
                onChange={(e) => onUpdateNote({ title: e.target.value })}
                placeholder="Untitled Research Note"
                className="w-full text-2xl sm:text-[28px] font-display font-bold bg-transparent outline-none tracking-tight"
                style={{ color: palette.text }}
              />
              <div
                className="mt-1.5 flex flex-wrap items-center gap-2 text-xs"
                style={{ color: palette.mutedText }}
              >
                <span>{note.folder}</span>
                <span>·</span>
                <span className="capitalize">{note.paperTemplate} paper</span>
                {note.tags.length > 0 && (
                  <>
                    <span>·</span>
                    <div className="flex flex-wrap items-center gap-1">
                      {note.tags.map((t) => (
                        <span
                          key={t}
                          className="px-2 py-0.5 rounded-full text-[11px] font-medium"
                          style={{ backgroundColor: palette.cardBg }}
                        >
                          #{t}
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </header>

            {rawSourceMode ? (
              <textarea
                ref={activeTextareaRef}
                value={note.content}
                onChange={(e) => {
                  onUpdateNote({ content: e.target.value });
                  detectAutocomplete(e.target.value, e.target.selectionStart);
                }}
                placeholder="Write Markdown notes… Insert inline Apple Pencil sketches anytime with '+ Sketch' or type /sketch."
                className="w-full min-h-[520px] resize-y bg-transparent font-mono text-[13.5px] leading-7 outline-none"
                style={{ color: palette.text }}
              />
            ) : (
              <div className="space-y-1">
                {segments.map((seg) => {
                  if (seg.kind === "sketch") {
                    const skData: SketchBlockData = note.sketches?.[seg.sketchId] ?? {
                      id: seg.sketchId,
                      height: 260,
                      strokes: [],
                      createdAt: Date.now(),
                    };
                    return (
                      <InlineSketchBlock
                        key={seg.id}
                        sketch={skData}
                        isActive={activeSketch?.sketchId === seg.sketchId}
                        tool={tool}
                        color={color}
                        strokeWidth={strokeWidth}
                        paperTint={note.paperTint}
                        palmRejection={palmRejection}
                        pencilSettings={pencilSettings}
                        isOcrRunning={isOcrRunning}
                        onActivate={(ctrl) => {
                          if (editingSegmentId) commitActiveBlock();
                          onActivateSketch(ctrl);
                        }}
                        onChangeSketch={(updatedSketch) =>
                          onUpdateNote({
                            sketches: {
                              ...(note.sketches ?? {}),
                              [seg.sketchId]: updatedSketch,
                            },
                          })
                        }
                        onDeleteSketch={() => handleDeleteSketch(seg.sketchId, seg.lineIndex)}
                        onRunSketchOcr={(png, insertBelow) =>
                          handleSketchOcr(seg.sketchId, seg.lineIndex, png, insertBelow)
                        }
                        onDetectedApplePencil={onDetectedApplePencil}
                        onGestureNotice={onGestureNotice}
                      />
                    );
                  }

                  const isEditingThis = editingSegmentId === seg.id;
                  if (isEditingThis) {
                    return (
                      <div
                        key={seg.id}
                        className="my-1.5 rounded-xl px-3 py-2 ring-1 ring-[#254EDB]/50"
                        style={{ backgroundColor: palette.cardBg }}
                      >
                        <textarea
                          ref={activeTextareaRef}
                          value={editingDraft}
                          onChange={(e) => {
                            setEditingDraft(e.target.value);
                            autoResizeTextarea(e.target);
                            detectAutocomplete(e.target.value, e.target.selectionStart);
                          }}
                          onBlur={() => {
                            // Delay slightly so autocomplete button clicks register first
                            setTimeout(() => {
                              if (
                                document.activeElement !== activeTextareaRef.current
                              ) {
                                commitActiveBlock();
                              }
                            }, 140);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.preventDefault();
                              commitActiveBlock();
                            }
                          }}
                          placeholder="Write Markdown, $LaTeX$, [[Wiki-Link]], [@Citation], or type /sketch…"
                          className="w-full resize-none bg-transparent font-mono text-[14px] leading-7 outline-none"
                          style={{ color: palette.text }}
                        />

                        {activeDraftMath.length > 0 && (
                          <div
                            className="mt-2 pt-2 border-t flex flex-wrap items-center gap-4 text-sm"
                            style={{ borderColor: palette.border }}
                          >
                            <span
                              className="text-[10px] font-mono uppercase tracking-wider"
                              style={{ color: palette.mutedText }}
                            >
                              Live Math:
                            </span>
                            {activeDraftMath.map((item, idx) => (
                              <LatexMath
                                key={`${idx}-${item.math}`}
                                math={item.math}
                                displayMode={false}
                                className={darkPaper ? "!text-slate-100" : "!text-slate-900"}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  }

                  return (
                    <div
                      key={seg.id}
                      className={`group/block relative ${
                        palmRejection || pencilDetected ? "select-none" : ""
                      }`}
                    >
                      <div
                        onClick={() => beginEditSegment(seg)}
                        className="rounded-lg px-2 -mx-2 py-0.5 cursor-text transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
                      >
                        {renderMarkdownSegment(seg)}
                      </div>

                      {/* Subtle Bear-style between-block "+ Sketch" insertion pill on hover */}
                      <div className="h-2 flex items-center justify-end opacity-0 group-hover/block:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() => insertInlineSketch(seg.endLine)}
                          className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/90 dark:bg-[#1B2230]/90 border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-[#254EDB] shadow-2xs flex items-center gap-1"
                        >
                          <PenTool className="w-2.5 h-2.5" />
                          <span>+ Sketch below</span>
                        </button>
                      </div>
                    </div>
                  );
                })}

                {/* Open Paper Tail: Tap to write Markdown, or touch with Apple Pencil to immediately sketch! */}
                <div
                  onPointerDown={(e) => {
                    if (e.pointerType === "pen" && pencilSettings.tapBelowToSketch) {
                      e.preventDefault();
                      onDetectedApplePencil();
                      insertInlineSketch();
                      onGestureNotice("Inserted inline sketch block");
                    }
                  }}
                  onClick={() => {
                    if (document.documentElement.classList.contains("is-pen-active")) {
                      return;
                    }
                    if (!editingSegmentId) {
                      appendNewTextParagraph();
                    }
                  }}
                  className="mt-4 min-h-[130px] select-none rounded-xl border border-dashed flex flex-col items-center justify-center gap-2 cursor-text transition-colors hover:bg-black/[0.015] dark:hover:bg-white/[0.02]"
                  style={{ borderColor: palette.border }}
                >
                  <div
                    className="flex flex-wrap items-center justify-center gap-3 text-xs"
                    style={{ color: palette.mutedText }}
                  >
                    <span className="flex items-center gap-1">
                      <Plus className="w-3.5 h-3.5" />
                      Tap to continue typing Markdown
                    </span>
                    <span>·</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        insertInlineSketch();
                      }}
                      className="px-2.5 py-1 rounded-lg font-medium text-[#254EDB] dark:text-[#60A5FA] bg-blue-500/10 hover:bg-blue-500/15 flex items-center gap-1.5"
                    >
                      <PenTool className="w-3 h-3" />
                      <span>Add Inline Pencil Sketch</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Cited Bibliography Footer on the Same Paper */}
            {usedCitations.length > 0 && (
              <footer
                className="mt-10 pt-5 border-t"
                style={{ borderColor: palette.border }}
              >
                <h4
                  className="text-xs font-semibold uppercase tracking-wider mb-2.5"
                  style={{ color: palette.mutedText }}
                >
                  References Cited on This Sheet ({usedCitations.length})
                </h4>
                <ul className="space-y-2 text-xs leading-relaxed">
                  {usedCitations.map((cit) => (
                    <li key={cit.id}>
                      <button
                        type="button"
                        onClick={() => onOpenCitation(cit.citeKey)}
                        className="font-mono text-[#254EDB] dark:text-[#93C5FD] hover:underline mr-1.5"
                      >
                        [@{cit.citeKey}]
                      </button>
                      <span style={{ color: palette.mutedText }}>
                        {formatCitation(cit, "apa")}
                      </span>
                    </li>
                  ))}
                </ul>
              </footer>
            )}
          </div>
        </article>

        {/* Floating Wiki-Link & Citation Autocomplete Popover */}
        {autocompleteMode && (
          <div className="fixed left-1/2 -translate-x-1/2 bottom-8 z-40 w-80 bg-white dark:bg-[#1A202C] border border-[#E2E6EC] dark:border-[#2C3444] rounded-xl shadow-2xl p-1.5">
            <div className="px-2.5 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {autocompleteMode === "wikilink"
                ? "Link to Research Note"
                : "Insert Academic Citation"}
            </div>

            {autocompleteMode === "wikilink" ? (
              <div className="max-h-48 overflow-y-auto">
                {wikiSuggestions.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applyAutocomplete(item.title)}
                    className="w-full text-left px-2.5 py-2 rounded-lg text-xs hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2"
                  >
                    <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {item.title}
                    </span>
                    <span className="text-[11px] text-slate-400 shrink-0">
                      {item.folder}
                    </span>
                  </button>
                ))}
                {autocompleteQuery.trim() && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => applyAutocomplete(autocompleteQuery.trim())}
                    className="w-full text-left px-2.5 py-2 rounded-lg text-xs text-[#254EDB] dark:text-[#60A5FA] hover:bg-blue-50 dark:hover:bg-blue-950/30 font-medium"
                  >
                    Create link [[{autocompleteQuery.trim()}]]
                  </button>
                )}
              </div>
            ) : (
              <div className="max-h-48 overflow-y-auto">
                {citationSuggestions.length === 0 ? (
                  <div className="px-2.5 py-2 text-xs text-slate-400">
                    No matching citations in library.
                  </div>
                ) : (
                  citationSuggestions.map((cit) => (
                    <button
                      key={cit.id}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => applyAutocomplete(cit.citeKey)}
                      className="w-full text-left px-2.5 py-2 rounded-lg text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <div className="font-mono text-[#254EDB] dark:text-[#93C5FD]">
                        @{cit.citeKey}
                      </div>
                      <div className="text-slate-700 dark:text-slate-300 truncate">
                        {cit.title} ({cit.year})
                      </div>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
