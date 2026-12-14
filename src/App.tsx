import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FilePlus,
  FolderOpen,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  SlidersHorizontal,
  Sun,
  Trash2,
  Upload,
} from "lucide-react";
import * as pdfjsLib from "pdfjs-dist";
import {
  CitationEntry,
  InkStroke,
  PaperTemplate,
  PaperTint,
  PdfAnnotationItem,
  PdfDocumentRecord,
  ResearchNote,
  WorkspaceView,
} from "./types/vault";
import {
  deleteCitationFromVault,
  deleteNoteFromVault,
  loadLocalVault,
  saveCitationToVault,
  saveNoteToVault,
  savePdfToVault,
} from "./lib/storage";
import { computeBacklinks, extractInlineTags } from "./lib/markdown";
import { PaperCanvas } from "./components/PaperCanvas";
import { MarkdownWorkspace } from "./components/MarkdownWorkspace";
import { NoteInspector } from "./components/NoteInspector";
import { GraphView } from "./components/GraphView";
import { PdfStudioView } from "./components/PdfStudioView";
import { CitationsView } from "./components/CitationsView";
import { SemanticSearchModal } from "./components/SemanticSearchModal";
import { ShareExportModal } from "./components/ShareExportModal";
import { OpenOnIpadModal, PWAInstallTrigger } from "./components/OpenOnIpadModal";
import { useOnlineStatus } from "./hooks/usePWAInstall";

export default function App() {
  const [notes, setNotes] = useState<ResearchNote[]>([]);
  const [citations, setCitations] = useState<CitationEntry[]>([]);
  const [pdfs, setPdfs] = useState<PdfDocumentRecord[]>([]);
  const [activeView, setActiveView] = useState<WorkspaceView>("notebook");
  const [activeNoteId, setActiveNoteId] = useState<string>("");
  const [activePdfId, setActivePdfId] = useState<string>("");
  const [sheetLayout, setSheetLayout] = useState<"split" | "markdown" | "paper">("split");
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1024 : true
  );
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [folderFilter, setFolderFilter] = useState<string>("All");
  const [isDark, setIsDark] = useState<boolean>(() => {
    return localStorage.getItem("smartnote_theme") === "dark";
  });
  const [isLoadingVault, setIsLoadingVault] = useState(true);
  const [isOcrRunning, setIsOcrRunning] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isIpadModalOpen, setIsIpadModalOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const isOnline = useOnlineStatus();

  const mdImportInputRef = useRef<HTMLInputElement | null>(null);

  const notify = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 3400);
  }, []);

  // Sync Tailwind .dark class on root element
  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add("dark");
      localStorage.setItem("smartnote_theme", "dark");
    } else {
      root.classList.remove("dark");
      localStorage.setItem("smartnote_theme", "light");
    }
  }, [isDark]);

  // Global Cmd/Ctrl + K search shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Load local-first IndexedDB vault
  useEffect(() => {
    loadLocalVault()
      .then((vault) => {
        setNotes(vault.notes);
        setCitations(vault.citations);
        setPdfs(vault.pdfs);
        if (vault.notes.length > 0) setActiveNoteId(vault.notes[0].id);
        if (vault.pdfs.length > 0) setActivePdfId(vault.pdfs[0].id);
      })
      .catch((err) => {
        console.error("Failed to open local vault:", err);
        notify("Could not open local IndexedDB storage.");
      })
      .finally(() => setIsLoadingVault(false));
  }, [notify]);

  const activeNote = useMemo(
    () => notes.find((n) => n.id === activeNoteId) ?? notes[0],
    [notes, activeNoteId]
  );

  const folders = useMemo(() => {
    const set = new Set<string>(["All"]);
    notes.forEach((n) => set.add(n.folder || "General"));
    return Array.from(set);
  }, [notes]);

  const filteredNotes = useMemo(() => {
    if (folderFilter === "All") return notes;
    return notes.filter((n) => n.folder === folderFilter);
  }, [notes, folderFilter]);

  const backlinks = useMemo(() => {
    if (!activeNote) return [];
    return computeBacklinks(activeNote, notes);
  }, [activeNote, notes]);

  const updateNote = useCallback((noteId: string, patch: Partial<ResearchNote>) => {
    setNotes((prev) =>
      prev.map((n) => {
        if (n.id !== noteId) return n;
        const nextContent = patch.content !== undefined ? patch.content : n.content;
        const next: ResearchNote = {
          ...n,
          ...patch,
          tags:
            patch.content !== undefined
              ? Array.from(new Set([...n.tags, ...extractInlineTags(nextContent)]))
              : patch.tags ?? n.tags,
          updatedAt: Date.now(),
        };
        void saveNoteToVault(next);
        return next;
      })
    );
  }, []);

  const createNote = useCallback(
    (title?: string, initialContent = "", folder = "Lab Notes") => {
      const id = `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const fresh: ResearchNote = {
        id,
        title: title?.trim() || `Research Note ${notes.length + 1}`,
        folder,
        content: initialContent,
        tags: [],
        paperTemplate: "grid",
        paperTint: isDark ? "midnight" : "cream",
        paperSpacing: "medium",
        showMarginLine: true,
        strokes: [],
        ocrText: "",
        ocrKeywords: [],
        ocrEquations: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      setNotes((prev) => [fresh, ...prev]);
      setActiveNoteId(id);
      setActiveView("notebook");
      void saveNoteToVault(fresh);
      return fresh;
    },
    [notes.length, isDark]
  );

  const handleDeleteNote = (noteId: string) => {
    if (notes.length <= 1) {
      notify("Keep at least one note in your research vault.");
      return;
    }
    setNotes((prev) => {
      const next = prev.filter((n) => n.id !== noteId);
      if (activeNoteId === noteId && next.length > 0) {
        setActiveNoteId(next[0].id);
      }
      return next;
    });
    void deleteNoteFromVault(noteId);
    notify("Note deleted from local vault.");
  };

  const handleNavigateNoteByTitle = useCallback(
    (title: string) => {
      const existing = notes.find(
        (n) => n.title.toLowerCase() === title.trim().toLowerCase()
      );
      if (existing) {
        setActiveNoteId(existing.id);
        setActiveView("notebook");
      } else {
        createNote(title.trim(), `## ${title.trim()}\n\n`);
        notify(`Created linked note "${title.trim()}".`);
      }
    },
    [notes, createNote, notify]
  );

  const handleRunOcr = async (imageBase64: string) => {
    if (!activeNote) return;
    setIsOcrRunning(true);
    try {
      const resp = await fetch("/api/ocr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64,
          mimeType: "image/png",
          noteTitle: activeNote.title,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || "OCR request failed.");
      }

      updateNote(activeNote.id, {
        ocrText: data.transcript || "",
        ocrKeywords: Array.isArray(data.keywords) ? data.keywords : [],
        ocrEquations: Array.isArray(data.equations) ? data.equations : [],
        ocrUpdatedAt: Date.now(),
      });
      notify("Handwriting OCR indexed and searchable.");
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "OCR failed.");
    } finally {
      setIsOcrRunning(false);
    }
  };

  const handleLinkUnlinkedMention = (sourceNoteId: string) => {
    if (!activeNote) return;
    const src = notes.find((n) => n.id === sourceNoteId);
    if (!src) return;
    const escaped = activeNote.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?<!\\[\\[)${escaped}(?!\\]\\])`, "i");
    const updatedContent = src.content.replace(re, `[[${activeNote.title}]]`);
    if (updatedContent !== src.content) {
      updateNote(src.id, { content: updatedContent });
      notify(`Linked mention in "${src.title}".`);
    }
  };

  const handleImportMarkdownFile = async (file: File) => {
    const raw = await file.text();
    const baseName = file.name.replace(/\.md$/i, "");
    // Strip optional YAML frontmatter cleanly
    const stripped = raw.replace(/^---\n[\s\S]*?\n---\n*/, "").trim();
    createNote(baseName, stripped, "Imported");
    notify(`Imported "${file.name}" into local vault.`);
  };

  const handleUploadPdf = async (file: File) => {
    try {
      const buffer = await file.arrayBuffer();
      const copy = buffer.slice(0);
      const doc = await pdfjsLib.getDocument({ data: copy }).promise;
      const record: PdfDocumentRecord = {
        id: `pdf-${Date.now()}`,
        title: file.name.replace(/\.pdf$/i, ""),
        fileName: file.name,
        pageCount: doc.numPages,
        data: buffer,
        annotations: [],
        updatedAt: Date.now(),
      };
      setPdfs((prev) => [record, ...prev]);
      setActivePdfId(record.id);
      await savePdfToVault(record);
      notify(`Loaded "${file.name}" (${doc.numPages} pages).`);
    } catch (err) {
      console.error("PDF load error:", err);
      notify("Could not read PDF file.");
    }
  };

  const handleUpdatePdfAnnotations = (
    pdfId: string,
    annotations: PdfAnnotationItem[]
  ) => {
    setPdfs((prev) =>
      prev.map((p) => {
        if (p.id !== pdfId) return p;
        const updated = { ...p, annotations, updatedAt: Date.now() };
        void savePdfToVault(updated);
        return updated;
      })
    );
  };

  const handleExtractPdfToNote = (pdf: PdfDocumentRecord) => {
    const matchedCitation = citations.find((c) => c.id === pdf.citationId);
    const citeHeader = matchedCitation ? `Source: [@${matchedCitation.citeKey}]\n\n` : "";
    const lines = pdf.annotations
      .filter((a) => a.kind !== "ink" || a.text)
      .map((a) => `- **Page ${a.page} (${a.kind})**: ${a.text || ""}`)
      .join("\n");

    const body = `## Extracted PDF Annotations\n\n${citeHeader}${
      lines || "No text highlights or margin notes recorded yet."
    }`;

    createNote(`Notes — ${pdf.title}`, body, "Literature");
    notify(`Extracted ${pdf.annotations.length} PDF annotations into a new note.`);
  };

  const handleSaveEmbeddings = (
    updates: Array<{ id: string; embedding: number[]; hash: string }>
  ) => {
    const byId = new Map(updates.map((u) => [u.id, u]));
    setNotes((prev) =>
      prev.map((n) => {
        const u = byId.get(n.id);
        if (!u) return n;
        const next = { ...n, embedding: u.embedding, embeddingHash: u.hash };
        void saveNoteToVault(next);
        return next;
      })
    );
  };

  return (
    <div className="h-[100dvh] w-screen flex flex-col overflow-hidden bg-[#F6F7F9] dark:bg-[#0E1117] text-[#111827] dark:text-[#F1F5F9] pb-[env(safe-area-inset-bottom)]">
      {/* Top Bar Contract: Zone 1 (Brand) — Zone 2 (4 Nav Links) — Zone 3 (1 Primary Action) */}
      <header className="h-14 shrink-0 px-4 sm:px-5 flex items-center justify-between gap-4 sm:gap-8 bg-white dark:bg-[#11161F] border-b border-[#E2E6EC] dark:border-[#242B38]">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => setActiveView("notebook")}
          className="text-lg font-display font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
        >
          SmartNote
        </button>

        {/* Zone 2: Clean single-line navigation links */}
        <nav className="flex items-center gap-6 overflow-x-auto">
          {(
            [
              { id: "notebook", label: "Notebook" },
              { id: "graph", label: "Knowledge Graph" },
              { id: "pdf", label: "PDF Studio" },
              { id: "citations", label: "Citations" },
            ] as Array<{ id: WorkspaceView; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveView(tab.id)}
              className={`py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeView === tab.id
                  ? "border-[#254EDB] text-[#254EDB] dark:text-[#60A5FA]"
                  : "border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={() => setIsShareOpen(true)}
            disabled={!activeNote}
            className="px-4 py-2 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
          >
            Export PDF
          </button>
        </div>
      </header>

      {/* Main Content Viewport */}
      {isLoadingVault ? (
        <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
          Loading local-first research vault...
        </div>
      ) : activeView === "notebook" ? (
        <div className="relative flex-1 flex overflow-hidden">
          {/* Backdrop for iPad / tablet sidebar slide-over */}
          {sidebarOpen && (
            <div
              onClick={() => setSidebarOpen(false)}
              className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden"
            />
          )}

          {/* Left Vault Sidebar */}
          {sidebarOpen && (
            <aside className="fixed inset-y-0 left-0 z-40 w-72 shadow-2xl lg:static lg:w-64 lg:shadow-none shrink-0 border-r border-[#E2E6EC] dark:border-[#242B38] bg-white dark:bg-[#11161F] flex flex-col">
              {/* Quick Search & Actions */}
              <div className="p-3 space-y-2 border-b border-[#E2E6EC] dark:border-[#242B38]">
                <button
                  type="button"
                  onClick={() => setIsSearchOpen(true)}
                  className="w-full h-10 px-3 rounded-lg bg-[#F6F7F9] dark:bg-[#161B24] border border-[#E2E6EC] dark:border-[#2C3444] text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between hover:border-[#254EDB] transition-colors"
                >
                  <span className="flex items-center gap-2 truncate">
                    <Search className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Search &amp; Semantic OCR</span>
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">⌘K</span>
                </button>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => createNote()}
                    className="min-h-[40px] px-2.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <FilePlus className="w-3.5 h-3.5" />
                    <span>New Note</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => mdImportInputRef.current?.click()}
                    className="min-h-[40px] px-2.5 rounded-lg border border-[#E2E6EC] dark:border-[#2C3444] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#161B24] flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import .md</span>
                  </button>
                  <input
                    ref={mdImportInputRef}
                    type="file"
                    accept=".md,.markdown,.txt"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleImportMarkdownFile(f);
                      e.target.value = "";
                    }}
                  />
                </div>
              </div>

              {/* Folder Filter */}
              <div className="px-3 py-2 border-b border-[#E2E6EC] dark:border-[#242B38] flex items-center gap-2">
                <FolderOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <select
                  aria-label="Filter by folder"
                  value={folderFilter}
                  onChange={(e) => setFolderFilter(e.target.value)}
                  className="flex-1 text-xs bg-transparent text-slate-700 dark:text-slate-200 outline-none"
                >
                  {folders.map((f) => (
                    <option key={f} value={f} className="bg-white dark:bg-[#11161F]">
                      {f}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => setIsDark((d) => !d)}
                  title={isDark ? "Switch to Light Studio" : "Switch to Dark Studio"}
                  className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                </button>
              </div>

              {/* Vault Note List */}
              <div className="flex-1 overflow-y-auto p-2 space-y-1">
                {filteredNotes.map((n) => {
                  const isActive = n.id === activeNote?.id;
                  return (
                    <div
                      key={n.id}
                      className={`group flex items-start justify-between gap-2 p-2.5 rounded-lg cursor-pointer transition-colors ${
                        isActive
                          ? "bg-blue-50/80 dark:bg-blue-950/30 text-[#254EDB] dark:text-[#60A5FA]"
                          : "hover:bg-slate-50 dark:hover:bg-[#161B24] text-slate-700 dark:text-slate-200"
                      }`}
                      onClick={() => {
                        setActiveNoteId(n.id);
                        if (window.innerWidth < 1024) setSidebarOpen(false);
                      }}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{n.title}</div>
                        <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                          {n.folder} · {n.paperTemplate}
                          {n.strokes.length > 0 ? " · ink" : ""}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteNote(n.id);
                        }}
                        title="Delete Note"
                        className={`${
                          isActive ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                        } p-1.5 text-slate-400 hover:text-rose-600 transition-opacity shrink-0`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Open on iPad / Install App Trigger */}
              <div className="p-3 border-t border-[#E2E6EC] dark:border-[#242B38]">
                <PWAInstallTrigger onOpenGuide={() => setIsIpadModalOpen(true)} />
              </div>
            </aside>
          )}

          {/* Main Note Workspace */}
          {activeNote ? (
            <div className="flex-1 flex flex-col overflow-hidden">
              {/* Workspace Sub-Toolbar */}
              <div className="px-4 py-2 bg-white dark:bg-[#11161F] border-b border-[#E2E6EC] dark:border-[#242B38] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => setSidebarOpen((s) => !s)}
                    title={sidebarOpen ? "Hide Vault Sidebar" : "Show Vault Sidebar"}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                  >
                    {sidebarOpen ? (
                      <PanelLeftClose className="w-4 h-4" />
                    ) : (
                      <PanelLeftOpen className="w-4 h-4" />
                    )}
                  </button>

                  <input
                    type="text"
                    value={activeNote.title}
                    onChange={(e) =>
                      updateNote(activeNote.id, { title: e.target.value })
                    }
                    className="text-base font-display font-semibold bg-transparent text-slate-900 dark:text-white outline-none min-w-[160px] flex-1 truncate"
                    placeholder="Untitled Research Note"
                  />
                </div>

                {/* Quick Paper Template Selector + Layout Mode */}
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Paper Template"
                    value={activeNote.paperTemplate}
                    onChange={(e) =>
                      updateNote(activeNote.id, {
                        paperTemplate: e.target.value as PaperTemplate,
                      })
                    }
                    className="h-9 px-2.5 rounded-lg text-xs border border-[#E2E6EC] dark:border-[#2C3444] bg-white dark:bg-[#161B24] text-slate-700 dark:text-slate-200 xl:hidden"
                  >
                    <option value="grid">Grid Paper</option>
                    <option value="dotted">Dotted Paper</option>
                    <option value="lined">Lined Paper</option>
                    <option value="cornell">Cornell Notes</option>
                    <option value="blank">Blank Sheet</option>
                  </select>

                  <select
                    aria-label="Paper Tint"
                    value={activeNote.paperTint}
                    onChange={(e) =>
                      updateNote(activeNote.id, {
                        paperTint: e.target.value as PaperTint,
                      })
                    }
                    className="h-9 px-2.5 rounded-lg text-xs border border-[#E2E6EC] dark:border-[#2C3444] bg-white dark:bg-[#161B24] text-slate-700 dark:text-slate-200 xl:hidden"
                  >
                    <option value="cream">Cream</option>
                    <option value="white">White</option>
                    <option value="slate">Slate</option>
                    <option value="midnight">Midnight</option>
                  </select>

                  <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-[#1E2532]">
                    {(
                      [
                        { id: "split", label: "Split Sheet" },
                        { id: "markdown", label: "Markdown" },
                        { id: "paper", label: "Paper Canvas" },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setSheetLayout(m.id)}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                          sheetLayout === m.id
                            ? "bg-white dark:bg-[#2A3344] text-slate-900 dark:text-white shadow-xs"
                            : "text-slate-600 dark:text-slate-400"
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setInspectorOpen(true)}
                    title="Paper Settings, OCR & Backlinks"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#E2E6EC] dark:border-[#2C3444] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 xl:hidden"
                  >
                    <SlidersHorizontal className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Editor + Paper Canvas + Inspector */}
              <div className="flex-1 flex overflow-hidden">
                <div className="flex-1 grid grid-cols-1 lg:grid-cols-2 overflow-hidden">
                  {sheetLayout !== "paper" && (
                    <div
                      className={`h-full overflow-hidden ${
                        sheetLayout === "markdown" ? "lg:col-span-2" : ""
                      }`}
                    >
                      <MarkdownWorkspace
                        note={activeNote}
                        allNotes={notes}
                        citations={citations}
                        onChangeContent={(content) =>
                          updateNote(activeNote.id, { content })
                        }
                        onNavigateNoteByTitle={handleNavigateNoteByTitle}
                        onOpenCitation={() => setActiveView("citations")}
                      />
                    </div>
                  )}

                  {sheetLayout !== "markdown" && (
                    <div
                      className={`h-full overflow-hidden ${
                        sheetLayout === "paper" ? "lg:col-span-2" : ""
                      }`}
                    >
                      <PaperCanvas
                        strokes={activeNote.strokes}
                        paperTemplate={activeNote.paperTemplate}
                        paperTint={activeNote.paperTint}
                        paperSpacing={activeNote.paperSpacing}
                        showMarginLine={activeNote.showMarginLine}
                        onChangeStrokes={(strokes: InkStroke[]) =>
                          updateNote(activeNote.id, { strokes })
                        }
                        onRunOcr={handleRunOcr}
                        isOcrRunning={isOcrRunning}
                      />
                    </div>
                  )}
                </div>

                <NoteInspector
                  note={activeNote}
                  allNotes={notes}
                  backlinks={backlinks}
                  onUpdatePaper={(patch) => updateNote(activeNote.id, patch)}
                  onNavigateNoteById={(id) => {
                    setActiveNoteId(id);
                    setInspectorOpen(false);
                  }}
                  onNavigateNoteByTitle={(title) => {
                    handleNavigateNoteByTitle(title);
                    setInspectorOpen(false);
                  }}
                  onInsertOcrIntoMarkdown={() => {
                    if (!activeNote.ocrText) return;
                    const addition = `\n\n### Handwritten Notes (OCR)\n${activeNote.ocrText}`;
                    updateNote(activeNote.id, {
                      content: `${activeNote.content}${addition}`,
                    });
                    notify("Appended OCR transcript to Markdown note.");
                  }}
                  onLinkMention={handleLinkUnlinkedMention}
                  isDrawerOpen={inspectorOpen}
                  onCloseDrawer={() => setInspectorOpen(false)}
                />
              </div>
            </div>
          ) : null}
        </div>
      ) : activeView === "graph" ? (
        <GraphView
          notes={notes}
          citations={citations}
          activeNoteId={activeNote?.id ?? ""}
          onOpenNote={(id) => {
            setActiveNoteId(id);
            setActiveView("notebook");
          }}
          onCreateNoteByTitle={handleNavigateNoteByTitle}
        />
      ) : activeView === "pdf" ? (
        <PdfStudioView
          pdfs={pdfs}
          activePdfId={activePdfId}
          onSelectPdf={setActivePdfId}
          onUploadPdf={handleUploadPdf}
          onUpdatePdfAnnotations={handleUpdatePdfAnnotations}
          onExtractToNote={handleExtractPdfToNote}
        />
      ) : (
        <CitationsView
          citations={citations}
          onAddCitation={(entry) => {
            setCitations((prev) => [entry, ...prev]);
            void saveCitationToVault(entry);
            notify(`Added [@${entry.citeKey}] to Citation Library.`);
          }}
          onDeleteCitation={(id) => {
            setCitations((prev) => prev.filter((c) => c.id !== id));
            void deleteCitationFromVault(id);
          }}
          onInsertCiteIntoActiveNote={(citeKey) => {
            if (!activeNote) return;
            updateNote(activeNote.id, {
              content: `${activeNote.content} [@${citeKey}]`,
            });
            setActiveView("notebook");
            notify(`Inserted [@${citeKey}] into "${activeNote.title}".`);
          }}
        />
      )}

      {/* Modals */}
      <SemanticSearchModal
        isOpen={isSearchOpen}
        notes={notes}
        onClose={() => setIsSearchOpen(false)}
        onSelectNote={(id) => {
          setActiveNoteId(id);
          setActiveView("notebook");
        }}
        onSaveEmbeddings={handleSaveEmbeddings}
      />

      <ShareExportModal
        isOpen={isShareOpen}
        note={activeNote}
        citations={citations}
        onClose={() => setIsShareOpen(false)}
        onNotify={notify}
      />

      <OpenOnIpadModal
        isOpen={isIpadModalOpen}
        onClose={() => setIsIpadModalOpen(false)}
      />

      {!isOnline && (
        <div className="fixed bottom-5 left-5 z-50 px-3.5 py-2 rounded-xl bg-amber-600 text-white text-xs font-medium shadow-lg">
          Offline Mode — Local notes, ink &amp; PDFs remain available
        </div>
      )}

      {/* Non-intrusive User Action Toast */}
      {toastMsg && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium shadow-lg">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
