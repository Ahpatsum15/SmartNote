import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { CitationEntry } from "../types/vault";
import { formatCitation, parseBibtexEntries } from "../lib/markdown";
import { parseSmartCitation } from "../lib/aiClient";
import { exportOrShareFile } from "../lib/fileExport";

interface CitationsViewProps {
  citations: CitationEntry[];
  initialSearch?: string;
  onAddCitation: (entry: CitationEntry) => void;
  onDeleteCitation: (id: string) => void;
  onInsertCiteIntoActiveNote: (citeKey: string) => void;
}

export const CitationsView: React.FC<CitationsViewProps> = ({
  citations,
  initialSearch = "",
  onAddCitation,
  onDeleteCitation,
  onInsertCiteIntoActiveNote,
}) => {
  const [search, setSearch] = useState(initialSearch);
  useEffect(() => {
    if (initialSearch) setSearch(initialSearch);
  }, [initialSearch]);
  const [style, setStyle] = useState<"apa" | "ieee" | "chicago" | "bibtex">("apa");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [rawSmartInput, setRawSmartInput] = useState("");
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const bibInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return citations;
    return citations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.citeKey.toLowerCase().includes(q) ||
        c.authors.some((a) => a.toLowerCase().includes(q)) ||
        c.venue.toLowerCase().includes(q)
    );
  }, [citations, search]);

  const handleCopy = async (entry: CitationEntry) => {
    const formatted = formatCitation(entry, style);
    await navigator.clipboard.writeText(formatted);
    setCopiedId(entry.id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handleSmartParse = async () => {
    if (!rawSmartInput.trim()) return;
    setIsParsing(true);
    setParseError(null);

    try {
      // Try fast local BibTeX parse first if it looks like @article{...}
      if (rawSmartInput.trim().startsWith("@")) {
        const parsedBib = parseBibtexEntries(rawSmartInput);
        if (parsedBib.length > 0) {
          for (const item of parsedBib) {
            onAddCitation({
              ...item,
              id: `cit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              createdAt: Date.now(),
            });
          }
          setRawSmartInput("");
          setIsParsing(false);
          return;
        }
      }

      const parsed = await parseSmartCitation(rawSmartInput);
      onAddCitation({
        ...parsed,
        id: `cit-${Date.now()}`,
        createdAt: Date.now(),
      });
      setRawSmartInput("");
    } catch (err: unknown) {
      setParseError(err instanceof Error ? err.message : "Could not parse reference.");
    } finally {
      setIsParsing(false);
    }
  };

  const handleImportBibFile = async (file: File) => {
    const text = await file.text();
    const entries = parseBibtexEntries(text);
    for (const item of entries) {
      onAddCitation({
        ...item,
        id: `cit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: Date.now(),
      });
    }
  };

  const handleExportBibtex = async () => {
    const bib = citations.map((c) => formatCitation(c, "bibtex")).join("\n\n");
    await exportOrShareFile({
      fileName: "smartnote-references.bib",
      mimeType: "application/x-bibtex;charset=utf-8",
      data: bib,
      title: "SmartNote BibTeX Library",
    });
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F6F7F9] dark:bg-[#0E1117] p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Header & Style Controls */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
              Citation Library
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
              {citations.length} indexed references · Local BibTeX &amp; inline [@key] linking
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => bibInputRef.current?.click()}
              className="min-h-[40px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161B24] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import .bib</span>
            </button>
            <input
              ref={bibInputRef}
              type="file"
              accept=".bib,.txt"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleImportBibFile(f);
                e.target.value = "";
              }}
            />

            <button
              type="button"
              onClick={handleExportBibtex}
              className="min-h-[40px] px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#161B24] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export .bib</span>
            </button>
          </div>
        </div>

        {/* Smart Citation Importer */}
        <div className="bg-white dark:bg-[#11161F] border border-[#E2E6EC] dark:border-[#242B38] rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Add Reference (Paste BibTeX, DOI, arXiv string, or Plain Citation)
            </label>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <textarea
              rows={2}
              value={rawSmartInput}
              onChange={(e) => setRawSmartInput(e.target.value)}
              placeholder='Paste arXiv ID (2305.14314), DOI (10.1038/...), @article{...} BibTeX, or plain reference...'
              className="flex-1 px-3 py-2 rounded-lg text-xs font-mono bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none focus:border-[#254EDB]"
            />
            <button
              type="button"
              onClick={handleSmartParse}
              disabled={isParsing || !rawSmartInput.trim()}
              className="min-h-[44px] px-4 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] disabled:opacity-45 flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
            >
              {isParsing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>{isParsing ? "Parsing..." : "Parse & Add"}</span>
            </button>
          </div>
          {parseError && (
            <p className="text-xs text-rose-600 dark:text-rose-400">{parseError}</p>
          )}
        </div>

        {/* Search & Style Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by author, title, venue, or @citeKey..."
            className="w-full sm:w-80 h-10 px-3 rounded-lg text-xs bg-white dark:bg-[#11161F] border border-[#E2E6EC] dark:border-[#242B38] text-slate-800 dark:text-slate-100 outline-none focus:border-[#254EDB]"
          />

          <div className="flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-[#161B24]">
            {(["apa", "ieee", "chicago", "bibtex"] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStyle(s)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium uppercase transition-colors ${
                  style === s
                    ? "bg-white dark:bg-[#2A3344] text-slate-900 dark:text-white shadow-xs"
                    : "text-slate-600 dark:text-slate-400"
                }`}
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        {/* Citation List */}
        <div className="bg-white dark:bg-[#11161F] border border-[#E2E6EC] dark:border-[#242B38] rounded-xl divide-y divide-[#E2E6EC] dark:divide-[#242B38]">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              No citations match your query.
            </div>
          ) : (
            filtered.map((entry) => (
              <div key={entry.id} className="p-4 space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 max-w-2xl">
                    <div className="text-xs font-mono text-[#254EDB] dark:text-[#60A5FA]">
                      [@{entry.citeKey}] · {entry.year} · {entry.venue}
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {entry.title}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {entry.authors.join(", ")}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {(entry.url || entry.doi) && (
                      <a
                        href={entry.url || `https://doi.org/${entry.doi}`}
                        target="_blank"
                        rel="noreferrer"
                        title="Open Paper Source"
                        className="min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-[#254EDB] flex items-center gap-1"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Paper</span>
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => onInsertCiteIntoActiveNote(entry.citeKey)}
                      className="min-h-[36px] px-3 rounded-lg bg-slate-100 dark:bg-[#1E2532] text-slate-800 dark:text-slate-200 hover:bg-blue-50 hover:text-[#254EDB] text-xs font-medium flex items-center gap-1 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Cite in Note</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy(entry)}
                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1 whitespace-nowrap"
                    >
                      {copiedId === entry.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedId === entry.id ? "Copied" : style.toUpperCase()}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteCitation(entry.id)}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600"
                      title="Delete Reference"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {style === "bibtex" ? (
                  <pre className="p-2.5 rounded-lg bg-[#F6F7F9] dark:bg-[#161B24] font-mono text-[11px] text-slate-700 dark:text-slate-300 overflow-x-auto">
                    {formatCitation(entry, "bibtex")}
                  </pre>
                ) : (
                  <p className="text-xs text-slate-600 dark:text-slate-300 bg-[#F6F7F9] dark:bg-[#161B24] px-3 py-2 rounded-lg">
                    {formatCitation(entry, style)}
                  </p>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
