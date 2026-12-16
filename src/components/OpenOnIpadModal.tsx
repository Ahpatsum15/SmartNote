import React, { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Capacitor } from "@capacitor/core";
import {
  Check,
  Cloud,
  Copy,
  Download,
  Globe,
  Loader2,
  Share,
  ShieldCheck,
  Tablet,
  X,
} from "lucide-react";
import { usePWAInstall } from "../hooks/usePWAInstall";

interface OpenOnIpadModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface NetworkInfoResponse {
  port: number;
  lanUrls: string[];
  tunnelUrl: string | null;
  tunnelStarting: boolean;
  tunnelError: string | null;
}

export const OpenOnIpadModal: React.FC<OpenOnIpadModalProps> = ({
  isOpen,
  onClose,
}) => {
  const { isInstallable, isInstalled, isIPadOrIOS, install } = usePWAInstall();
  const [tab, setTab] = useState<"tunnel" | "cloud-ipa">("tunnel");
  const [netInfo, setNetInfo] = useState<NetworkInfoResponse | null>(null);
  const [selectedUrl, setSelectedUrl] = useState<string>("");
  const [isStartingTunnel, setIsStartingTunnel] = useState(false);
  const [tunnelErr, setTunnelErr] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [copied, setCopied] = useState(false);

  // Fetch real LAN IPs & active Cloudflare HTTPS tunnel from server
  useEffect(() => {
    if (!isOpen) return;
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const isLocalhost = /\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(origin);

    fetch("/api/network-info")
      .then((r) => (r.ok ? r.json() : null))
      .then((info: NetworkInfoResponse | null) => {
        if (!info) {
          setSelectedUrl(origin);
          return;
        }
        setNetInfo(info);
        if (info.tunnelUrl) {
          setSelectedUrl(info.tunnelUrl);
        } else if (isLocalhost && info.lanUrls.length > 0) {
          // Never encode "localhost" in an iPad QR code — pick real Wi-Fi LAN IP!
          setSelectedUrl(info.lanUrls[0]);
        } else {
          setSelectedUrl(origin);
        }
      })
      .catch(() => {
        setSelectedUrl(origin);
      });
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !selectedUrl || selectedUrl.startsWith("capacitor://")) return;
    QRCode.toDataURL(selectedUrl, {
      width: 220,
      margin: 2,
      color: {
        dark: "#111827",
        light: "#FFFFFF",
      },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(""));
  }, [isOpen, selectedUrl]);

  if (!isOpen) return null;

  const handleStartHttpsTunnel = async () => {
    setIsStartingTunnel(true);
    setTunnelErr(null);
    try {
      const resp = await fetch("/api/tunnel/start", { method: "POST" });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || "Could not start HTTPS tunnel.");
      }
      if (data.tunnelUrl) {
        setSelectedUrl(data.tunnelUrl);
        setNetInfo((prev) =>
          prev ? { ...prev, tunnelUrl: data.tunnelUrl } : null
        );
      }
    } catch (err) {
      setTunnelErr(err instanceof Error ? err.message : "Tunnel failed to start.");
    } finally {
      setIsStartingTunnel(false);
    }
  };

  const handleCopy = async () => {
    if (!selectedUrl) return;
    await navigator.clipboard.writeText(selectedUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const isHttps = selectedUrl.startsWith("https://");
  const isStillLocalhost = /\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(selectedUrl);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white dark:bg-[#11161F] border border-[#E2E6EC] dark:border-[#242B38] rounded-2xl shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E2E6EC] dark:border-[#242B38]">
          <div className="flex items-center gap-2.5">
            <img
              src={`${import.meta.env.BASE_URL}logo-mark.png`}
              alt="SmartNote"
              className="w-7 h-7 rounded-lg object-cover border border-slate-200 dark:border-slate-700"
            />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Install SmartNote on iPad (No Mac Needed)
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
              onClick={() => setTab("tunnel")}
              className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                tab === "tunnel"
                  ? "bg-white dark:bg-[#242D3D] text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Instant HTTPS Install</span>
            </button>
            <button
              type="button"
              onClick={() => setTab("cloud-ipa")}
              className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                tab === "cloud-ipa"
                  ? "bg-white dark:bg-[#242D3D] text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-500 dark:text-slate-400"
              }`}
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>Cloud Native .ipa (No Mac)</span>
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4">
          {tab === "tunnel" ? (
            <div className="space-y-4">
              {!isIPadOrIOS && (
                <>
                  {/* 1-Click Cloudflare HTTPS Tunnel Generator */}
                  {!isHttps && netInfo !== null && (
                    <div className="p-3.5 rounded-xl bg-blue-50/80 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-800/60 space-y-2">
                      <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                        <strong>Why Wi-Fi LAN links often fail on Linux/Windows:</strong> local
                        firewalls (<code className="font-mono">ufw</code>/<code className="font-mono">firewalld</code>),
                        router isolation, or non-HTTPS blocking iPad offline caching. Click below
                        to open an instant <strong>HTTPS tunnel</strong> that works everywhere:
                      </p>
                      <button
                        type="button"
                        disabled={isStartingTunnel}
                        onClick={handleStartHttpsTunnel}
                        className="w-full min-h-[40px] px-4 rounded-xl bg-[#254EDB] text-white text-xs font-semibold hover:bg-[#1E40AF] disabled:opacity-55 flex items-center justify-center gap-2"
                      >
                        {isStartingTunnel ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Opening Free HTTPS iPad Tunnel…</span>
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="w-4 h-4" />
                            <span>Generate Instant HTTPS iPad Link</span>
                          </>
                        )}
                      </button>
                      {tunnelErr && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{tunnelErr}</p>
                      )}
                    </div>
                  )}

                  {isHttps && (
                    <div className="px-3 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 flex items-center gap-2 text-xs text-emerald-800 dark:text-emerald-300 font-medium">
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      <span>
                        HTTPS Active — Bypasses firewall &amp; caches 100% offline onto your iPad!
                      </span>
                    </div>
                  )}

                  {isStillLocalhost && (
                    <div className="px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-800 dark:text-amber-300">
                      Note: <code className="font-mono">localhost</code> only works on this PC.
                      Click <strong>Generate Instant HTTPS iPad Link</strong> above (or run{" "}
                      <code className="font-mono">npm run ipad</code>) for a scannable iPad link.
                    </div>
                  )}

                  {qrDataUrl && (
                    <div className="flex flex-col items-center text-center space-y-2.5">
                      <div className="p-2.5 bg-white rounded-xl border border-slate-200 shadow-xs">
                        <img
                          src={qrDataUrl}
                          alt="QR code to open SmartNote on iPad"
                          className="w-40 h-40 block"
                        />
                      </div>

                      {/* Switch between Tunnel URL and detected LAN IPs if desired */}
                      {netInfo && (netInfo.tunnelUrl || netInfo.lanUrls.length > 1) && (
                        <select
                          value={selectedUrl}
                          onChange={(e) => setSelectedUrl(e.target.value)}
                          className="h-8 px-2 rounded-lg text-xs font-mono bg-slate-100 dark:bg-[#161B24] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
                        >
                          {netInfo.tunnelUrl && (
                            <option value={netInfo.tunnelUrl}>
                              HTTPS Tunnel: {netInfo.tunnelUrl}
                            </option>
                          )}
                          {netInfo.lanUrls.map((u) => (
                            <option key={u} value={u}>
                              Wi-Fi LAN: {u}
                            </option>
                          ))}
                        </select>
                      )}

                      <div className="w-full flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={selectedUrl}
                          className="flex-1 h-9 px-3 rounded-lg text-xs font-mono bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 outline-none"
                        />
                        <button
                          type="button"
                          onClick={handleCopy}
                          className="min-h-[36px] px-3 rounded-lg bg-[#254EDB] text-white text-xs font-medium hover:bg-[#1E40AF] flex items-center gap-1.5"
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
                </>
              )}

              <div className="p-3.5 rounded-xl bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-800 space-y-2">
                <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5 pl-4 list-decimal leading-relaxed">
                  <li>
                    Run <code className="font-mono font-semibold">npm run ipad</code> in your Linux
                    terminal (or click <strong>Generate Instant HTTPS iPad Link</strong> above).
                  </li>
                  <li>
                    Scan the QR code with your <strong>iPad Camera</strong> to open in{" "}
                    <strong>Safari</strong>.
                  </li>
                  <li>
                    Tap{" "}
                    <span className="inline-flex items-center gap-1 font-medium text-slate-900 dark:text-slate-100">
                      <Share className="w-3 h-3" /> Share
                    </span>{" "}
                    → <strong>Add to Home Screen</strong>. Because the link is HTTPS, your iPad
                    caches the entire app offline—it keeps working even when your Linux PC is off!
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
          ) : (
            <div className="space-y-3.5">
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Don&apos;t have a Mac? We included two <strong>GitHub Actions</strong> cloud
                workflows in <code className="font-mono">.github/workflows/</code> that compile and
                host SmartNote for you in the cloud for free:
              </p>

              <div className="p-3.5 rounded-xl bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  A. Native <code className="font-mono">SmartNote-iPad.ipa</code> via GitHub macOS
                  Cloud + Linux Sideload
                </div>
                <ol className="text-xs text-slate-600 dark:text-slate-300 space-y-1.5 pl-4 list-decimal leading-relaxed">
                  <li>
                    Push this repo to GitHub. GitHub&apos;s free <strong>macOS + Xcode</strong>{" "}
                    runner automatically runs{" "}
                    <code className="font-mono">build-ipad-ipa.yml</code> and builds{" "}
                    <strong>SmartNote-iPad.ipa</strong> (including the native Swift Apple Pencil
                    Double-Tap &amp; Squeeze plugin).
                  </li>
                  <li>
                    Download <code className="font-mono">SmartNote-iPad.ipa</code> from the{" "}
                    <strong>Actions → Artifacts</strong> tab.
                  </li>
                  <li>
                    Install it onto your iPad over USB from Linux using{" "}
                    <strong>Impactor (claration/impactor)</strong> (modern Rust DERv7 signer — avoid
                    2022 AltServer-Linux whose legacy <code className="font-mono">ldid</code>{" "}
                    signature is blocked at launch on modern iPadOS).
                  </li>
                </ol>
              </div>

              <div className="p-3.5 rounded-xl bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  B. Permanent Free HTTPS Hosting via GitHub Pages
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  In your GitHub repo settings, set <strong>Pages → Source: GitHub Actions</strong>.{" "}
                  <code className="font-mono">deploy-pages.yml</code> publishes SmartNote to{" "}
                  <code className="font-mono">https://&lt;you&gt;.github.io/&lt;repo&gt;/</code> so
                  you can install and update it on your iPad anytime without turning on your PC.
                </p>
              </div>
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
      <span>Install on iPad (No Mac)</span>
    </button>
  );
};
