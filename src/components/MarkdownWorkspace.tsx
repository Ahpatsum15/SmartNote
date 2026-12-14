import React, { useMemo, useRef, useState } from "react";
import {
  Bold,
  Code2,
  Heading2,
  Italic,
  Link2,
  Quote,
  BookOpen,
  Eye,
  Edit3,
  Sigma,
} from "lucide-react";
import { CitationEntry, ResearchNote } from "../types/vault";
import { extractCitationKeys, formatCitation } from "../lib/markdown";
import { LatexMath, extractLatexExpressions } from "./LatexMath";

interface MarkdownWorkspaceProps {
  note: ResearchNote;
  allNotes: ResearchNote[];
  citations: CitationEntry[];
  onChangeContent: (content: string) => void;
  onNavigateNoteByTitle: (title: string) => void;
  onOpenCitation: (citeKey: string) => void;
}

export const MarkdownWorkspace: React.FC<MarkdownWorkspaceProps> = ({
  note,
  allNotes,
  citations,
  onChangeContent,
  onNavigateNoteByTitle,
  onOpenCitation,
}) => {
  const [mode, setMode] = useState<"edit" | "preview">("edit");
  const [autocompleteMode, setAutocompleteMode] = useState<"wikilink" | "citation" | null>(
    null
  );
  const [autocompleteQuery, setAutocompleteQuery] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const usedCitations = useMemo(() => {
    const keys = extractCitationKeys(note.content);
    return citations.filter((c) => keys.includes(c.citeKey));
  }, [note.content, citations]);

  const detectedMath = useMemo(
    () => extractLatexExpressions(note.content),
    [note.content]
  );

  const handleTextChange = (value: string, cursorPos: number) => {
    onChangeContent(value);

    const beforeCursor = value.slice(0, cursorPos);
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

  const insertSnippet = (before: string, after = "") => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = note.content.slice(start, end);
    const next =
      note.content.slice(0, start) +
      before +
      selected +
      after +
      note.content.slice(end);
    onChangeContent(next);
    setTimeout(() => {
      el.focus();
      const pos = start + before.length + selected.length;
      el.setSelectionRange(pos, pos);
    }, 0);
  };

  const applyAutocomplete = (token: string) => {
    const el = textareaRef.current;
    if (!el) return;
    const cursor = el.selectionStart;
    const before = note.content.slice(0, cursor);
    const after = note.content.slice(cursor);

    if (autocompleteMode === "wikilink") {
      const replaced = before.replace(/\[\[([^[\]\n]*)$/, `[[${token}]]`);
      onChangeContent(replaced + after);
    } else if (autocompleteMode === "citation") {
      const replaced = before.replace(/\[@([a-zA-Z0-9_:-]*)$/, `[@${token}]`);
      onChangeContent(replaced + after);
    }
    setAutocompleteMode(null);
    setTimeout(() => el.focus(), 0);
  };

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

  // Safe inline Markdown renderer supporting `code`, $$display$$, $inline$, [[WikiLinks]], [@citations], **bold**, *italic*
  const renderInlineTokens = (line: string, keyPrefix: string) => {
    const tokenRegex =
      /(`[^`]+`|\$\$[^$\n]+?\$\$|\$(?!\s)[^$\n]+?(?<!\s)\$|\[\[[^[\]]+\]\]|\[@[a-zA-Z0-9_:-]+\]|\*\*[^*]+\*\*|\*[^*]+\*)/g;
    const parts = line.split(tokenRegex);

    return parts.map((part, idx) => {
      const k = `${keyPrefix}-${idx}`;

      if (part.startsWith("`") && part.endsWith("`")) {
        return (
          <code
            key={k}
            className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[13px]"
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
          return <LatexMath key={k} math={inner} />;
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
            onClick={() => onNavigateNoteByTitle(target.trim())}
            className={`inline font-medium underline underline-offset-2 decoration-1 transition-colors ${
              exists
                ? "text-[#254EDB] dark:text-[#60A5FA] hover:text-[#1E40AF]"
                : "text-amber-700 dark:text-amber-400 decoration-dashed"
            }`}
          >
            {alias?.trim() || target.trim()}
          </button>
        );
      }

      if (part.startsWith("[@") && part.endsWith("]")) {
        const citeKey = part.slice(2, -1);
        return (
          <button
            key={k}
            type="button"
            onClick={() => onOpenCitation(citeKey)}
            className="inline font-mono text-[12px] text-[#254EDB] dark:text-[#93C5FD] hover:underline"
          >
            [@{citeKey}]
          </button>
        );
      }

      if (part.startsWith("**") && part.endsWith("**")) {
        return <strong key={k}>{part.slice(2, -2)}</strong>;
      }

      if (part.startsWith("*") && part.endsWith("*")) {
        return <em key={k}>{part.slice(1, -1)}</em>;
      }

      return <React.Fragment key={k}>{part}</React.Fragment>;
    });
  };

  const renderMarkdownBlocks = (text: string) => {
    // Split out multi-line or standalone $$...$$ display math blocks first
    const segments = text.split(/(\$\$[\s\S]+?\$\$)/g);
    const elements: React.ReactNode[] = [];

    segments.forEach((seg, segIdx) => {
      if (seg.startsWith("$$") && seg.endsWith("$$") && seg.length > 4) {
        elements.push(
          <LatexMath
            key={`block-math-${segIdx}`}
            math={seg.slice(2, -2)}
            displayMode
          />
        );
        return;
      }

      const lines = seg.split("\n");
      lines.forEach((line, i) => {
        const k = `${segIdx}-${i}`;
        const trimmed = line.trim();
        if (!trimmed) {
          elements.push(<div key={k} className="h-3" />);
          return;
        }
        if (trimmed.startsWith("### ")) {
          elements.push(
            <h3 key={k} className="text-base font-semibold mt-4 mb-1.5 text-slate-900 dark:text-slate-100">
              {renderInlineTokens(trimmed.slice(4), `h3-${k}`)}
            </h3>
          );
          return;
        }
        if (trimmed.startsWith("## ")) {
          elements.push(
            <h2 key={k} className="text-lg font-semibold mt-5 mb-2 text-slate-900 dark:text-slate-100">
              {renderInlineTokens(trimmed.slice(3), `h2-${k}`)}
            </h2>
          );
          return;
        }
        if (trimmed.startsWith("# ")) {
          elements.push(
            <h1 key={k} className="text-xl font-bold mt-5 mb-2 text-slate-900 dark:text-slate-100">
              {renderInlineTokens(trimmed.slice(2), `h1-${k}`)}
            </h1>
          );
          return;
        }
        if (trimmed.startsWith("> ")) {
          elements.push(
            <blockquote
              key={k}
              className="my-2 px-4 py-2.5 rounded-lg bg-slate-50 dark:bg-[#1A202C] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 italic"
            >
              {renderInlineTokens(trimmed.slice(2), `q-${k}`)}
            </blockquote>
          );
          return;
        }
        if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
          elements.push(
            <div key={k} className="flex items-start gap-2.5 my-1 pl-1 text-[15px] leading-relaxed text-slate-800 dark:text-slate-200">
              <span className="text-slate-400 select-none">•</span>
              <span>{renderInlineTokens(trimmed.slice(2), `li-${k}`)}</span>
            </div>
          );
          return;
        }
        if (/^\d+\.\s/.test(trimmed)) {
          const num = trimmed.match(/^(\d+\.)\s/)?.[1] ?? "1.";
          const rest = trimmed.replace(/^\d+\.\s/, "");
          elements.push(
            <div key={k} className="flex items-start gap-2 my-1 pl-1 text-[15px] leading-relaxed text-slate-800 dark:text-slate-200">
              <span className="font-mono text-xs text-slate-500 mt-1 tabular-nums">{num}</span>
              <span>{renderInlineTokens(rest, `ol-${k}`)}</span>
            </div>
          );
          return;
        }
        elements.push(
          <p key={k} className="text-[15px] leading-relaxed my-1.5 text-slate-800 dark:text-slate-200">
            {renderInlineTokens(line, `p-${k}`)}
          </p>
        );
      });
    });

    return elements;
  };

  return (
    <div className="flex flex-col h-full bg-white dark:bg-[#11161F]">
      {/* Editor Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#E2E6EC] dark:border-[#242B38] bg-[#FAFBFD] dark:bg-[#161B24]">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => insertSnippet("## ")}
            title="Heading"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Heading2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippet("**", "**")}
            title="Bold"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Bold className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippet("*", "*")}
            title="Italic"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Italic className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippet("`", "`")}
            title="Inline Code"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Code2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippet("> ")}
            title="Blockquote"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Quote className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippet("$", "$")}
            title="Inline LaTeX Math ($...$)"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Sigma className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => insertSnippet("\n$$\n", "\n$$\n")}
            title="Display LaTeX Block ($$...$$)"
            className="min-h-[40px] px-2 flex items-center justify-center rounded-md font-mono text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            $$
          </button>
          <button
            type="button"
            onClick={() => {
              insertSnippet("[[");
              setAutocompleteMode("wikilink");
              setAutocompleteQuery("");
            }}
            title="Insert Wiki-Link"
            className="min-h-[40px] px-2.5 flex items-center gap-1 rounded-md text-xs font-medium text-[#254EDB] dark:text-[#60A5FA] hover:bg-blue-50 dark:hover:bg-blue-950/30 whitespace-nowrap shrink-0"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>Link</span>
          </button>
          <button
            type="button"
            onClick={() => {
              insertSnippet("[@");
              setAutocompleteMode("citation");
              setAutocompleteQuery("");
            }}
            title="Insert Citation"
            className="min-h-[40px] px-2.5 flex items-center gap-1 rounded-md text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>Cite</span>
          </button>
        </div>

        {/* Edit / Reading View Segmented Toggle */}
        <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-[#1E2532]">
          <button
            type="button"
            onClick={() => setMode("edit")}
            className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
              mode === "edit"
                ? "bg-white dark:bg-[#2A3344] text-slate-900 dark:text-white shadow-xs"
                : "text-slate-600 dark:text-slate-400"
            }`}
          >
            <Edit3 className="w-3.5 h-3.5" />
            <span>Markdown</span>
          </button>
          <button
            type="button"
            onClick={() => setMode("preview")}
            className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
              mode === "preview"
                ? "bg-white dark:bg-[#2A3344] text-slate-900 dark:text-white shadow-xs"
                : "text-slate-600 dark:text-slate-400"
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Reader</span>
          </button>
        </div>
      </div>

      {/* Editor or Preview Surface */}
      <div className="relative flex-1 flex flex-col overflow-hidden">
        {mode === "edit" ? (
          <>
            <div className="relative flex-1 overflow-y-auto p-5">
              <textarea
                ref={textareaRef}
                value={note.content}
                onChange={(e) => handleTextChange(e.target.value, e.target.selectionStart)}
                placeholder="Write local-first Markdown notes... Use $...$ or $$...$$ for LaTeX math, [[ to link notes, or [@ to insert citations."
                className="w-full h-full min-h-[300px] resize-none bg-transparent font-mono text-[13.5px] leading-7 text-slate-800 dark:text-slate-200 placeholder:text-slate-400 outline-none"
              />
            </div>

            {detectedMath.length > 0 && (
              <div className="shrink-0 max-h-36 overflow-y-auto px-5 py-2.5 border-t border-[#E2E6EC] dark:border-[#242B38] bg-[#FAFBFD] dark:bg-[#161B24]">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    LaTeX Equation Preview ({detectedMath.length})
                  </span>
                  <button
                    type="button"
                    onClick={() => setMode("preview")}
                    className="text-[11px] font-medium text-[#254EDB] dark:text-[#60A5FA] hover:underline"
                  >
                    Open Full Reader
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                  {detectedMath.map((item, idx) => (
                    <LatexMath
                      key={`${idx}-${item.math}`}
                      math={item.math}
                      displayMode={false}
                      className="py-0.5"
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Wiki-Link / Citation Autocomplete Popover */}
            {autocompleteMode && (
              <div className="absolute left-5 bottom-6 z-20 w-80 bg-white dark:bg-[#1A202C] border border-[#E2E6EC] dark:border-[#2C3444] rounded-xl shadow-lg p-1.5">
                <div className="px-2.5 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {autocompleteMode === "wikilink"
                    ? "Link to Note"
                    : "Insert Research Citation"}
                </div>

                {autocompleteMode === "wikilink" ? (
                  <div className="max-h-48 overflow-y-auto">
                    {wikiSuggestions.map((item) => (
                      <button
                        key={item.id}
                        type="button"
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
          </>
        ) : (
          <div className="flex-1 overflow-y-auto p-5">
            <div className="max-w-2xl">
              {note.content.trim() ? (
                renderMarkdownBlocks(note.content)
              ) : (
                <p className="text-sm text-slate-400">
                  No Markdown prose yet. Switch to Markdown mode or write on the paper canvas.
                </p>
              )}

            {usedCitations.length > 0 && (
              <div className="mt-8 pt-4 border-t border-slate-200 dark:border-slate-800">
                <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
                  Cited References
                </h4>
                <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
                  {usedCitations.map((cit) => (
                    <li key={cit.id} className="leading-relaxed">
                      <span className="font-mono text-[#254EDB] dark:text-[#93C5FD] mr-1.5">
                        [@{cit.citeKey}]
                      </span>
                      {formatCitation(cit, "apa")}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
