import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Capacitor } from "@capacitor/core";
import {
  Apple,
  Check,
  Copy,
  Download,
  Share,
  Smartphone,
  Tablet,
  X,
} from "lucide-react";
import { usePWAInstall } from "../hooks/usePWAInstall";

interface OpenOnIpadModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const OpenOnIpadModal: React.FC<OpenOnIpadModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { isInstallable, isInstalled, isIPadOrIOS, install } = usePWAInstall();
  const [tab, setTab] = useState<"native" | "pwa">("native");
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [copied, setCopied] = useState(false);

  const currentUrl =
    typeof window !== "undefined" ? window.location.origin : "";

  useEffect(() => {
    if (!isOpen || !currentUrl || currentUrl.startsWith("capacitor://")) return;
    QRCode.toDataURL(currentUrl, {
      width: 220,
      margin: 2,
      color: {
        dark: "#111827",
        light: "#FFFFFF",
      },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(""));
  }, [isOpen, currentUrl]);

  if (!isOpen) return null;

  const handleCopy = async () => {
    if (!currentUrl) return;
    await navigator.clipboard.writeText(currentUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white dark:bg-[#11161F] border border-[#E2E6EC] dark:border-[#242B38] rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E2E6EC] dark:border-[#242B38]">
          <div className="flex items-center gap-2.5">
            <Tablet className="w-4 h-4 text-[#254EDB]" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Install SmartNote on Your iPad
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="px-5 pt-4">
          <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 dark:bg-[#161B24]">
            <button
              type="button"
              onClick={() => setTab("native")}
              className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                tab === "native"
                  ? "bg-white dark:bg-[#242D3D] text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              <Apple className="w-3.5 h-3.5" />
              <span>Native iPadOS App (Xcode)</span>
            </button>
            <button
              type="button"
              onClick={() => setTab("pwa")}
              className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                tab === "pwa"
                  ? "bg-white dark:bg-[#242D3D] text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Safari Home Screen App</span>
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {tab === "native" ? (
            <div className="space-y-3.5">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                SmartNote includes a native iPadOS Xcode project (<code className="font-mono">ios/</code>)
                with <code className="font-mono">UIPencilInteraction</code> support for{" "}
                <strong>Apple Pencil Double-Tap</strong>, <strong>Apple Pencil Pro Squeeze</strong>,
                low-latency WKWebView stylus delivery, iPad Split View, and native Share Sheet.
              </p>

              <ol className="text-xs text-slate-700 dark:text-slate-200 space-y-2 pl-4 list-decimal leading-relaxed">
                <li>
                  On a Mac with Xcode installed, build &amp; open the iPad project:
                  <pre className="mt-1 p-2.5 rounded-lg bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-800 font-mono text-[11.5px] text-slate-800 dark:text-slate-100 overflow-x-auto">
                    npm run ios
                  </pre>
                </li>
                <li>
                  Connect your iPad via USB-C (or Wi-Fi debugging), select{" "}
                  <strong>App → Signing &amp; Capabilities</strong>, and pick your Apple ID Team
                  (free personal Apple ID works).
                </li>
                <li>
                  Select your iPad in the Xcode toolbar and press <strong>Run (⌘R)</strong> to
                  install <strong>SmartNote</strong> natively onto your iPad.
                </li>
                <li>
                  Open <strong>Pencil Settings (⚙)</strong> inside SmartNote on your iPad to add
                  your Gemini API key for offline Handwriting → LaTeX OCR.
                </li>
              </ol>
            </div>
          ) : (
            <div className="space-y-4">
              {!isIPadOrIOS && qrDataUrl && (
                <div className="flex flex-col items-center text-center space-y-2.5">
                  <div className="p-2.5 bg-white rounded-xl border border-slate-200 shadow-xs">
                    <img
                      src={qrDataUrl}
                      alt="QR code to open SmartNote on iPad"
                      className="w-38 h-38 block"
                    />
                  </div>
                  <div className="w-full flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={currentUrl}
                      className="flex-1 h-9 px-3 rounded-lg text-xs font-mono bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="min-h-[36px] px-3 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] flex items-center gap-1.5"
                    >
                      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copied ? "Copied" : "Copy"}</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="p-3.5 rounded-xl bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-800 space-y-2">
                <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5 pl-4 list-decimal leading-relaxed">
                  <li>
                    Open SmartNote in <strong>Safari</strong> on your iPad.
                  </li>
                  <li>
                    Tap{" "}
                    <span className="inline-flex items-center gap-1 font-medium text-slate-900 dark:text-slate-100">
                      <Share className="w-3 h-3" /> Share
                    </span>{" "}
                    → <strong>Add to Home Screen</strong> for full-screen standalone mode with
                    offline local vault storage.
                  </li>
                  <li>
                    240Hz coalesced ink, Draw-and-Hold shapes, Scratch-to-Erase, and 2-Finger Undo
                    work immediately in the Home Screen app!
                  </li>
                </ol>
              </div>

              {isInstallable && !isInstalled && (
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await install();
                    if (ok) onClose();
                  }}
                  className="w-full min-h-[42px] rounded-xl bg-[#254EDB] text-white text-xs font-semibold hover:bg-[#1E40AF] flex items-center justify-center gap-2"
                >
                  <Download className="w-4 h-4" />
                  <span>Install App Now</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

interface PWAInstallTriggerProps {
  onOpenGuide: () => void;
}

export const PWAInstallTrigger: React.FC<PWAInstallTriggerProps> = ({
  onOpenGuide,
}) => {
  const { isInstalled } = usePWAInstall();

  if (isInstalled || Capacitor.isNativePlatform()) return null;

  return (
    <button
      type="button"
      onClick={onOpenGuide}
      className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC] dark:border-[#2C3444] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#161B24] flex items-center justify-center gap-2 transition-colors"
    >
      <Tablet className="w-3.5 h-3.5 text-[#254EDB] dark:text-[#60A5FA]" />
      <span>Install on iPad (App / PWA)</span>
    </button>
  );
};
