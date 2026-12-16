import React, { useEffect, useState } from "react";
import { Check, KeyRound, Sparkles, X } from "lucide-react";
import {
  AI_PROVIDER_META,
  loadAiConfig,
  saveAiConfig,
  type AiProvider,
  type RuntimeAiConfig,
} from "../lib/aiClient";

interface AiProviderConfigFormProps {
  onSaved?: (cfg: RuntimeAiConfig) => void;
}

export const AiProviderConfigForm: React.FC<AiProviderConfigFormProps> = ({
  onSaved,
}) => {
  const [cfg, setCfg] = useState<RuntimeAiConfig>(() => loadAiConfig());
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setCfg(loadAiConfig());
  }, []);

  const handleProviderChange = (nextProvider: AiProvider) => {
    setCfg((prev) => {
      const updatedKeys = {
        ...prev.keysByProvider,
        [prev.provider]: prev.apiKey.trim(),
      };
      const restoredKey = updatedKeys[nextProvider] ?? "";
      return {
        ...prev,
        provider: nextProvider,
        apiKey: restoredKey,
        model: AI_PROVIDER_META[nextProvider].defaultModel,
        keysByProvider: updatedKeys,
      };
    });
  };

  const handleSave = () => {
    saveAiConfig(cfg);
    setSaved(true);
    setTimeout(() => setSaved(false), 1800);
    onSaved?.(loadAiConfig());
  };

  const meta = AI_PROVIDER_META[cfg.provider];

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
        {(Object.keys(AI_PROVIDER_META) as AiProvider[]).map((p) => {
          const active = cfg.provider === p;
          const shortLabel =
            p === "gemini"
              ? "Gemini"
              : p === "openai"
              ? "OpenAI"
              : p === "anthropic"
              ? "Claude"
              : "OpenRouter";
          return (
            <button
              key={p}
              type="button"
              onClick={() => handleProviderChange(p)}
              className={`min-h-[36px] px-2.5 rounded-lg text-xs font-semibold border transition-colors ${
                active
                  ? "bg-[#254EDB] text-white border-[#254EDB]"
                  : "bg-[#F6F7F9] dark:bg-[#161B24] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-[#254EDB]"
              }`}
            >
              {shortLabel}
            </button>
          );
        })}
      </div>

      <div className="space-y-2">
        <div className="relative">
          <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="password"
            value={cfg.apiKey}
            onChange={(e) => setCfg((c) => ({ ...c, apiKey: e.target.value }))}
            placeholder={`${meta.label} API Key (${meta.placeholderKey})`}
            className="w-full h-9 pl-8 pr-3 rounded-lg text-xs font-mono bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none focus:border-[#254EDB]"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">
              Model
            </label>
            <input
              type="text"
              list={`models-${cfg.provider}`}
              value={cfg.model}
              onChange={(e) => setCfg((c) => ({ ...c, model: e.target.value }))}
              placeholder={meta.defaultModel}
              className="w-full h-9 px-2.5 rounded-lg text-xs font-mono bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none focus:border-[#254EDB]"
            />
            <datalist id={`models-${cfg.provider}`}>
              {meta.models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </div>

          {cfg.provider === "openrouter" ? (
            <div>
              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">
                OpenAI-Compatible Base URL
              </label>
              <input
                type="url"
                value={cfg.customBaseUrl}
                onChange={(e) => setCfg((c) => ({ ...c, customBaseUrl: e.target.value }))}
                placeholder="https://openrouter.ai/api/v1"
                className="w-full h-9 px-2.5 rounded-lg text-xs font-mono bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none focus:border-[#254EDB]"
              />
            </div>
          ) : (
            <div>
              <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">
                Optional Lab Server URL
              </label>
              <input
                type="url"
                value={cfg.serverBaseUrl}
                onChange={(e) => setCfg((c) => ({ ...c, serverBaseUrl: e.target.value }))}
                placeholder="http://192.168.1.10:3000"
                className="w-full h-9 px-2.5 rounded-lg text-xs font-mono bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none focus:border-[#254EDB]"
              />
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={handleSave}
          className="min-h-[36px] px-4 rounded-lg bg-[#254EDB] text-white text-xs font-semibold hover:bg-[#1E40AF] flex items-center gap-1.5"
        >
          {saved ? <Check className="w-3.5 h-3.5" /> : null}
          <span>{saved ? "Saved Locally on Device" : `Save ${meta.label} Key`}</span>
        </button>
      </div>
    </div>
  );
};

interface AiProviderModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: (cfg: RuntimeAiConfig) => void;
}

export const AiProviderModal: React.FC<AiProviderModalProps> = ({
  isOpen,
  onClose,
  onSaved,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white dark:bg-[#11161F] border border-[#E2E6EC] dark:border-[#242B38] rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E2E6EC] dark:border-[#242B38]">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#254EDB]" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                AI Research Provider &amp; API Key
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Powers whole-PDF Area Q&amp;A, Ink → LaTeX OCR, and Synthesis
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Your API key is stored privately in local storage on this iPad/browser and sent
            directly to your selected AI provider.
          </p>
          <AiProviderConfigForm
            onSaved={(cfg) => {
              onSaved?.(cfg);
              setTimeout(onClose, 500);
            }}
          />
        </div>
      </div>
    </div>
  );
};
