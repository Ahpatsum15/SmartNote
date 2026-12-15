import React, { useState } from "react";
import { Check, Copy, FileDown, FileText, Share2, X } from "lucide-react";
import { CitationEntry, ResearchNote } from "../types/vault";
import { noteToObsidianMarkdown } from "../lib/markdown";
import { downloadMarkdownFile, exportNoteToPdf } from "../lib/pdfExport";

interface ShareExportModalProps {
  isOpen: boolean;
  note: ResearchNote | undefined;
  citations: CitationEntry[];
  onClose: () => void;
  onNotify: (msg: string) => void;
}

export const ShareExportModal: React.FC<ShareExportModalProps> = ({
  isOpen,
  note,
  citations,
  onClose,
  onNotify,
}) => {
  const [copied, setCopied] = useState(false);

  if (!isOpen || !note) return null;

  const handleCopyMarkdown = async () => {
    const md = noteToObsidianMarkdown(note, citations);
    await navigator.clipboard.writeText(md);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
    onNotify("Copied Markdown note and references to clipboard.");
  };

  const handleWebShare = async () => {
    const md = noteToObsidianMarkdown(note, citations);
    if (navigator.share) {
      try {
        await navigator.share({
          title: note.title,
          text: md,
        });
        return;
      } catch {
        // Fallback to clipboard copy if user cancelled native share
      }
    }
    await handleCopyMarkdown();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-[#11161F] border border-[#E2E6EC] dark:border-[#242B38] rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E2E6EC] dark:border-[#242B38]">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Export &amp; Share Note
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate max-w-[280px]">
              {note.title}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <button
            type="button"
            onClick={async () => {
              await exportNoteToPdf(note, citations);
              onNotify("Exported unified PDF with Bear layout, inline sketches, and citations.");
              onClose();
            }}
            className="w-full min-h-[52px] px-4 py-3 rounded-xl bg-[#254EDB] text-white hover:bg-[#1E40AF] flex items-center justify-between transition-colors"
          >
            <span className="flex items-center gap-3 text-left">
              <FileDown className="w-5 h-5 shrink-0" />
              <span>
                <span className="block text-sm font-semibold">Download PDF Sheet</span>
                <span className="block text-[11px] text-blue-100">
                  Includes {note.paperTemplate} paper, ink drawings, notes &amp; bibliography
                </span>
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={async () => {
              await downloadMarkdownFile(note, citations);
              onNotify("Exported Obsidian-compatible .md file.");
              onClose();
            }}
            className="w-full min-h-[52px] px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-[#161B24] flex items-center justify-between transition-colors"
          >
            <span className="flex items-center gap-3 text-left">
              <FileText className="w-5 h-5 text-slate-600 dark:text-slate-300 shrink-0" />
              <span>
                <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Download Obsidian Markdown (.md)
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  YAML frontmatter, [[wiki-links]], OCR transcript &amp; references
                </span>
              </span>
            </span>
          </button>

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleCopyMarkdown}
              className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-[#161B24] text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center justify-center gap-2"
            >
              {copied ? (
                <Check className="w-4 h-4 text-emerald-600" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
              <span>{copied ? "Copied" : "Copy Digest"}</span>
            </button>

            <button
              type="button"
              onClick={handleWebShare}
              className="min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-[#161B24] text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center justify-center gap-2"
            >
              <Share2 className="w-4 h-4" />
              <span>Share Sheet</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
