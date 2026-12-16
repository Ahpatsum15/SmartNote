import React, { useEffect, useMemo, useState } from "react";
import { Check, KeyRound, Loader2, Plus, RefreshCw, Sparkles, X } from "lucide-react";
import {
  AI_PROVIDER_META,
  fetchLiveProviderModels,
  loadAiConfig,
  saveAiConfig,
  type AiProvider,
  type RuntimeAiConfig,
} from "../lib/aiClient";

interface AiProviderConfigFormProps {
  onSaved?: (cfg: RuntimeAiConfig) => void;
}

const CUSTOM_SENTINEL = "__custom_model_input__";

export const AiProviderConfigForm: React.FC<AiProviderConfigFormProps> = ({
  onSaved,
}) => {
  const [cfg, setCfg] = useState<RuntimeAiConfig>(() => loadAiConfig());
  const [saved, setSaved] = useState(false);
  const [customDraft, setCustomDraft] = useState("");
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [liveModels, setLiveModels] = useState<Partial<Record<AiProvider, string[]>>>({});
  const [isSyncingModels, setIsSyncingModels] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  useEffect(() => {
    setCfg(loadAiConfig());
  }, []);

  const meta = AI_PROVIDER_META[cfg.provider];
  const savedCustomModels = cfg.customModelsByProvider?.[cfg.provider] ?? [];
  const fetchedModels = liveModels[cfg.provider] ?? [];

  const knownModelIds = useMemo(() => {
    const ids = new Set<string>();
    for (const m of savedCustomModels) ids.add(m);
    for (const m of meta.models) ids.add(m.id);
    for (const m of fetchedModels) ids.add(m);
    return ids;
  }, [fetchedModels, meta.models, savedCustomModels]);

  // Automatically reveal custom text field if current model isn't in presets
  const isUnlistedActiveModel = Boolean(cfg.model.trim()) && !knownModelIds.has(cfg.model.trim());

  const handleProviderChange = (nextProvider: AiProvider) => {
    setSyncNotice(null);
    setShowCustomInput(false);
    setCustomDraft("");
    setCfg((prev) => {
      const updatedKeys: Partial<Record<AiProvider, string>> = {
        ...prev.keysByProvider,
        [prev.provider]: prev.apiKey.trim(),
      };
      const updatedModels: Partial<Record<AiProvider, string>> = {
        ...prev.modelsByProvider,
        [prev.provider]: prev.model.trim() || AI_PROVIDER_META[prev.provider].defaultModel,
      };
      const restoredKey = updatedKeys[nextProvider] ?? "";
      const restoredModel =
        updatedModels[nextProvider] || AI_PROVIDER_META[nextProvider].defaultModel;
      return {
        ...prev,
        provider: nextProvider,
        apiKey: restoredKey,
        model: restoredModel,
        keysByProvider: updatedKeys,
        modelsByProvider: updatedModels,
      };
    });
  };

  const handleAddCustomModel = (modelToSave?: string) => {
    const candidate = (modelToSave ?? customDraft).trim();
    if (!candidate) return;
    setCfg((prev) => {
      const existing = prev.customModelsByProvider?.[prev.provider] ?? [];
      const nextList = Array.from(new Set([candidate, ...existing]));
      const nextCfg: RuntimeAiConfig = {
        ...prev,
        model: candidate,
        modelsByProvider: {
          ...prev.modelsByProvider,
          [prev.provider]: candidate,
        },
        customModelsByProvider: {
          ...prev.customModelsByProvider,
          [prev.provider]: nextList,
        },
      };
      saveAiConfig(nextCfg);
      return nextCfg;
    });
    setCustomDraft("");
    setShowCustomInput(false);
    setSyncNotice(`Added custom model "${candidate}" for future use.`);
  };

  const handleRemoveCustomModel = (targetId: string) => {
    setCfg((prev) => {
      const existing = prev.customModelsByProvider?.[prev.provider] ?? [];
      const nextList = existing.filter((id) => id !== targetId);
      const nextModel =
        prev.model === targetId
          ? nextList[0] || AI_PROVIDER_META[prev.provider].defaultModel
          : prev.model;
      const nextCfg: RuntimeAiConfig = {
        ...prev,
        model: nextModel,
        modelsByProvider: {
          ...prev.modelsByProvider,
          [prev.provider]: nextModel,
        },
        customModelsByProvider: {
          ...prev.customModelsByProvider,
          [prev.provider]: nextList,
        },
      };
      saveAiConfig(nextCfg);
      return nextCfg;
    });
  };

  const handleSyncLiveModels = async () => {
    setIsSyncingModels(true);
    setSyncNotice(null);
    try {
      const ids = await fetchLiveProviderModels({
        provider: cfg.provider,
        apiKey: cfg.apiKey,
        customBaseUrl: cfg.customBaseUrl,
      });
      setLiveModels((prev) => ({ ...prev, [cfg.provider]: ids }));
      if (ids.length > 0) {
        setSyncNotice(`Loaded ${ids.length} live models from ${meta.label}.`);
      } else {
        setSyncNotice("Connected, no additional chat models returned.");
      }
    } catch (err: unknown) {
      setSyncNotice(
        err instanceof Error ? err.message : "Could not fetch live models."
      );
    } finally {
      setIsSyncingModels(false);
    }
  };

  const handleSave = () => {
    // If user typed a custom model in customDraft and clicked Save directly, commit it too!
    const pendingCustom = customDraft.trim();
    const finalModel =
      (showCustomInput && pendingCustom ? pendingCustom : cfg.model.trim()) ||
      meta.defaultModel;

    const existingCustom = cfg.customModelsByProvider?.[cfg.provider] ?? [];
    const presetIds = new Set(meta.models.map((m) => m.id));
    const shouldPersistAsCustom =
      Boolean(finalModel) &&
      !presetIds.has(finalModel) &&
      !existingCustom.includes(finalModel);

    const nextCfg: RuntimeAiConfig = {
      ...cfg,
      model: finalModel,
      modelsByProvider: {
        ...cfg.modelsByProvider,
        [cfg.provider]: finalModel,
      },
      customModelsByProvider: shouldPersistAsCustom
        ? {
            ...cfg.customModelsByProvider,
            [cfg.provider]: [finalModel, ...existingCustom],
          }
        : cfg.customModelsByProvider,
    };

    setCfg(nextCfg);
    saveAiConfig(nextCfg);
    setCustomDraft("");
    setShowCustomInput(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 1800);
    onSaved?.(loadAiConfig());
  };

  const builtinIds = new Set(meta.models.map((m) => m.id));
  const customSet = new Set(savedCustomModels);
  const extraLiveModels = fetchedModels.filter(
    (id) => !builtinIds.has(id) && !customSet.has(id)
  );

  return (
    <div className="space-y-3">
      {/* Provider Tabs */}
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

      <div className="space-y-2.5">
        {/* API Key Input */}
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

        {/* Model Selector + Live Fetch + Custom Future Model Saver */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Model (Recent Flagships + Custom Future Models)
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setShowCustomInput((v) => !v);
                  if (!showCustomInput) setCustomDraft(cfg.model);
                }}
                className="text-[11px] font-medium text-[#254EDB] dark:text-[#60A5FA] hover:underline flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" />
                <span>Custom ID</span>
              </button>
              <span className="text-slate-300 dark:text-slate-700">·</span>
              <button
                type="button"
                disabled={isSyncingModels}
                onClick={() => void handleSyncLiveModels()}
                title="Fetch all currently available model IDs live from your provider API"
                className="text-[11px] font-medium text-violet-600 dark:text-violet-400 hover:underline flex items-center gap-1 disabled:opacity-50"
              >
                {isSyncingModels ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <RefreshCw className="w-3 h-3" />
                )}
                <span>Sync Live</span>
              </button>
            </div>
          </div>

          <select
            value={
              showCustomInput
                ? CUSTOM_SENTINEL
                : isUnlistedActiveModel
                ? cfg.model
                : cfg.model
            }
            onChange={(e) => {
              const val = e.target.value;
              if (val === CUSTOM_SENTINEL) {
                setShowCustomInput(true);
                setCustomDraft("");
                return;
              }
              setShowCustomInput(false);
              setCfg((c) => ({
                ...c,
                model: val,
                modelsByProvider: { ...c.modelsByProvider, [c.provider]: val },
              }));
            }}
            className="w-full h-9 px-2.5 rounded-lg text-xs font-mono bg-[#F6F7F9] dark:bg-[#161B24] border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 outline-none focus:border-[#254EDB]"
          >
            {isUnlistedActiveModel && (
              <option value={cfg.model}>{cfg.model} (Custom)</option>
            )}

            {savedCustomModels.length > 0 && (
              <optgroup label="Your Saved Custom Models">
                {savedCustomModels.map((id) => (
                  <option key={`cust-${id}`} value={id}>
                    ★ {id}
                  </option>
                ))}
              </optgroup>
            )}

            <optgroup label={`${meta.label} — Latest Models`}>
              {meta.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id} {m.badge ? `— ${m.badge}` : ""}
                </option>
              ))}
            </optgroup>

            {extraLiveModels.length > 0 && (
              <optgroup label={`Live API Models (${extraLiveModels.length})`}>
                {extraLiveModels.map((id) => (
                  <option key={`live-${id}`} value={id}>
                    {id}
                  </option>
                ))}
              </optgroup>
            )}

            <option value={CUSTOM_SENTINEL}>+ Type &amp; Save Custom Model ID…</option>
          </select>

          {/* Custom Model Input Box for Any Future Model Release */}
          {showCustomInput && (
            <div className="flex items-center gap-1.5 pt-1">
              <input
                type="text"
                autoFocus
                value={customDraft}
                onChange={(e) => setCustomDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddCustomModel();
                  }
                }}
                placeholder="Type any model ID (e.g. gemini-5-pro, gpt-7, claude-opus-6-0)…"
                className="flex-1 h-9 px-2.5 rounded-lg text-xs font-mono bg-white dark:bg-[#1A2130] border border-[#254EDB] text-slate-800 dark:text-slate-100 outline-none"
              />
              <button
                type="button"
                onClick={() => handleAddCustomModel()}
                disabled={!customDraft.trim()}
                className="h-9 px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
              >
                + Save Model
              </button>
            </div>
          )}

          {/* Saved Custom Model Chips (manageable for future uses) */}
          {savedCustomModels.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              {savedCustomModels.map((id) => {
                const active = cfg.model === id && !showCustomInput;
                return (
                  <span
                    key={id}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono border ${
                      active
                        ? "bg-blue-50 dark:bg-blue-950/50 border-[#254EDB] text-[#254EDB] dark:text-[#60A5FA]"
                        : "bg-slate-100 dark:bg-[#19202D] border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setShowCustomInput(false);
                        setCfg((c) => ({
                          ...c,
                          model: id,
                          modelsByProvider: { ...c.modelsByProvider, [c.provider]: id },
                        }));
                      }}
                      className="hover:underline"
                    >
                      {id}
                    </button>
                    <button
                      type="button"
                      title={`Remove saved model ${id}`}
                      onClick={() => handleRemoveCustomModel(id)}
                      className="text-slate-400 hover:text-rose-500"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}

          {syncNotice && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{syncNotice}</p>
          )}
        </div>

        {/* Endpoint URL Field */}
        {cfg.provider === "openrouter" ? (
          <div>
            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">
              OpenAI-Compatible Base URL (OpenRouter, Ollama, vLLM, DeepSeek…)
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
              Optional Lab Fallback Server URL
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

        <button
          type="button"
          onClick={handleSave}
          className="min-h-[36px] px-4 rounded-lg bg-[#254EDB] text-white text-xs font-semibold hover:bg-[#1E40AF] flex items-center gap-1.5"
        >
          {saved ? <Check className="w-3.5 h-3.5" /> : null}
          <span>{saved ? "Saved Locally on Device" : `Save ${meta.label} Settings`}</span>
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
                AI Research Provider &amp; Models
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

        <div className="p-5 space-y-3 max-h-[82vh] overflow-y-auto">
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Pick a flagship model, click <strong>Sync Live</strong> to fetch new releases from your
            provider, or save any custom model ID for future use.
          </p>
          <AiProviderConfigForm
            onSaved={(cfg) => {
              onSaved?.(cfg);
              setTimeout(onClose, 450);
            }}
          />
        </div>
      </div>
    </div>
  );
};
