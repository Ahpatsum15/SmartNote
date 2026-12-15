import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import type { DrawingTool } from "../types/vault";

export type PencilPreferredAction =
  | "ignore"
  | "switchEraser"
  | "switchPrevious"
  | "showColorPalette"
  | "showInkAttributes"
  | "showContextualPalette"
  | "runSystemShortcut";

export type CustomPencilGestureAction =
  | "system"
  | "switchEraser"
  | "switchPrevious"
  | "showPalette"
  | "toggleLasso"
  | "undo"
  | "ignore";

export interface NativePencilInfo {
  available: boolean;
  preferredTapAction: PencilPreferredAction;
  preferredSqueezeAction: PencilPreferredAction;
  prefersPencilOnlyDrawing: boolean;
  prefersHoverToolPreview: boolean;
}

export interface PencilTapPayload {
  preferredAction: PencilPreferredAction;
  x?: number;
  y?: number;
}

export interface PencilSqueezePayload {
  preferredAction: PencilPreferredAction;
  x?: number;
  y?: number;
  zOffset?: number;
}

interface SmartNotePencilPluginInterface {
  getInfo(): Promise<NativePencilInfo>;
  setEnabled(options: { enabled: boolean }): Promise<void>;
  addListener(
    eventName: "pencilTap",
    listenerFunc: (payload: PencilTapPayload) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: "pencilSqueeze",
    listenerFunc: (payload: PencilSqueezePayload) => void
  ): Promise<PluginListenerHandle>;
}

const SmartNotePencil = registerPlugin<SmartNotePencilPluginInterface>("SmartNotePencil");

export interface PencilSettings {
  doubleTapAction: CustomPencilGestureAction;
  squeezeAction: CustomPencilGestureAction;
  palmRejection: boolean;
  autoPalmRejectionOnPen: boolean;
  holdToSnapShapes: boolean;
  scratchToErase: boolean;
  twoFingerUndo: boolean;
  hoverPreview: boolean;
  tapBelowToSketch: boolean;
}

const SETTINGS_STORAGE_KEY = "smartnote_pencil_settings_v1";

export const DEFAULT_PENCIL_SETTINGS: PencilSettings = {
  doubleTapAction: "system",
  squeezeAction: "showPalette",
  palmRejection: false,
  autoPalmRejectionOnPen: true,
  holdToSnapShapes: true,
  scratchToErase: true,
  twoFingerUndo: true,
  hoverPreview: true,
  tapBelowToSketch: true,
};

export function loadPencilSettings(): PencilSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_PENCIL_SETTINGS;
    return { ...DEFAULT_PENCIL_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_PENCIL_SETTINGS;
  }
}

export function savePencilSettings(next: PencilSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function isNativeIOS(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "ios";
}

export async function getNativePencilInfo(): Promise<NativePencilInfo | null> {
  if (!isNativeIOS()) return null;
  try {
    return await SmartNotePencil.getInfo();
  } catch {
    return null;
  }
}

export function resolveGestureAction(
  configured: CustomPencilGestureAction,
  systemAction: PencilPreferredAction,
  fallback: Exclude<CustomPencilGestureAction, "system">
): Exclude<CustomPencilGestureAction, "system"> {
  if (configured !== "system") return configured;
  switch (systemAction) {
    case "switchEraser":
      return "switchEraser";
    case "switchPrevious":
      return "switchPrevious";
    case "showColorPalette":
    case "showInkAttributes":
    case "showContextualPalette":
      return "showPalette";
    case "ignore":
      return "ignore";
    default:
      return fallback;
  }
}

export async function subscribeNativePencilGestures(handlers: {
  onTap: (payload: PencilTapPayload) => void;
  onSqueeze: (payload: PencilSqueezePayload) => void;
}): Promise<() => void> {
  if (!isNativeIOS()) {
    // Support synthetic custom events in browser / devtools for testing Apple Pencil gestures
    const tapHandler = (e: Event) => {
      const detail = (e as CustomEvent<PencilTapPayload>).detail ?? {
        preferredAction: "switchEraser",
      };
      handlers.onTap(detail);
    };
    const squeezeHandler = (e: Event) => {
      const detail = (e as CustomEvent<PencilSqueezePayload>).detail ?? {
        preferredAction: "showContextualPalette",
      };
      handlers.onSqueeze(detail);
    };
    window.addEventListener("smartnote:pencilTap", tapHandler);
    window.addEventListener("smartnote:pencilSqueeze", squeezeHandler);
    return () => {
      window.removeEventListener("smartnote:pencilTap", tapHandler);
      window.removeEventListener("smartnote:pencilSqueeze", squeezeHandler);
    };
  }

  const handles: PluginListenerHandle[] = [];
  try {
    handles.push(await SmartNotePencil.addListener("pencilTap", handlers.onTap));
    handles.push(await SmartNotePencil.addListener("pencilSqueeze", handlers.onSqueeze));
  } catch (err) {
    console.warn("SmartNotePencil listener registration failed:", err);
  }
  return () => {
    for (const h of handles) {
      void h.remove();
    }
  };
}

export const TOOL_LABELS: Record<DrawingTool, string> = {
  pen: "Fountain Pen",
  fineliner: "Fineliner",
  highlighter: "Highlighter",
  eraser: "Stroke Eraser",
  lasso: "Lasso Select",
};
