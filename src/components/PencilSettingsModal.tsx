import React, { useRef, useState } from "react";
import {
  Check,
  Download,
  KeyRound,
  PenTool,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import type { CitationEntry, ResearchNote } from "../types/vault";
import {
  isNativeIOS,
  type CustomPencilGestureAction,
  type NativePencilInfo,
  type PencilSettings,
} from "../lib/pencil";
import { loadAiConfig, saveAiConfig, type RuntimeAiConfig } from "../lib/aiClient";
import { exportOrShareFile } from "../lib/fileExport";

interface PencilSettingsModalProps {
  isOpen: boolean;
  settings: PencilSettings;
  nativeInfo: NativePencilInfo | null;
  notes: ResearchNote[];
  citations: CitationEntry[];
  onChangeSettings: (next: PencilSettings) => void;
  onImportVaultBackup: (payload: { notes: ResearchNote[]; citations: CitationEntry[] }) => void;
  onSimulateTap: () => void;
  onSimulateSqueeze: () => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

const GESTURE_OPTIONS: Array<{ value: CustomPencilGestureAction; label: string }> = [
  { value: "system", label: "Follow iPadOS Apple Pencil Setting" },
  { value: "switchEraser", label: "Toggle Current Tool ↔ Eraser" },
  { value: "switchPrevious", label: "Switch Current Tool ↔ Previous Tool" },
  { value: "showPalette", label: "Open Floating Pencil Palette" },
  { value: "toggleLasso", label: "Toggle Current Tool ↔ Lasso Select" },
  { value: "undo", label: "Undo Last Ink Stroke" },
  { value: "ignore", label: "Do Nothing" },
];

export const PencilSettingsModal: React.FC<PencilSettingsModalProps> = ({
  isOpen,
  settings,
  nativeInfo,
  notes,
  citations,
  onChangeSettings,
  onImportVaultBackup,
  onSimulateTap,
  onSimulateSqueeze,
  onClose,
  onNotify,
}) => {
  const [aiCfg, setAiCfg] = useState<RuntimeAiConfig>(() => loadAiConfig());
  const [savedKeyNotice, setSavedKeyNotice] = useState(false);
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const updateField = <K extends keyof PencilSettings>(key: K, val: PencilSettings[K]) => {
    onChangeSettings({ ...settings, [key]: val });
  };

  const handleSaveAi = () => {
    saveAiConfig(aiCfg);
    setSavedKeyNotice(true);
    setTimeout(() => setSavedKeyNotice(false), 1800);
    onNotify("Saved iPad AI & server configuration.");
  };

  const handleExportBackup = async () => {
    const payload = JSON.stringify(
      {
        format: "smartnote-vault-v2",
        exportedAt: new Date().toISOString(),
        notes,
        citations,
      },
      null,
      2
    );
    const stamp = new Date().toISOString().slice(0, 10);
    await exportOrShareFile({
      fileName: `smartnote-vault-${stamp}.json`,
      mimeType: "application/json;charset=utf-8",
      data: payload,
      title: "SmartNote Research Vault Backup",
    });
    onNotify("Exported local research vault backup (.json).");
  };

  const handleRestoreFile = async (file: File) => {
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed.notes)) {
        throw new Error("Invalid backup file.");
      }
      onImportVaultBackup({
        notes: parsed.notes,
        citations: Array.isArray(parsed.citations) ? parsed.citations : [],
      });
      onNotify(`Restored ${parsed.notes.length} notes from backup.`);
      onClose();
    } catch {
      onNotify("Could not read vault backup JSON.");
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg max-h-[88vh] bg-white dark:bg-[#11161F] border border-[#E2E6EC] dark:border-[#242B38] rounded-2xl shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E2E6EC] dark:border-[#242B38]">
          <div className="flex items-center gap-2.5">
            <PenTool className="w-4 h-4 text-[#254EDB]" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Apple Pencil Gestures &amp; iPad Studio
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {isNativeIOS()
                  ? `Native iPadOS Bridge Active (System tap: ${nativeInfo?.preferredTapAction ?? "switchEraser"})`
                  : "Low-Latency 240Hz Ink Engine · Gesture & Standalone AI Preferences"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* 1. Hardware Barrel Gestures */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Apple Pencil Barrel Gestures
              </h3>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onSimulateTap}
                  className="px-2 py-1 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  Test Double-Tap
                </button>
                <button
                  type="button"
                  onClick={onSimulateSqueeze}
                  className="px-2 py-1 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                >
                  Test Squeeze
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 block">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  Double-Tap (Pencil 2 / Pro)
                </span>
                <select
                  value={settings.doubleTapAction}
                  onChange={(e) =>
                    updateField("doubleTapAction", e.target.value as CustomPencilGestureAction)
                  }
                  className="w-full h-9 px-2.5 rounded-lg text-xs bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none"
                >
                  {GESTURE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 block">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  Squeeze (Apple Pencil Pro)
                </span>
                <select
                  value={settings.squeezeAction}
                  onChange={(e) =>
                    updateField("squeezeAction", e.target.value as CustomPencilGestureAction)
                  }
                  className="w-full h-9 px-2.5 rounded-lg text-xs bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none"
                >
                  {GESTURE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>

          {/* 2. On-Canvas Stroke & Multi-Touch Gestures */}
          <section className="space-y-2.5 pt-4 border-t border-slate-200 dark:border-slate-800">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Stroke &amp; Touch Gestures
            </h3>

            {(
              [
                {
                  key: "autoPalmRejectionOnPen",
                  title: "Auto Palm Rejection on Pencil Contact",
                  desc: "Automatically locks drawing to Apple Pencil when detected so fingers smoothly scroll the Bear sheet.",
                },
                {
                  key: "holdToSnapShapes",
                  title: "Draw & Hold to Snap Geometric Shapes",
                  desc: "Pause 0.4s at the end of a stroke to snap lines, axes, rectangles, circles, ellipses, and polygons.",
                },
                {
                  key: "scratchToErase",
                  title: "Scratch-Out Gesture to Erase",
                  desc: "Scribble back-and-forth quickly over handwritten ink to erase it without switching tools.",
                },
                {
                  key: "twoFingerUndo",
                  title: "2-Finger Tap Undo · 3-Finger Tap Redo",
                  desc: "Tap an inline sketch with two fingers to undo or three fingers to redo.",
                },
                {
                  key: "hoverPreview",
                  title: "Apple Pencil Hover Nib Preview",
                  desc: "Show live ink size & eraser radius ring while hovering above the iPad display.",
                },
                {
                  key: "tapBelowToSketch",
                  title: "Tap Bottom Paper with Pencil to Add Sketch",
                  desc: "Touching open space at the bottom of a note with Apple Pencil creates a new inline sketch block.",
                },
              ] as Array<{ key: keyof PencilSettings; title: string; desc: string }>
            ).map((item) => (
              <label
                key={item.key}
                className="flex items-start justify-between gap-3 p-2.5 rounded-xl bg-[#F8FAFC] dark:bg-[#151B25] border border-slate-200/70 dark:border-slate-800 cursor-pointer"
              >
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    {item.title}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                    {item.desc}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(settings[item.key])}
                  onChange={(e) => updateField(item.key, e.target.checked)}
                  className="mt-1 w-4 h-4 rounded accent-[#254EDB] shrink-0"
                />
              </label>
            ))}
          </section>

          {/* 3. Standalone iPad Gemini Key & Server Config */}
          <section className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[#254EDB]" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Standalone iPad AI (OCR → LaTeX &amp; Semantic Search)
              </h3>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              When installed natively on your iPad, enter a Gemini API key to run Handwriting →
              LaTeX OCR and Semantic Vector Search directly on-device (stored only on this iPad).
              DOI &amp; arXiv lookups work automatically without a key.
            </p>

            <div className="space-y-2">
              <div className="relative">
                <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  value={aiCfg.geminiApiKey}
                  onChange={(e) => setAiCfg((c) => ({ ...c, geminiApiKey: e.target.value }))}
                  placeholder="Gemini API Key (AIza...) — optional if using desktop server"
                  className="w-full h-9 pl-8 pr-3 rounded-lg text-xs font-mono bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none focus:border-[#254EDB]"
                />
              </div>

              <input
                type="url"
                value={aiCfg.serverBaseUrl}
                onChange={(e) => setAiCfg((c) => ({ ...c, serverBaseUrl: e.target.value }))}
                placeholder="Optional Desktop Server URL (e.g. http://192.168.1.10:3000)"
                className="w-full h-9 px-3 rounded-lg text-xs font-mono bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none focus:border-[#254EDB]"
              />

              <button
                type="button"
                onClick={handleSaveAi}
                className="min-h-[36px] px-3.5 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] flex items-center gap-1.5"
              >
                {savedKeyNotice ? <Check className="w-3.5 h-3.5" /> : null}
                <span>{savedKeyNotice ? "Saved on iPad" : "Save AI Settings"}</span>
              </button>
            </div>
          </section>

          {/* 4. Local Research Vault Backup */}
          <section className="space-y-2.5 pt-4 border-t border-slate-200 dark:border-slate-800">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              iPad Vault Backup &amp; Sync (.json)
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleExportBackup}
                className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-[#161B24] text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Backup Vault</span>
              </button>
              <button
                type="button"
                onClick={() => backupInputRef.current?.click()}
                className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-[#161B24] text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center justify-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Restore Backup</span>
              </button>
              <input
                ref={backupInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleRestoreFile(f);
                  e.target.value = "";
                }}
              />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
