import React from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  FileText,
  Sparkles,
  Plus,
  X,
} from "lucide-react";
import {
  BacklinkMatch,
  PaperSpacing,
  PaperTemplate,
  PaperTint,
  ResearchNote,
} from "../types/vault";
import { extractWikiLinks } from "../lib/markdown";
import { LatexMath } from "./LatexMath";

interface NoteInspectorProps {
  note: ResearchNote;
  allNotes: ResearchNote[];
  backlinks: BacklinkMatch[];
  onUpdatePaper: (patch: Partial<ResearchNote>) => void;
  onNavigateNoteById: (id: string) => void;
  onNavigateNoteByTitle: (title: string) => void;
  onInsertOcrIntoMarkdown: () => void;
  onLinkMention: (sourceNoteId: string) => void;
  isDrawerOpen?: boolean;
  onCloseDrawer?: () => void;
}

const TEMPLATES: Array<{ id: PaperTemplate; label: string }> = [
  { id: "grid", label: "Grid" },
  { id: "dotted", label: "Dotted" },
  { id: "lined", label: "Lined" },
  { id: "cornell", label: "Cornell" },
  { id: "blank", label: "Blank" },
];

const TINTS: Array<{ id: PaperTint; label: string; swatch: string }> = [
  { id: "cream", label: "Cream", swatch: "#FAF8F3" },
  { id: "white", label: "White", swatch: "#FFFFFF" },
  { id: "slate", label: "Slate", swatch: "#F1F5F9" },
  { id: "midnight", label: "Dark", swatch: "#181A1F" },
];

export const NoteInspector: React.FC<NoteInspectorProps> = ({
  note,
  allNotes,
  backlinks,
  onUpdatePaper,
  onNavigateNoteById,
  onNavigateNoteByTitle,
  onInsertOcrIntoMarkdown,
  onLinkMention,
  isDrawerOpen = false,
  onCloseDrawer,
}) => {
  const outgoingTitles = extractWikiLinks(`${note.content}\n${note.ocrText}`);

  return (
    <>
      {isDrawerOpen && (
        <div
          onClick={onCloseDrawer}
          className="fixed inset-0 z-30 bg-slate-950/40 xl:hidden"
        />
      )}
      <aside
        className={`${
          isDrawerOpen
            ? "fixed inset-y-0 right-0 z-40 w-80 shadow-2xl flex flex-col"
            : "hidden xl:block xl:w-72"
        } shrink-0 border-l border-[#E2E6EC] dark:border-[#242B38] bg-white dark:bg-[#11161F] overflow-y-auto p-4 space-y-6`}
      >
        {isDrawerOpen && (
          <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800 xl:hidden">
            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Page &amp; Links Inspector
            </span>
            <button
              type="button"
              onClick={onCloseDrawer}
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      {/* Paper Layout Customizer */}
      <section>
        <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-3">
          Paper Layout
        </h3>
        <div className="grid grid-cols-3 gap-1.5 mb-3">
          {TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => onUpdatePaper({ paperTemplate: tpl.id })}
              className={`py-2 px-2 rounded-lg text-xs font-medium border transition-colors ${
                note.paperTemplate === tpl.id
                  ? "border-[#254EDB] bg-blue-50/70 dark:bg-blue-950/30 text-[#254EDB] dark:text-[#60A5FA]"
                  : "border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/50"
              }`}
            >
              {tpl.label}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2 mb-3">
          <span className="text-xs text-slate-500 dark:text-slate-400">Surface Tint</span>
          <div className="flex items-center gap-1.5">
            {TINTS.map((t) => (
              <button
                key={t.id}
                type="button"
                title={t.label}
                onClick={() => onUpdatePaper({ paperTint: t.id })}
                className={`w-6 h-6 rounded-full border transition-transform ${
                  note.paperTint === t.id
                    ? "scale-110 ring-2 ring-[#254EDB]"
                    : "border-slate-300 dark:border-slate-700"
                }`}
                style={{ backgroundColor: t.swatch }}
              />
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 mb-2.5">
          <span className="text-xs text-slate-500 dark:text-slate-400">Grid Spacing</span>
          <select
            value={note.paperSpacing}
            onChange={(e) =>
              onUpdatePaper({ paperSpacing: e.target.value as PaperSpacing })
            }
            className="text-xs px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-transparent text-slate-700 dark:text-slate-200"
          >
            <option value="compact">Compact</option>
            <option value="medium">Medium</option>
            <option value="wide">Wide</option>
          </select>
        </div>

        {note.paperTemplate === "lined" && (
          <label className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300 cursor-pointer pt-1">
            <span>Left Margin Rule</span>
            <input
              type="checkbox"
              checked={note.showMarginLine}
              onChange={(e) => onUpdatePaper({ showMarginLine: e.target.checked })}
              className="rounded accent-[#254EDB]"
            />
          </label>
        )}
      </section>

      {/* Handwritten OCR Transcript */}
      <section className="pt-4 border-t border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Handwriting OCR Index
          </h3>
          {note.ocrText && (
            <button
              type="button"
              onClick={onInsertOcrIntoMarkdown}
              className="text-[11px] font-medium text-[#254EDB] dark:text-[#60A5FA] hover:underline flex items-center gap-0.5"
            >
              <Plus className="w-3 h-3" />
              <span>Copy to MD</span>
            </button>
          )}
        </div>

        {note.ocrText ? (
          <div className="space-y-2">
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-[#161B24] p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
              {note.ocrText}
            </p>
            {note.ocrEquations.length > 0 && (
              <div className="space-y-1.5 p-2.5 rounded-lg bg-slate-50 dark:bg-[#161B24] border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Detected Equations
                </div>
                <div className="space-y-1 overflow-x-auto">
                  {note.ocrEquations.map((eq, idx) => (
                    <div key={idx} className="text-xs">
                      <LatexMath math={eq.replace(/^\$\$|\$\$$|^\$|\$$/g, "")} />
                    </div>
                  ))}
                </div>
              </div>
            )}
            {note.ocrKeywords.length > 0 && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Indexed terms: {note.ocrKeywords.join(" · ")}
              </p>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-400 leading-relaxed">
            Sketch or write on the paper sheet, then click{" "}
            <span className="font-medium text-slate-600 dark:text-slate-300">
              OCR Handwriting
            </span>{" "}
            to index ink for full-text and semantic search.
          </p>
        )}
      </section>

      {/* Bi-directional Backlinks */}
      <section className="pt-4 border-t border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Linked References
          </h3>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            {backlinks.length}
          </span>
        </div>

        {backlinks.length === 0 ? (
          <p className="text-xs text-slate-400">
            No incoming links yet. Reference{" "}
            <span className="font-mono">[[{note.title}]]</span> from another note.
          </p>
        ) : (
          <div className="space-y-2.5">
            {backlinks.map((bl) => (
              <div
                key={`${bl.sourceNoteId}-${bl.isUnlinkedMention ? "u" : "l"}`}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <button
                    type="button"
                    onClick={() => onNavigateNoteById(bl.sourceNoteId)}
                    className="text-xs font-medium text-[#254EDB] dark:text-[#60A5FA] hover:underline flex items-center gap-1 truncate"
                  >
                    <ArrowDownLeft className="w-3 h-3 shrink-0" />
                    <span className="truncate">{bl.sourceTitle}</span>
                  </button>
                  {bl.isUnlinkedMention && (
                    <button
                      type="button"
                      onClick={() => onLinkMention(bl.sourceNoteId)}
                      className="text-[11px] text-amber-700 dark:text-amber-400 hover:underline shrink-0"
                    >
                      Link
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-3 leading-relaxed">
                  {bl.contextSnippet}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Outgoing Links */}
      <section className="pt-4 border-t border-slate-200 dark:border-slate-800">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Outgoing Links
          </h3>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            {outgoingTitles.length}
          </span>
        </div>

        {outgoingTitles.length === 0 ? (
          <p className="text-xs text-slate-400">No outgoing [[wiki-links]].</p>
        ) : (
          <div className="space-y-1">
            {outgoingTitles.map((title) => {
              const found = allNotes.find(
                (n) => n.title.toLowerCase() === title.toLowerCase()
              );
              return (
                <button
                  key={title}
                  type="button"
                  onClick={() => onNavigateNoteByTitle(title)}
                  className="w-full text-left px-2 py-1.5 rounded-md text-xs hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2"
                >
                  <span className="flex items-center gap-1.5 truncate text-slate-700 dark:text-slate-200">
                    <ArrowUpRight className="w-3 h-3 text-slate-400 shrink-0" />
                    <span className="truncate">{title}</span>
                  </span>
                  {!found && (
                    <span className="text-[10px] text-amber-600 dark:text-amber-400 shrink-0">
                      Create
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </section>
      </aside>
    </>
  );
};
