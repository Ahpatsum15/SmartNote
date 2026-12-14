import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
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
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [copied, setCopied] = useState(false);

  const currentUrl =
    typeof window !== "undefined" ? window.location.origin : "";

  useEffect(() => {
    if (!isOpen || !currentUrl) return;
    QRCode.toDataURL(currentUrl, {
      width: 240,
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
      <div className="w-full max-w-md bg-white dark:bg-[#11161F] border border-[#E2E6EC] dark:border-[#242B38] rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E2E6EC] dark:border-[#242B38]">
          <div className="flex items-center gap-2.5">
            <Tablet className="w-4 h-4 text-[#254EDB]" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Use SmartNote on iPad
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

        <div className="p-5 space-y-5">
          {!isIPadOrIOS && (
            <div className="flex flex-col items-center text-center space-y-3">
              {qrDataUrl ? (
                <div className="p-3 bg-white rounded-xl border border-slate-200 shadow-xs">
                  <img
                    src={qrDataUrl}
                    alt="QR code to open SmartNote on iPad"
                    className="w-44 h-44 block"
                  />
                </div>
              ) : null}

              <div className="space-y-1">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  1. Scan with your iPad Camera
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xs">
                  Point your iPad Camera at this QR code or copy the URL below to open SmartNote in iPad Safari.
                </p>
              </div>

              <div className="w-full flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={currentUrl}
                  className="flex-1 h-10 px-3 rounded-lg text-xs font-mono bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 outline-none"
                />
                <button
                  type="button"
                  onClick={handleCopy}
                  className="min-h-[40px] px-3.5 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {copied ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copied ? "Copied" : "Copy"}</span>
                </button>
              </div>
            </div>
          )}

          {/* iPadOS Add to Home Screen Guide */}
          <div className="p-3.5 rounded-xl bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-800 space-y-2">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Smartphone className="w-3.5 h-3.5 text-[#254EDB]" />
              <span>
                {isIPadOrIOS
                  ? "Install SmartNote as a Full-Screen iPad App"
                  : "2. Install on iPad Home Screen (Full-Screen + Offline)"}
              </span>
            </div>
            <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5 pl-4 list-decimal leading-relaxed">
              <li>
                Open this link in <strong>Safari</strong> on your iPad.
              </li>
              <li>
                Tap the{" "}
                <span className="inline-flex items-center gap-1 font-medium text-slate-900 dark:text-slate-100">
                  <Share className="w-3 h-3" /> Share
                </span>{" "}
                button in the top Safari bar.
              </li>
              <li>
                Tap <strong>Add to Home Screen</strong> so SmartNote launches full-screen without browser bars and works offline.
              </li>
              <li>
                Enable <strong>Pencil Only</strong> in the paper canvas toolbar for Apple Pencil palm rejection.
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
              className="w-full min-h-[44px] rounded-xl bg-[#254EDB] text-white text-xs font-semibold hover:bg-[#1E40AF] flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              <span>Install App Now</span>
            </button>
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
  const { isInstallable, isInstalled, install } = usePWAInstall();

  if (isInstalled) return null;

  return (
    <button
      type="button"
      onClick={() => {
        if (isInstallable) {
          void install();
        } else {
          onOpenGuide();
        }
      }}
      className="w-full min-h-[40px] px-3 rounded-lg border border-[#E2E6EC] dark:border-[#2C3444] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#161B24] flex items-center justify-center gap-2 transition-colors"
    >
      <Tablet className="w-3.5 h-3.5 text-[#254EDB] dark:text-[#60A5FA]" />
      <span>{isInstallable ? "Install iPad / Desktop App" : "Open on iPad / Install"}</span>
    </button>
  );
};
