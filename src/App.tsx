import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpenCheck,
  FilePlus,
  FolderOpen,
  Maximize2,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Search,
  SlidersHorizontal,
  Sun,
  Trash2,
  Upload,
} from "lucide-react";
import {
  CitationEntry,
  DrawingTool,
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
import { countNoteInkStrokes, migrateNoteToInlineSketches } from "./lib/paperStyles";
import { runHandwritingOcr } from "./lib/aiClient";
import {
  getNativePencilInfo,
  loadPencilSettings,
  resolveGestureAction,
  savePencilSettings,
  subscribeNativePencilGestures,
  TOOL_LABELS,
  type CustomPencilGestureAction,
  type NativePencilInfo,
  type PencilPreferredAction,
  type PencilSettings,
} from "./lib/pencil";
import { BearNoteEditor } from "./components/BearNoteEditor";
import {
  FloatingSqueezePalette,
  type ActiveSketchController,
} from "./components/PencilToolbelt";
import { PencilSettingsModal } from "./components/PencilSettingsModal";
import { NoteInspector } from "./components/NoteInspector";
import { SemanticSearchModal } from "./components/SemanticSearchModal";
import { ShareExportModal } from "./components/ShareExportModal";
import { OpenOnIpadModal, PWAInstallTrigger } from "./components/OpenOnIpadModal";
import { PdfErrorBoundary } from "./components/PdfErrorBoundary";
import { PdfStudioView } from "./components/PdfStudioView";
import { useOnlineStatus } from "./hooks/usePWAInstall";

// Secondary views remain code-split; PdfStudioView is bundled directly so clicking
// "PDF Studio" or "Split PDF" opens the workspace instantaneously in 0ms (offline or online),
// while the heavy PDF.js engine loads asynchronously inside the mounted view.
const GraphView = lazy(() =>
  import("./components/GraphView").then((m) => ({ default: m.GraphView }))
);
const CitationsView = lazy(() =>
  import("./components/CitationsView").then((m) => ({ default: m.CitationsView }))
);

const ViewFallback = () => (
  <div className="flex-1 flex items-center justify-center text-xs text-slate-400">Loading…</div>
);

export default function App() {
  const [notes, setNotes] = useState<ResearchNote[]>([]);
  const [citations, setCitations] = useState<CitationEntry[]>([]);
  const [pdfs, setPdfs] = useState<PdfDocumentRecord[]>([]);
  const [activeView, setActiveView] = useState<WorkspaceView>(() => {
    try {
      const saved = sessionStorage.getItem("smartnote_active_view");
      if (
        saved === "notebook" ||
        saved === "graph" ||
        saved === "pdf" ||
        saved === "citations"
      ) {
        return saved;
      }
    } catch {
      // ignore
    }
    return "notebook";
  });

  useEffect(() => {
    try {
      sessionStorage.setItem("smartnote_active_view", activeView);
    } catch {
      // ignore
    }
  }, [activeView]);
  const [activeNoteId, setActiveNoteId] = useState<string>("");
  const [activePdfId, setActivePdfId] = useState<string>("");
  const [citationSearchFocus, setCitationSearchFocus] = useState<string>("");
  const [splitPdfOpen, setSplitPdfOpen] = useState<boolean>(false);
  const [isNoteFullScreen, setIsNoteFullScreen] = useState<boolean>(false);
  const [isPdfFullScreen, setIsPdfFullScreen] = useState<boolean>(false);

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
  const [isPencilSettingsOpen, setIsPencilSettingsOpen] = useState(false);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [gestureHudMsg, setGestureHudMsg] = useState<string | null>(null);
  const isOnline = useOnlineStatus();

  // Apple Pencil Drawing & Gesture State
  const [tool, setTool] = useState<DrawingTool>("pen");
  const [color, setColor] = useState<string>("#254EDB");
  const [strokeWidth, setStrokeWidth] = useState<number>(3);
  const [pencilSettings, setPencilSettings] = useState<PencilSettings>(() =>
    loadPencilSettings()
  );
  const [palmRejection, setPalmRejection] = useState<boolean>(
    () => loadPencilSettings().palmRejection
  );
  const [pencilDetected, setPencilDetected] = useState<boolean>(false);
  const [nativePencilInfo, setNativePencilInfo] = useState<NativePencilInfo | null>(null);
  const [activeSketch, setActiveSketch] = useState<ActiveSketchController | null>(null);
  const handleActivateSketch = useCallback((next: ActiveSketchController | null) => {
    setActiveSketch((prev) => {
      if (prev === next) return prev;
      if (
        prev &&
        next &&
        prev.sketchId === next.sketchId &&
        prev.canUndo === next.canUndo &&
        prev.canRedo === next.canRedo &&
        prev.strokeCount === next.strokeCount &&
        prev.undo === next.undo &&
        prev.redo === next.redo &&
        prev.runOcrToMarkdown === next.runOcrToMarkdown
      ) {
        return prev;
      }
      return next;
    });
  }, []);
  const [squeezePalette, setSqueezePalette] = useState<{
    open: boolean;
    x: number;
    y: number;
  }>({ open: false, x: 240, y: 180 });

  const prevToolRef = useRef<DrawingTool>("pen");
  const toolRef = useRef<DrawingTool>("pen");
  toolRef.current = tool;
  const activeSketchRef = useRef<ActiveSketchController | null>(null);
  activeSketchRef.current = activeSketch;
  const pencilSettingsRef = useRef<PencilSettings>(pencilSettings);
  pencilSettingsRef.current = pencilSettings;

  const mdImportInputRef = useRef<HTMLInputElement | null>(null);

  // Debounced IndexedDB save queues so rapid typing or PDF sketching never blocks the main thread
  const pendingSavesRef = useRef<Map<string, { timer: number; note: ResearchNote }>>(
    new Map()
  );
  const pendingPdfSavesRef = useRef<Map<string, { timer: number; pdf: PdfDocumentRecord }>>(
    new Map()
  );

  const scheduleSaveNote = useCallback((note: ResearchNote) => {
    const existing = pendingSavesRef.current.get(note.id);
    if (existing) {
      window.clearTimeout(existing.timer);
    }
    const timer = window.setTimeout(() => {
      pendingSavesRef.current.delete(note.id);
      void saveNoteToVault(note);
    }, 220);
    pendingSavesRef.current.set(note.id, { timer, note });
  }, []);

  const scheduleSavePdf = useCallback((pdf: PdfDocumentRecord) => {
    const existing = pendingPdfSavesRef.current.get(pdf.id);
    if (existing) {
      window.clearTimeout(existing.timer);
    }
    const timer = window.setTimeout(() => {
      pendingPdfSavesRef.current.delete(pdf.id);
      void savePdfToVault(pdf);
    }, 1100);
    pendingPdfSavesRef.current.set(pdf.id, { timer, pdf });
  }, []);

  useEffect(() => {
    const flushAll = () => {
      for (const [id, entry] of pendingSavesRef.current.entries()) {
        window.clearTimeout(entry.timer);
        pendingSavesRef.current.delete(id);
        void saveNoteToVault(entry.note);
      }
      for (const [id, entry] of pendingPdfSavesRef.current.entries()) {
        window.clearTimeout(entry.timer);
        pendingPdfSavesRef.current.delete(id);
        void savePdfToVault(entry.pdf);
      }
    };
    window.addEventListener("pagehide", flushAll);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flushAll();
    });
    return () => window.removeEventListener("pagehide", flushAll);
  }, []);

  const notify = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 3400);
  }, []);

  const flashGestureHud = useCallback((label: string) => {
    setGestureHudMsg(label);
    setTimeout(() => {
      setGestureHudMsg((curr) => (curr === label ? null : curr));
    }, 1500);
  }, []);

  const selectToolWithHistory = useCallback((next: DrawingTool) => {
    setTool((curr) => {
      if (curr !== next) {
        prevToolRef.current = curr;
      }
      return next;
    });
  }, []);

  const handleChangePencilSettings = useCallback((next: PencilSettings) => {
    setPencilSettings(next);
    savePencilSettings(next);
  }, []);

  const handleTogglePalmRejection = useCallback(() => {
    setPalmRejection((prev) => {
      const next = !prev;
      setPencilSettings((s) => {
        const updated = { ...s, palmRejection: next };
        savePencilSettings(updated);
        return updated;
      });
      return next;
    });
  }, []);

  const handleDetectedApplePencil = useCallback(() => {
    setPencilDetected(true);
    if (pencilSettingsRef.current.autoPalmRejectionOnPen) {
      setPalmRejection(true);
    }
  }, []);

  const executePencilAction = useCallback(
    (
      action: Exclude<CustomPencilGestureAction, "system">,
      sourceLabel: string,
      coords?: { x?: number; y?: number }
    ) => {
      if (action === "ignore") return;

      if (action === "switchEraser") {
        const cur = toolRef.current;
        const target: DrawingTool =
          cur === "eraser"
            ? prevToolRef.current === "eraser"
              ? "pen"
              : prevToolRef.current
            : "eraser";
        selectToolWithHistory(target);
        flashGestureHud(`${sourceLabel} → ${TOOL_LABELS[target]}`);
        return;
      }

      if (action === "switchPrevious") {
        const cur = toolRef.current;
        const target: DrawingTool =
          prevToolRef.current !== cur ? prevToolRef.current : cur === "pen" ? "eraser" : "pen";
        selectToolWithHistory(target);
        flashGestureHud(`${sourceLabel} → ${TOOL_LABELS[target]}`);
        return;
      }

      if (action === "toggleLasso") {
        const cur = toolRef.current;
        const target: DrawingTool =
          cur === "lasso"
            ? prevToolRef.current === "lasso"
              ? "pen"
              : prevToolRef.current
            : "lasso";
        selectToolWithHistory(target);
        flashGestureHud(`${sourceLabel} → ${TOOL_LABELS[target]}`);
        return;
      }

      if (action === "undo") {
        activeSketchRef.current?.undo();
        flashGestureHud(`${sourceLabel} → Undo`);
        return;
      }

      if (action === "showPalette") {
        const cx = coords?.x ?? (typeof window !== "undefined" ? window.innerWidth / 2 : 320);
        const cy = coords?.y ?? (typeof window !== "undefined" ? window.innerHeight / 2 : 240);
        setSqueezePalette((p) => ({ open: !p.open, x: cx, y: cy }));
      }
    },
    [flashGestureHud, selectToolWithHistory]
  );

  // Subscribe to Native Apple Pencil UIPencilInteraction (Double-Tap & Pencil Pro Squeeze)
  useEffect(() => {
    void getNativePencilInfo().then((info) => {
      if (info) {
        setNativePencilInfo(info);
        if (info.prefersPencilOnlyDrawing) {
          setPalmRejection(true);
        }
      }
    });

    let unsub: (() => void) | undefined;
    void subscribeNativePencilGestures({
      onTap: (payload) => {
        const resolved = resolveGestureAction(
          pencilSettingsRef.current.doubleTapAction,
          payload.preferredAction as PencilPreferredAction,
          "switchEraser"
        );
        executePencilAction(resolved, "Pencil Double-Tap", {
          x: payload.x,
          y: payload.y,
        });
      },
      onSqueeze: (payload) => {
        const resolved = resolveGestureAction(
          pencilSettingsRef.current.squeezeAction,
          payload.preferredAction as PencilPreferredAction,
          "showPalette"
        );
        executePencilAction(resolved, "Pencil Squeeze", {
          x: payload.x,
          y: payload.y,
        });
      },
    }).then((cleanup) => {
      unsub = cleanup;
    });

    return () => {
      unsub?.();
    };
  }, [executePencilAction]);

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

  // Global Cmd/Ctrl + K search shortcut & Cmd/Ctrl + Shift + F / Esc Full Screen shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsSearchOpen(true);
        return;
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === "f" &&
        (activeView === "notebook" || activeView === "pdf")
      ) {
        e.preventDefault();
        if (activeView === "notebook") {
          setIsNoteFullScreen((f) => !f);
        } else {
          setIsPdfFullScreen((f) => !f);
        }
        return;
      }
      if (
        e.key === "Escape" &&
        (isNoteFullScreen || isPdfFullScreen) &&
        !isSearchOpen &&
        !isShareOpen &&
        !isIpadModalOpen &&
        !isPencilSettingsOpen
      ) {
        const tag = document.activeElement?.tagName;
        if (tag !== "TEXTAREA" && tag !== "INPUT") {
          e.preventDefault();
          if (activeView === "pdf") {
            setIsPdfFullScreen(false);
          } else {
            setIsNoteFullScreen(false);
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeView,
    isIpadModalOpen,
    isNoteFullScreen,
    isPdfFullScreen,
    isPencilSettingsOpen,
    isSearchOpen,
    isShareOpen,
  ]);

  // Prevent browser/WKWebView from navigating to a white screen if a file is dropped anywhere
  useEffect(() => {
    const preventFileNav = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes("Files")) {
        e.preventDefault();
      }
    };
    window.addEventListener("dragover", preventFileNav);
    window.addEventListener("drop", preventFileNav);
    return () => {
      window.removeEventListener("dragover", preventFileNav);
      window.removeEventListener("drop", preventFileNav);
    };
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

  const sortedFilteredNotes = useMemo(() => {
    const list =
      folderFilter === "All"
        ? [...notes]
        : notes.filter((n) => n.folder === folderFilter);
    return list.sort((a, b) => {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    });
  }, [notes, folderFilter]);

  const backlinks = useMemo(() => {
    if (!activeNote) return [];
    return computeBacklinks(activeNote, notes);
  }, [activeNote, notes]);

  const updateNote = useCallback(
    (noteId: string, patch: Partial<ResearchNote>) => {
      setNotes((prev) =>
        prev.map((n) => {
          if (n.id !== noteId) return n;
          let nextTags = patch.tags ?? n.tags;
          if (patch.content !== undefined && patch.tags === undefined) {
            // Sync newly typed inline #tags while preserving explicitly assigned tags
            const prevInline = new Set(extractInlineTags(n.content));
            const nextInline = extractInlineTags(patch.content);
            const manualTags = n.tags.filter((t) => !prevInline.has(t));
            nextTags = Array.from(new Set([...manualTags, ...nextInline]));
          }

          const next: ResearchNote = {
            ...n,
            ...patch,
            tags: nextTags,
            updatedAt: Date.now(),
          };
          scheduleSaveNote(next);
          return next;
        })
      );
    },
    [scheduleSaveNote]
  );

  const createNote = useCallback(
    (title?: string, initialContent = "", folder = "Lab Notes") => {
      const id = `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const fresh: ResearchNote = {
        id,
        title: title?.trim() || `Research Note ${notes.length + 1}`,
        folder,
        content: initialContent,
        tags: extractInlineTags(initialContent),
        paperTemplate: "grid",
        paperTint: isDark ? "midnight" : "cream",
        paperSpacing: "medium",
        showMarginLine: true,
        strokes: [],
        sketches: {},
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

  const handleRunOcrImage = async (imageBase64: string) => {
    if (!activeNote) return null;
    setIsOcrRunning(true);
    try {
      const data = await runHandwritingOcr({
        imageBase64,
        mimeType: "image/png",
        noteTitle: activeNote.title,
      });

      const mergedKeywords = Array.from(
        new Set([
          ...activeNote.ocrKeywords,
          ...(Array.isArray(data.keywords) ? data.keywords : []),
        ])
      ).slice(0, 16);
      const mergedEquations = Array.from(
        new Set([
          ...activeNote.ocrEquations,
          ...(Array.isArray(data.equations) ? data.equations : []),
        ])
      );

      updateNote(activeNote.id, {
        ocrText: [activeNote.ocrText, data.transcript || ""]
          .filter(Boolean)
          .filter((v, idx, arr) => arr.indexOf(v) === idx)
          .join("\n\n"),
        ocrKeywords: mergedKeywords,
        ocrEquations: mergedEquations,
        ocrUpdatedAt: Date.now(),
      });
      notify(
        data.transcript?.trim()
          ? "Transcribed handwriting & math into LaTeX Markdown."
          : "Sketch indexed (no handwritten text detected)."
      );
      return {
        transcript: data.transcript || "",
        keywords: mergedKeywords,
        equations: mergedEquations,
      };
    } catch (err: unknown) {
      notify(err instanceof Error ? err.message : "OCR failed.");
      return null;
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
    const stripped = raw.replace(/^---\n[\s\S]*?\n---\n*/, "").trim();
    createNote(baseName, stripped, "Imported");
    notify(`Imported "${file.name}" into local vault.`);
  };

  const handleImportVaultBackup = (payload: {
    notes: ResearchNote[];
    citations: CitationEntry[];
  }) => {
    const migratedNotes = payload.notes.map((n) => migrateNoteToInlineSketches(n).note);
    setNotes(migratedNotes);
    for (const n of migratedNotes) void saveNoteToVault(n);
    if (payload.citations.length > 0) {
      setCitations(payload.citations);
      for (const c of payload.citations) void saveCitationToVault(c);
    }
    if (migratedNotes.length > 0) {
      setActiveNoteId(migratedNotes[0].id);
    }
  };

  const handleUploadPdf = useCallback(
    async (file: File) => {
      try {
        const { createPdfLoadingTask, readFileAsArrayBuffer } = await import(
          "./lib/pdfLoader"
        );
        const buffer = await readFileAsArrayBuffer(file);
        const loadingTask = createPdfLoadingTask(buffer);
        const doc = await loadingTask.promise;
        const numPages = Math.max(1, doc.numPages || 1);
        await doc.cleanup();
        await loadingTask.destroy();

        const record: PdfDocumentRecord = {
          id: `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          title: file.name.replace(/\.pdf$/i, "") || "Research Paper",
          fileName: file.name || "document.pdf",
          pageCount: numPages,
          data: buffer,
          annotations: [],
          updatedAt: Date.now(),
        };
        setPdfs((prev) => [record, ...prev]);
        setActivePdfId(record.id);
        void savePdfToVault(record);
        notify(`Loaded "${record.title}" (${numPages} page${numPages > 1 ? "s" : ""}).`);
      } catch (err: unknown) {
        console.error("PDF load error:", err);
        const detail =
          err instanceof Error && err.message ? ` (${err.message})` : "";
        notify(`Could not open PDF file${detail}`);
        throw err;
      }
    },
    [notify]
  );

  const handleUpdatePdfAnnotations = useCallback(
    (pdfId: string, annotations: PdfAnnotationItem[]) => {
      setPdfs((prev) =>
        prev.map((p) => {
          if (p.id !== pdfId) return p;
          const updated = { ...p, annotations, updatedAt: Date.now() };
          scheduleSavePdf(updated);
          return updated;
        })
      );
    },
    [scheduleSavePdf]
  );

  const handleLinkPdfCitation = (pdfId: string, citationId: string | undefined) => {
    setPdfs((prev) =>
      prev.map((p) => {
        if (p.id !== pdfId) return p;
        const updated = { ...p, citationId, updatedAt: Date.now() };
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
      .map((a) => {
        const firstTool = a.strokes?.[0]?.tool ?? a.stroke?.tool;
        const label =
          a.kind === "ink"
            ? firstTool === "highlighter"
              ? "fluorescent highlight"
              : "margin note"
            : a.kind;
        return `- **Page ${a.page} (${label})**: ${a.text || ""}`;
      })
      .join("\n");

    const body = `## Extracted PDF Annotations\n\n${citeHeader}${
      lines || "No text highlights or margin notes recorded yet."
    }`;

    createNote(`Notes — ${pdf.title}`, body, "Literature");
    notify(`Extracted ${pdf.annotations.length} PDF annotation regions into a Bear note.`);
  };

  const handleSendPdfExcerptToActiveNote = useCallback(
    (quote: string, page: number, citeKey?: string) => {
      if (!activeNote) return;
      const citeSuffix = citeKey ? ` [@${citeKey}, p. ${page}]` : ` *(p. ${page})*`;
      const block = `> ${quote.trim()}${citeSuffix}`;
      const base = activeNote.content.trimEnd();
      updateNote(activeNote.id, {
        content: base ? `${base}\n\n${block}` : block,
      });
      notify(`Inserted p. ${page} quote into "${activeNote.title}".`);
    },
    [activeNote, notify, updateNote]
  );

  const handleAppendMarkdownToActiveNote = useCallback(
    (markdownBlock: string, page: number) => {
      if (!activeNote) return;
      const base = activeNote.content.trimEnd();
      updateNote(activeNote.id, {
        content: base ? `${base}\n\n${markdownBlock.trim()}` : markdownBlock.trim(),
      });
      notify(`Saved p. ${page} AI explanation into "${activeNote.title}".`);
    },
    [activeNote, notify, updateNote]
  );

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
    <div className="h-[100dvh] w-screen flex flex-col overflow-hidden bg-[#F6F7F9] dark:bg-[#0E1117] text-[#111827] dark:text-[#F1F5F9] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      {/* Top Navigation Bar (hidden during Full Screen Focus Mode in Notes or PDF Studio) */}
      {!(
        (isNoteFullScreen && activeView === "notebook") ||
        (isPdfFullScreen && activeView === "pdf")
      ) && (
      <header className="h-13 shrink-0 px-4 sm:px-5 flex items-center justify-between gap-4 sm:gap-8 bg-white dark:bg-[#11161F] border-b border-[#E2E6EC] dark:border-[#242B38]">
        <button
          type="button"
          onClick={() => setActiveView("notebook")}
          className="flex items-center gap-2 text-lg font-display font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
        >
          <img
            src={`${import.meta.env.BASE_URL}logo-mark.png`}
            alt=""
            className="w-8 h-8 rounded-lg object-cover border border-slate-200 dark:border-slate-700"
          />
          <span>SmartNote</span>
        </button>

        <nav className="flex items-center gap-5 sm:gap-6 overflow-x-auto no-scrollbar">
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

        <div className="shrink-0">
          <button
            type="button"
            onClick={() => setIsShareOpen(true)}
            disabled={!activeNote}
            className="px-3.5 py-1.5 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
          >
            Share / PDF
          </button>
        </div>
      </header>
      )}

      {/* Main Content Viewport */}
      {isLoadingVault ? (
        <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
          Loading local-first research vault...
        </div>
      ) : activeView === "notebook" ? (
        <div className="relative flex-1 flex overflow-hidden">
          {/* Backdrop for iPad slide-over sidebar */}
          {sidebarOpen && !isNoteFullScreen && (
            <div
              onClick={() => setSidebarOpen(false)}
              className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden"
            />
          )}

          {/* Left Vault Sidebar */}
          {sidebarOpen && !isNoteFullScreen && (
            <aside className="fixed inset-y-0 left-0 z-40 w-72 shadow-2xl lg:static lg:w-64 lg:shadow-none shrink-0 border-r border-[#E2E6EC] dark:border-[#242B38] bg-white dark:bg-[#11161F] flex flex-col pt-[env(safe-area-inset-top)] lg:pt-0">
              <div className="p-3 space-y-2 border-b border-[#E2E6EC] dark:border-[#242B38]">
                <button
                  type="button"
                  onClick={() => setIsSearchOpen(true)}
                  className="w-full h-10 px-3 rounded-lg bg-[#F6F7F9] dark:bg-[#161B24] border border-[#E2E6EC] dark:border-[#2C3444] text-xs text-slate-500 dark:text-slate-400 flex items-center justify-between hover:border-[#254EDB] transition-colors"
                >
                  <span className="flex items-center gap-2 truncate">
                    <Search className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Search Notes &amp; Ink</span>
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
                      if (f) void handleImportMarkdownFile(f);
                      e.target.value = "";
                    }}
                  />
                </div>
              </div>

              {/* Folder Filter & Theme */}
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
                {sortedFilteredNotes.map((n) => {
                  const isActive = n.id === activeNote?.id;
                  const strokeTotal = countNoteInkStrokes(n);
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
                        <div className="text-xs font-semibold truncate flex items-center gap-1">
                          {n.pinned && (
                            <Pin className="w-3 h-3 text-amber-500 shrink-0 fill-amber-500" />
                          )}
                          <span className="truncate">{n.title}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                          {n.folder} · {n.paperTemplate}
                          {strokeTotal > 0 ? " · sketch" : ""}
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

              {/* Install on iPad Guide Trigger */}
              <div className="p-3 border-t border-[#E2E6EC] dark:border-[#242B38]">
                <PWAInstallTrigger onOpenGuide={() => setIsIpadModalOpen(true)} />
              </div>
            </aside>
          )}

          {/* Main Unified Bear Note + Optional Side-by-Side PDF Reference Reader */}
          {activeNote ? (
            <div className="flex-1 flex flex-col overflow-hidden">
              {/* Sub-Toolbar: Sidebar Toggle, Paper Quick Selectors, Split PDF Companion, Full Screen & Inspector */}
              {!isNoteFullScreen && (
              <div className="px-3 sm:px-4 py-1.5 bg-white dark:bg-[#11161F] border-b border-[#E2E6EC] dark:border-[#242B38] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSidebarOpen((s) => !s)}
                    title={sidebarOpen ? "Hide Vault Sidebar" : "Show Vault Sidebar"}
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                  >
                    {sidebarOpen ? (
                      <PanelLeftClose className="w-4 h-4" />
                    ) : (
                      <PanelLeftOpen className="w-4 h-4" />
                    )}
                  </button>

                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate hidden sm:inline">
                    {activeNote.folder} /{" "}
                    <strong className="text-slate-800 dark:text-slate-100 font-semibold">
                      {activeNote.title || "Untitled"}
                    </strong>
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    aria-label="Paper Template"
                    value={activeNote.paperTemplate}
                    onChange={(e) =>
                      updateNote(activeNote.id, {
                        paperTemplate: e.target.value as PaperTemplate,
                      })
                    }
                    className="h-8 px-2 rounded-lg text-xs border border-[#E2E6EC] dark:border-[#2C3444] bg-white dark:bg-[#161B24] text-slate-700 dark:text-slate-200 xl:hidden"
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
                    className="h-8 px-2 rounded-lg text-xs border border-[#E2E6EC] dark:border-[#2C3444] bg-white dark:bg-[#161B24] text-slate-700 dark:text-slate-200 xl:hidden"
                  >
                    <option value="cream">Cream</option>
                    <option value="white">White</option>
                    <option value="slate">Slate</option>
                    <option value="midnight">Midnight</option>
                  </select>

                  {/* Researcher iPad Companion: Side-by-Side PDF Paper Reader */}
                  <button
                    type="button"
                    onClick={() => setSplitPdfOpen((v) => !v)}
                    title="Open Research PDF side-by-side next to your Bear note (1-tap send quotes)"
                    className={`min-h-[34px] px-2.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border transition-colors ${
                      splitPdfOpen
                        ? "bg-blue-50 dark:bg-blue-950/40 border-[#254EDB] text-[#254EDB] dark:text-[#60A5FA]"
                        : "border-[#E2E6EC] dark:border-[#2C3444] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    }`}
                  >
                    <BookOpenCheck className="w-3.5 h-3.5" />
                    <span>Split PDF</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsNoteFullScreen(true)}
                    title="Full Screen Focus Mode (⌘⇧F)"
                    className="min-h-[34px] px-2.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border border-[#E2E6EC] dark:border-[#2C3444] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Full Screen</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setInspectorOpen(true)}
                    title="Paper Layout, Tags, OCR & Backlinks"
                    className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-[#E2E6EC] dark:border-[#2C3444] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 xl:hidden"
                  >
                    <SlidersHorizontal className="w-4 h-4" />
                  </button>
                </div>
              </div>
              )}

              <div className="flex-1 flex overflow-hidden">
                <div
                  className={`flex-1 grid overflow-hidden ${
                    splitPdfOpen ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1"
                  }`}
                >
                  {/* Bear-Style Unified Paper Sheet (Markdown + Inline Apple Pencil Sketches) */}
                  <div className="h-full overflow-hidden">
                    <BearNoteEditor
                      note={activeNote}
                      allNotes={notes}
                      citations={citations}
                      tool={tool}
                      color={color}
                      strokeWidth={strokeWidth}
                      palmRejection={palmRejection}
                      pencilDetected={pencilDetected}
                      pencilSettings={pencilSettings}
                      isOcrRunning={isOcrRunning}
                      isFullScreen={isNoteFullScreen}
                      onToggleFullScreen={() => setIsNoteFullScreen((f) => !f)}
                      activeSketch={activeSketch}
                      onActivateSketch={handleActivateSketch}
                      onSelectTool={selectToolWithHistory}
                      onSelectColor={setColor}
                      onSelectWidth={setStrokeWidth}
                      onTogglePalmRejection={handleTogglePalmRejection}
                      onDetectedApplePencil={handleDetectedApplePencil}
                      onOpenPencilSettings={() => setIsPencilSettingsOpen(true)}
                      onUpdateNote={(patch) => updateNote(activeNote.id, patch)}
                      onNavigateNoteByTitle={handleNavigateNoteByTitle}
                      onOpenCitation={(citeKey) => {
                        setCitationSearchFocus(citeKey);
                        setActiveView("citations");
                      }}
                      onRunOcrImage={handleRunOcrImage}
                      onGestureNotice={flashGestureHud}
                    />
                  </div>

                  {/* Optional iPad Split-View PDF Companion */}
                  {splitPdfOpen && (
                    <div className="h-full overflow-hidden border-t lg:border-t-0 lg:border-l border-[#E2E6EC] dark:border-[#242B38]">
                      <PdfErrorBoundary onUploadFallback={handleUploadPdf}>
                        <PdfStudioView
                          pdfs={pdfs}
                          activePdfId={activePdfId}
                          citations={citations}
                          compact
                          palmRejection={palmRejection}
                          pencilDetected={pencilDetected}
                          pencilSettings={pencilSettings}
                          onTogglePalmRejection={handleTogglePalmRejection}
                          onDetectedApplePencil={handleDetectedApplePencil}
                          onGestureNotice={flashGestureHud}
                          onToggleFullScreen={() => {
                            setSplitPdfOpen(false);
                            setActiveView("pdf");
                            setIsPdfFullScreen(true);
                          }}
                          onSelectPdf={setActivePdfId}
                          onUploadPdf={handleUploadPdf}
                          onUpdatePdfAnnotations={handleUpdatePdfAnnotations}
                          onLinkPdfCitation={handleLinkPdfCitation}
                          onExtractToNote={handleExtractPdfToNote}
                          onSendExcerptToNote={handleSendPdfExcerptToActiveNote}
                          onAppendMarkdownToNote={handleAppendMarkdownToActiveNote}
                          onCloseCompact={() => setSplitPdfOpen(false)}
                        />
                      </PdfErrorBoundary>
                    </div>
                  )}
                </div>

                {!isNoteFullScreen && (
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
                    const skOcr = Object.values(activeNote.sketches ?? {})
                      .map((s) => s.ocrText?.trim() ?? "")
                      .filter(Boolean);
                    const combined = [activeNote.ocrText?.trim(), ...skOcr]
                      .filter(Boolean)
                      .join("\n\n");
                    if (!combined) return;
                    const addition = `\n\n### Handwritten Notes (OCR)\n${combined}`;
                    updateNote(activeNote.id, {
                      content: `${activeNote.content}${addition}`,
                    });
                    notify("Appended OCR transcript to Bear note.");
                  }}
                  onLinkMention={handleLinkUnlinkedMention}
                  isDrawerOpen={inspectorOpen}
                  onCloseDrawer={() => setInspectorOpen(false)}
                />
                )}
              </div>
            </div>
          ) : null}
        </div>
      ) : activeView === "graph" ? (
        <Suspense fallback={<ViewFallback />}>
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
        </Suspense>
      ) : activeView === "pdf" ? (
        <PdfErrorBoundary onUploadFallback={handleUploadPdf}>
          <PdfStudioView
            pdfs={pdfs}
            activePdfId={activePdfId}
            citations={citations}
            isFullScreen={isPdfFullScreen}
            palmRejection={palmRejection}
            pencilDetected={pencilDetected}
            pencilSettings={pencilSettings}
            onTogglePalmRejection={handleTogglePalmRejection}
            onDetectedApplePencil={handleDetectedApplePencil}
            onGestureNotice={flashGestureHud}
            onToggleFullScreen={() => setIsPdfFullScreen((f) => !f)}
            onSelectPdf={setActivePdfId}
            onUploadPdf={handleUploadPdf}
            onUpdatePdfAnnotations={handleUpdatePdfAnnotations}
            onLinkPdfCitation={handleLinkPdfCitation}
            onExtractToNote={handleExtractPdfToNote}
            onSendExcerptToNote={handleSendPdfExcerptToActiveNote}
            onAppendMarkdownToNote={handleAppendMarkdownToActiveNote}
          />
        </PdfErrorBoundary>
      ) : (
        <Suspense fallback={<ViewFallback />}>
          <CitationsView
            citations={citations}
            initialSearch={citationSearchFocus}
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
        </Suspense>
      )}

      {/* Apple Pencil Pro Squeeze / Contextual Floating Palette */}
      <FloatingSqueezePalette
        open={squeezePalette.open}
        x={squeezePalette.x}
        y={squeezePalette.y}
        tool={tool}
        color={color}
        canUndo={Boolean(activeSketch?.canUndo)}
        canRedo={Boolean(activeSketch?.canRedo)}
        onSelectTool={selectToolWithHistory}
        onSelectColor={setColor}
        onUndo={() => activeSketch?.undo()}
        onRedo={() => activeSketch?.redo()}
        onClose={() => setSqueezePalette((p) => ({ ...p, open: false }))}
      />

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

      <PencilSettingsModal
        isOpen={isPencilSettingsOpen}
        settings={pencilSettings}
        nativeInfo={nativePencilInfo}
        notes={notes}
        citations={citations}
        onChangeSettings={handleChangePencilSettings}
        onImportVaultBackup={handleImportVaultBackup}
        onSimulateTap={() => {
          window.dispatchEvent(
            new CustomEvent("smartnote:pencilTap", {
              detail: { preferredAction: "switchEraser" },
            })
          );
        }}
        onSimulateSqueeze={() => {
          window.dispatchEvent(
            new CustomEvent("smartnote:pencilSqueeze", {
              detail: {
                preferredAction: "showContextualPalette",
                x: window.innerWidth / 2,
                y: window.innerHeight / 2,
              },
            })
          );
        }}
        onClose={() => setIsPencilSettingsOpen(false)}
        onNotify={notify}
      />

      {/* Apple Pencil Gesture HUD Pill */}
      {gestureHudMsg && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-1.5 rounded-full bg-slate-900/90 dark:bg-white/95 text-white dark:text-slate-900 text-xs font-semibold shadow-xl backdrop-blur-md pointer-events-none">
          {gestureHudMsg}
        </div>
      )}

      {!isOnline && (
        <div className="fixed bottom-5 left-5 z-50 px-3.5 py-2 rounded-xl bg-amber-600 text-white text-xs font-medium shadow-lg">
          Offline Mode — Local Bear notes, inline sketches &amp; PDFs active
        </div>
      )}

      {toastMsg && (
        <div className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium shadow-lg">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
