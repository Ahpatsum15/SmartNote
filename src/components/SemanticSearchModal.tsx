import React, { useMemo, useState } from "react";
import {
  FileText,
  Loader2,
  ScanText,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { ResearchNote } from "../types/vault";
import { computeNoteTextHash, cosineSimilarity } from "../lib/markdown";
import { generateEmbeddings, loadAiConfig, runSemanticSynthesis } from "../lib/aiClient";
import { Capacitor } from "@capacitor/core";
import { LatexMath } from "./LatexMath";

interface SemanticResult {
  note: ResearchNote;
  score: number;
  matchedInOcr: boolean;
  snippet: string;
}

interface SemanticSearchModalProps {
  isOpen: boolean;
  notes: ResearchNote[];
  onClose: () => void;
  onSelectNote: (noteId: string) => void;
  onSaveEmbeddings: (updates: Array<{ id: string; embedding: number[]; hash: string }>) => void;
}

export const SemanticSearchModal: React.FC<SemanticSearchModalProps> = ({
  isOpen,
  notes,
  onClose,
  onSelectNote,
  onSaveEmbeddings,
}) => {
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState<"keyword" | "semantic">(() => {
    if (Capacitor.isNativePlatform()) {
      const cfg = loadAiConfig();
      return cfg.geminiApiKey || cfg.serverBaseUrl ? "semantic" : "keyword";
    }
    return "semantic";
  });
  const [isSearching, setIsSearching] = useState(false);
  const [semanticResults, setSemanticResults] = useState<SemanticResult[] | null>(null);
  const [synthesisAnswer, setSynthesisAnswer] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const keywordResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return notes
      .map((n) => {
        const sketchOcr = Object.values(n.sketches ?? {})
          .map((s) => s.ocrText ?? "")
          .filter(Boolean)
          .join(" ");
        const combinedOcr = [n.ocrText, sketchOcr].filter(Boolean).join(" ");
        const cleanBody = n.content.replace(/!\[sketch\]\(ink:[^)]+\)/g, " ");
        const titleHit = n.title.toLowerCase().includes(q);
        const bodyIdx = cleanBody.toLowerCase().indexOf(q);
        const ocrIdx = combinedOcr.toLowerCase().indexOf(q);
        if (!titleHit && bodyIdx === -1 && ocrIdx === -1) return null;

        let snippet = cleanBody.slice(0, 150);
        if (ocrIdx !== -1) {
          const s = Math.max(0, ocrIdx - 35);
          snippet = combinedOcr.slice(s, s + 150);
        } else if (bodyIdx !== -1) {
          const s = Math.max(0, bodyIdx - 35);
          snippet = cleanBody.slice(s, s + 150);
        }

        return {
          note: n,
          score: titleHit ? 1 : ocrIdx !== -1 ? 0.9 : 0.8,
          matchedInOcr: ocrIdx !== -1,
          snippet: snippet.replace(/\n+/g, " ").trim(),
        };
      })
      .filter((x): x is SemanticResult => x !== null)
      .sort((a, b) => b.score - a.score);
  }, [notes, query]);

  if (!isOpen) return null;

  const handleSemanticSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setIsSearching(true);
    setErrorMsg(null);
    setSynthesisAnswer(null);

    try {
      // Identify notes that need fresh embeddings
      const staleNotes = notes.filter((n) => {
        const h = computeNoteTextHash(n);
        return !n.embedding || n.embedding.length === 0 || n.embeddingHash !== h;
      });

      const textsToEmbed: string[] = [query.trim()];
      for (const sn of staleNotes) {
        const skOcr = Object.values(sn.sketches ?? {})
          .map((s) => s.ocrText ?? "")
          .filter(Boolean)
          .join("\n");
        textsToEmbed.push(
          `${sn.title}\n\n${sn.content.replace(/!\[sketch\]\(ink:[^)]+\)/g, "")}\n\nHandwritten OCR: ${sn.ocrText} ${skOcr}`.trim()
        );
      }

      const vectors: number[][] = await generateEmbeddings(textsToEmbed);
      const queryVec = vectors[0] ?? [];

      const updates: Array<{ id: string; embedding: number[]; hash: string }> = [];
      const freshById = new Map<string, number[]>();

      staleNotes.forEach((sn, idx) => {
        const vec = vectors[idx + 1] ?? [];
        if (vec.length > 0) {
          const hash = computeNoteTextHash(sn);
          updates.push({ id: sn.id, embedding: vec, hash });
          freshById.set(sn.id, vec);
        }
      });

      if (updates.length > 0) {
        onSaveEmbeddings(updates);
      }

      const ranked: SemanticResult[] = notes
        .map((n) => {
          const vec = freshById.get(n.id) ?? n.embedding ?? [];
          const score = cosineSimilarity(queryVec, vec);
          const qLower = query.toLowerCase();
          const matchedInOcr = n.ocrText.toLowerCase().includes(qLower) || (!!n.ocrText && !n.content);
          const snippet = (n.ocrText && matchedInOcr ? n.ocrText : n.content || n.ocrText)
            .replace(/\n+/g, " ")
            .slice(0, 170);
          return { note: n, score, matchedInOcr, snippet };
        })
        .sort((a, b) => b.score - a.score);

      setSemanticResults(ranked);

      // Run concise synthesis grounded in top 3 notes
      const topNotes = ranked.slice(0, 3).map((r) => ({
        title: r.note.title,
        excerpt: r.note.content,
        ocrText: r.note.ocrText,
        score: r.score,
      }));

      const answer = await runSemanticSynthesis(query.trim(), topNotes);
      if (answer) {
        setSynthesisAnswer(answer);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "Semantic search error.");
    } finally {
      setIsSearching(false);
    }
  };

  const displayResults = mode === "keyword" ? keywordResults : semanticResults ?? [];

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-start justify-center pt-14 px-4">
      <div className="w-full max-w-2xl bg-white dark:bg-[#11161F] border border-[#E2E6EC] dark:border-[#242B38] rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[82vh]">
        {/* Search Input Header */}
        <form
          onSubmit={handleSemanticSearch}
          className="flex items-center gap-3 px-4 py-3 border-b border-[#E2E6EC] dark:border-[#242B38]"
        >
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              mode === "semantic"
                ? "Ask a conceptual question or search by meaning across notes & handwriting..."
                : "Instant keyword + handwritten OCR search..."
            }
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 outline-none placeholder:text-slate-400"
          />
          {mode === "semantic" && (
            <button
              type="submit"
              disabled={isSearching || !query.trim()}
              className="px-3.5 py-1.5 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] disabled:opacity-45 flex items-center gap-1.5 whitespace-nowrap"
            >
              {isSearching ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{isSearching ? "Indexing..." : "Search"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </form>

        {/* Mode Switch */}
        <div className="flex items-center justify-between px-4 py-2 bg-[#FAFBFD] dark:bg-[#161B24] border-b border-[#E2E6EC] dark:border-[#242B38]">
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200/70 dark:bg-[#1E2532]">
            <button
              type="button"
              onClick={() => setMode("semantic")}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                mode === "semantic"
                  ? "bg-white dark:bg-[#2A3344] text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-slate-400"
              }`}
            >
              Semantic Embeddings
            </button>
            <button
              type="button"
              onClick={() => setMode("keyword")}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                mode === "keyword"
                  ? "bg-white dark:bg-[#2A3344] text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-slate-400"
              }`}
            >
              Keyword &amp; OCR
            </button>
          </div>

          <span className="text-[11px] text-slate-400">
            Searches Markdown + Handwritten OCR transcripts
          </span>
        </div>

        {/* Results Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {mode === "semantic" && synthesisAnswer && (
            <div className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/25 border border-blue-200/80 dark:border-blue-900/60 space-y-1.5">
              <div className="text-[11px] font-semibold text-[#254EDB] dark:text-[#60A5FA]">
                Vault Synthesis
              </div>
              <div className="text-xs leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-line">
                {synthesisAnswer
                  .split(/(\$\$[\s\S]+?\$\$|\$(?!\s)[^$\n]+?(?<!\s)\$)/g)
                  .map((seg, i) => {
                    if (seg.startsWith("$$") && seg.endsWith("$$") && seg.length > 4) {
                      return <LatexMath key={i} math={seg.slice(2, -2)} displayMode />;
                    }
                    if (seg.startsWith("$") && seg.endsWith("$") && seg.length > 2) {
                      const inner = seg.slice(1, -1).trim();
                      if (!/^\d+(?:[.,]\d+)?$/.test(inner)) {
                        return <LatexMath key={i} math={inner} />;
                      }
                    }
                    return <React.Fragment key={i}>{seg}</React.Fragment>;
                  })}
              </div>
            </div>
          )}

          {displayResults.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              {mode === "semantic"
                ? "Enter a research concept or question and press Search to rank notes by semantic similarity."
                : query.trim()
                ? "No exact keyword or OCR matches found."
                : "Start typing to search across notes and handwritten OCR text."}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {displayResults.map((res) => (
                <button
                  key={res.note.id}
                  type="button"
                  onClick={() => {
                    onSelectNote(res.note.id);
                    onClose();
                  }}
                  className="w-full text-left py-3 px-2 hover:bg-slate-50 dark:hover:bg-[#161B24] rounded-lg transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                      <FileText className="w-3.5 h-3.5 text-slate-400" />
                      {res.note.title}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0">
                      {res.matchedInOcr && (
                        <span className="text-[#254EDB] dark:text-[#60A5FA] mr-2">
                          <ScanText className="w-3 h-3 inline mr-0.5" />
                          OCR match
                        </span>
                      )}
                      {mode === "semantic" ? `${Math.round(res.score * 100)}% match` : res.note.folder}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                    {res.snippet || "Empty note"}
                  </p>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
