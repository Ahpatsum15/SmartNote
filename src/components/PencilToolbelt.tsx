import React from "react";
import {
  Eraser,
  Hand,
  Highlighter,
  Lasso,
  Maximize2,
  Minimize2,
  PenTool,
  Pencil,
  PlusSquare,
  Redo2,
  Settings2,
  Sparkles,
  Undo2,
  X,
} from "lucide-react";
import type { DrawingTool } from "../types/vault";
import { INK_COLORS, WIDTH_PRESETS } from "../lib/ink";

export interface ActiveSketchController {
  sketchId: string;
  canUndo: boolean;
  canRedo: boolean;
  strokeCount: number;
  undo: () => void;
  redo: () => void;
  runOcrToMarkdown: () => void;
}

interface PencilToolbeltProps {
  tool: DrawingTool;
  color: string;
  strokeWidth: number;
  palmRejection: boolean;
  pencilDetected: boolean;
  activeSketch: ActiveSketchController | null;
  isOcrRunning: boolean;
  isFullScreen?: boolean;
  onToggleFullScreen?: () => void;
  onSelectTool: (tool: DrawingTool) => void;
  onSelectColor: (color: string) => void;
  onSelectWidth: (width: number) => void;
  onTogglePalmRejection: () => void;
  onInsertSketch: () => void;
  onOpenPencilSettings: () => void;
}

const TOOLS: Array<{
  id: DrawingTool;
  label: string;
  hint: string;
  icon: React.FC<{ className?: string }>;
  activeClass: string;
}> = [
  {
    id: "pen",
    label: "Pen",
    hint: "Pressure-sensitive fountain pen (hold to snap shapes, scratch to erase)",
    icon: PenTool,
    activeClass: "bg-[#254EDB] text-white shadow-xs",
  },
  {
    id: "fineliner",
    label: "Fine",
    hint: "Technical fineliner for diagrams & axes",
    icon: Pencil,
    activeClass: "bg-[#254EDB] text-white shadow-xs",
  },
  {
    id: "highlighter",
    label: "Mark",
    hint: "Multiply ink highlighter (renders beneath pen ink)",
    icon: Highlighter,
    activeClass: "bg-amber-600 text-white shadow-xs",
  },
  {
    id: "eraser",
    label: "Erase",
    hint: "Segment-accurate stroke eraser (Apple Pencil double-tap toggles)",
    icon: Eraser,
    activeClass: "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-xs",
  },
  {
    id: "lasso",
    label: "Lasso",
    hint: "Circle equations or diagrams to move, recolor, duplicate, or convert to LaTeX",
    icon: Lasso,
    activeClass: "bg-violet-600 text-white shadow-xs",
  },
];

export const PencilToolbelt: React.FC<PencilToolbeltProps> = ({
  tool,
  color,
  strokeWidth,
  palmRejection,
  pencilDetected,
  activeSketch,
  isOcrRunning,
  isFullScreen = false,
  onToggleFullScreen,
  onSelectTool,
  onSelectColor,
  onSelectWidth,
  onTogglePalmRejection,
  onInsertSketch,
  onOpenPencilSettings,
}) => {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-1.5 bg-white/95 dark:bg-[#141923]/95 backdrop-blur-md border-b border-[#E2E6EC] dark:border-[#242B38]">
      {/* Left: Drawing Tools + Insert Inline Sketch */}
      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
        <button
          type="button"
          onClick={onInsertSketch}
          title="Insert inline Bear-style Pencil sketch block at cursor"
          className="min-h-[38px] px-2.5 mr-1 flex items-center gap-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-[#254EDB] dark:text-[#60A5FA] border border-blue-200/70 dark:border-blue-800/60 text-xs font-semibold hover:bg-blue-100/80 dark:hover:bg-blue-900/40 transition-colors whitespace-nowrap shrink-0"
        >
          <PlusSquare className="w-3.5 h-3.5" />
          <span>+ Sketch</span>
        </button>

        {TOOLS.map((t) => {
          const Icon = t.icon;
          const active = tool === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onSelectTool(t.id)}
              title={t.hint}
              className={`min-h-[38px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? t.activeClass
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Center: Color Swatches & Nib Widths */}
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-100 dark:bg-[#1D2432]">
          {INK_COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              aria-label={c.label}
              title={c.label}
              onClick={() => {
                onSelectColor(c.value);
                if (tool === "eraser" || tool === "lasso") onSelectTool("pen");
              }}
              className={`w-5 h-5 rounded-full border transition-transform ${
                color === c.value
                  ? "scale-115 ring-2 ring-[#254EDB] ring-offset-1 dark:ring-offset-[#1D2432]"
                  : "border-slate-300 dark:border-slate-600"
              }`}
              style={{ backgroundColor: c.value }}
            />
          ))}
        </div>

        <div className="hidden md:flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-[#1D2432]">
          {WIDTH_PRESETS.map((w) => (
            <button
              key={w.value}
              type="button"
              title={`${w.label} (${w.value}pt)`}
              onClick={() => onSelectWidth(w.value)}
              className={`w-7 h-7 rounded-md flex items-center justify-center transition-colors ${
                Math.abs(strokeWidth - w.value) < 0.2
                  ? "bg-white dark:bg-[#2B3548] shadow-xs"
                  : "hover:bg-white/60 dark:hover:bg-slate-800"
              }`}
            >
              <span
                className="rounded-full bg-slate-800 dark:bg-slate-100 block"
                style={{
                  width: `${Math.max(4, Math.min(13, w.value * 1.8))}px`,
                  height: `${Math.max(4, Math.min(13, w.value * 1.8))}px`,
                }}
              />
            </button>
          ))}
        </div>
      </div>

      {/* Right: Active Sketch Undo/Redo, Palm Reject, Ink->LaTeX & Gesture Settings */}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => activeSketch?.undo()}
          disabled={!activeSketch?.canUndo}
          title="Undo (or 2-finger tap on sketch)"
          className="min-h-[38px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => activeSketch?.redo()}
          disabled={!activeSketch?.canRedo}
          title="Redo (or 3-finger tap on sketch)"
          className="min-h-[38px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
        >
          <Redo2 className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onTogglePalmRejection}
          title={
            palmRejection
              ? "Apple Pencil Only (Fingers scroll paper smoothly, Pencil draws)"
              : "Touch & Pencil Drawing Enabled (Tap to lock to Apple Pencil only)"
          }
          className={`min-h-[38px] px-2.5 flex items-center gap-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            palmRejection
              ? "bg-emerald-600 text-white"
              : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          }`}
        >
          <Hand className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">
            {palmRejection ? (pencilDetected ? "Pencil Active" : "Pencil Only") : "Finger + Pen"}
          </span>
        </button>

        {activeSketch && activeSketch.strokeCount > 0 && (
          <button
            type="button"
            disabled={isOcrRunning}
            onClick={() => activeSketch.runOcrToMarkdown()}
            title="Transcribe active sketch handwriting & math equations into LaTeX Markdown below"
            className="min-h-[38px] px-2.5 flex items-center gap-1.5 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">
              {isOcrRunning ? "Transcribing..." : "Ink → LaTeX"}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenPencilSettings}
          title="Apple Pencil Gestures & iPad AI Settings"
          className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <Settings2 className="w-4 h-4" />
        </button>

        {onToggleFullScreen && (
          <button
            type="button"
            onClick={onToggleFullScreen}
            title={
              isFullScreen
                ? "Exit Full Screen Note Mode (Esc)"
                : "Enter Full Screen Distraction-Free Note Mode"
            }
            className={`min-h-[38px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              isFullScreen
                ? "bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-xs"
                : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            }`}
          >
            {isFullScreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Exit Full</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Full Screen</span>
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
};

interface FloatingSqueezePaletteProps {
  open: boolean;
  x: number;
  y: number;
  tool: DrawingTool;
  color: string;
  canUndo: boolean;
  canRedo: boolean;
  onSelectTool: (tool: DrawingTool) => void;
  onSelectColor: (color: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClose: () => void;
}

/**
 * Contextual palette summoned by Apple Pencil Pro squeeze (or configured double-tap).
 */
export const FloatingSqueezePalette: React.FC<FloatingSqueezePaletteProps> = ({
  open,
  x,
  y,
  tool,
  color,
  canUndo,
  canRedo,
  onSelectTool,
  onSelectColor,
  onUndo,
  onRedo,
  onClose,
}) => {
  if (!open) return null;

  const clampedLeft =
    typeof window !== "undefined" ? Math.max(16, Math.min(window.innerWidth - 290, x - 135)) : 80;
  const clampedTop =
    typeof window !== "undefined" ? Math.max(64, Math.min(window.innerHeight - 150, y - 96)) : 120;

  return (
    <>
      <div className="fixed inset-0 z-40" onPointerDown={onClose} />
      <div
        style={{ left: clampedLeft, top: clampedTop }}
        className="fixed z-50 w-[272px] rounded-2xl bg-white/95 dark:bg-[#171C26]/95 backdrop-blur-xl border border-slate-200/90 dark:border-slate-700/80 shadow-2xl p-2.5 space-y-2 animate-in fade-in zoom-in-95 duration-100"
      >
        <div className="flex items-center justify-between px-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Apple Pencil Palette
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-1">
          {TOOLS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  onSelectTool(t.id);
                  onClose();
                }}
                className={`flex-1 min-h-[40px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors ${
                  tool === t.id
                    ? t.activeClass
                    : "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center justify-between pt-1 border-t border-slate-200/70 dark:border-slate-800">
          <div className="flex items-center gap-1.5">
            {INK_COLORS.slice(0, 6).map((c) => (
              <button
                key={c.value}
                type="button"
                onClick={() => {
                  onSelectColor(c.value);
                  if (tool === "eraser" || tool === "lasso") onSelectTool("pen");
                  onClose();
                }}
                className={`w-5 h-5 rounded-full border ${
                  color === c.value ? "ring-2 ring-[#254EDB] scale-110" : "border-slate-300"
                }`}
                style={{ backgroundColor: c.value }}
              />
            ))}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!canUndo}
              onClick={onUndo}
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!canRedo}
              onClick={onRedo}
              className="p-1.5 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-30"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </>
  );
};
