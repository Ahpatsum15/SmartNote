import { Capacitor } from "@capacitor/core";
import type { CitationEntry } from "../types/vault";

export type AiProvider = "gemini" | "openai" | "anthropic" | "openrouter";

export interface RuntimeAiConfig {
  provider: AiProvider;
  apiKey: string;
  model: string;
  customBaseUrl: string; // used for OpenRouter or custom OpenAI-compatible endpoints
  keysByProvider: Partial<Record<AiProvider, string>>;
  modelsByProvider: Partial<Record<AiProvider, string>>;
  customModelsByProvider: Partial<Record<AiProvider, string[]>>;
  geminiApiKey: string; // kept in sync for backwards compatibility
  serverBaseUrl: string; // optional remote backend URL when running natively on iPad
}

export const AI_PROVIDER_META: Record<
  AiProvider,
  {
    label: string;
    defaultModel: string;
    placeholderKey: string;
    models: Array<{ id: string; badge?: string }>;
  }
> = {
  gemini: {
    label: "Google Gemini",
    defaultModel: "gemini-3.8-flash",
    placeholderKey: "AIzaSy...",
    models: [
      { id: "gemini-4-neon", badge: "Gemini 4 · Math, Coding & Deep Analysis" },
      { id: "gemini-4-carbon", badge: "Gemini 4 · Flagship Reasoning" },
      { id: "gemini-4-hydrogen", badge: "Gemini 4 · Fast Efficiency" },
      { id: "gemini-3.8-flash", badge: "Gemini 3.8 · Fast Multimodal Default" },
      { id: "gemini-3.5-flash", badge: "Gemini 3.5 · Balanced" },
      { id: "gemini-3.1-pro-preview", badge: "Gemini 3.1 Pro · Long Context" },
      { id: "gemini-2.5-pro", badge: "Gemini 2.5 Pro" },
      { id: "gemini-2.5-flash", badge: "Gemini 2.5 Flash" },
    ],
  },
  openai: {
    label: "OpenAI",
    defaultModel: "gpt-6.2-sol",
    placeholderKey: "sk-proj-...",
    models: [
      { id: "gpt-6.3-astra", badge: "GPT-6.3 Astra · Top Flagship Reasoning" },
      { id: "gpt-6.2-sol", badge: "GPT-6.2 Sol · Balanced Flagship Default" },
      { id: "gpt-6-luna", badge: "GPT-6 Luna · High-Speed Efficiency" },
      { id: "gpt-5.4", badge: "GPT-5.4 · Frontier Multimodal" },
      { id: "gpt-5.4-pro", badge: "GPT-5.4 Pro · Heavy Compute" },
      { id: "gpt-5.4-mini", badge: "GPT-5.4 Mini · Fast & Compact" },
      { id: "o3", badge: "o3 · Math & Scientific Reasoning" },
      { id: "o4-mini", badge: "o4-mini · Fast STEM Reasoning" },
    ],
  },
  anthropic: {
    label: "Anthropic Claude",
    defaultModel: "claude-sonnet-5-5",
    placeholderKey: "sk-ant-...",
    models: [
      { id: "claude-sonnet-5-5", badge: "Claude Sonnet 5.5 · Flagship Default" },
      { id: "claude-opus-5-5", badge: "Claude Opus 5.5 · Frontier Research" },
      { id: "claude-sonnet-4-6", badge: "Claude Sonnet 4.6" },
      { id: "claude-opus-4-8", badge: "Claude Opus 4.8" },
      { id: "claude-opus-4-7", badge: "Claude Opus 4.7" },
      { id: "claude-sonnet-4-5", badge: "Claude Sonnet 4.5" },
    ],
  },
  openrouter: {
    label: "OpenRouter / Custom OpenAI URL",
    defaultModel: "google/gemini-3.8-flash",
    placeholderKey: "sk-or-v1-...",
    models: [
      { id: "google/gemini-4-neon", badge: "Gemini 4 Neon" },
      { id: "google/gemini-3.8-flash", badge: "Gemini 3.8 Flash" },
      { id: "anthropic/claude-sonnet-5.5", badge: "Claude Sonnet 5.5" },
      { id: "anthropic/claude-opus-5.5", badge: "Claude Opus 5.5" },
      { id: "openai/gpt-6.3-astra", badge: "GPT-6.3 Astra" },
      { id: "openai/gpt-6.2-sol", badge: "GPT-6.2 Sol" },
      { id: "openai/gpt-5.4", badge: "GPT-5.4" },
      { id: "deepseek/deepseek-r1", badge: "DeepSeek R1 Reasoning" },
      { id: "deepseek/deepseek-chat", badge: "DeepSeek V3 Chat" },
    ],
  },
};

const AI_CONFIG_KEY = "smartnote_ai_config_v1";

export function loadAiConfig(): RuntimeAiConfig {
  const fallback: RuntimeAiConfig = {
    provider: "gemini",
    apiKey: "",
    model: AI_PROVIDER_META.gemini.defaultModel,
    customBaseUrl: "https://openrouter.ai/api/v1",
    keysByProvider: {},
    modelsByProvider: {},
    customModelsByProvider: {},
    geminiApiKey: "",
    serverBaseUrl: "",
  };

  try {
    const raw = localStorage.getItem(AI_CONFIG_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    const provider: AiProvider =
      parsed.provider === "openai" ||
      parsed.provider === "anthropic" ||
      parsed.provider === "openrouter"
        ? parsed.provider
        : "gemini";
    const legacyGemini =
      typeof parsed.geminiApiKey === "string" ? parsed.geminiApiKey.trim() : "";
    const keysByProvider: Partial<Record<AiProvider, string>> = {
      ...(typeof parsed.keysByProvider === "object" && parsed.keysByProvider
        ? parsed.keysByProvider
        : {}),
    };
    if (legacyGemini && !keysByProvider.gemini) {
      keysByProvider.gemini = legacyGemini;
    }

    const modelsByProvider: Partial<Record<AiProvider, string>> = {
      ...(typeof parsed.modelsByProvider === "object" && parsed.modelsByProvider
        ? parsed.modelsByProvider
        : {}),
    };

    const customModelsByProvider: Partial<Record<AiProvider, string[]>> = {};
    if (typeof parsed.customModelsByProvider === "object" && parsed.customModelsByProvider) {
      for (const k of ["gemini", "openai", "anthropic", "openrouter"] as AiProvider[]) {
        const arr = parsed.customModelsByProvider[k];
        if (Array.isArray(arr)) {
          customModelsByProvider[k] = Array.from(
            new Set(
              arr
                .filter((x: unknown): x is string => typeof x === "string")
                .map((s) => s.trim())
                .filter(Boolean)
            )
          );
        }
      }
    }

    const apiKey =
      (typeof parsed.apiKey === "string" ? parsed.apiKey.trim() : "") ||
      keysByProvider[provider] ||
      (provider === "gemini" ? legacyGemini : "");

    // Auto-upgrade legacy outdated default model names unless explicitly saved in customModels
    const LEGACY_DEFAULTS = new Set([
      "gpt-4o",
      "gpt-4o-mini",
      "claude-3-5-sonnet-latest",
      "claude-3-7-sonnet-latest",
    ]);
    const savedModelRaw =
      (typeof parsed.model === "string" && parsed.model.trim()) ||
      modelsByProvider[provider] ||
      "";
    const isCustomSaved = (customModelsByProvider[provider] ?? []).includes(savedModelRaw);
    const resolvedModel =
      savedModelRaw && (!LEGACY_DEFAULTS.has(savedModelRaw) || isCustomSaved)
        ? savedModelRaw
        : AI_PROVIDER_META[provider].defaultModel;

    return {
      provider,
      apiKey,
      model: resolvedModel,
      customBaseUrl:
        (typeof parsed.customBaseUrl === "string" &&
          parsed.customBaseUrl.trim().replace(/\/+$/, "")) ||
        "https://openrouter.ai/api/v1",
      keysByProvider: {
        ...keysByProvider,
        ...(apiKey ? { [provider]: apiKey } : {}),
      },
      modelsByProvider: {
        ...modelsByProvider,
        [provider]: resolvedModel,
      },
      customModelsByProvider,
      geminiApiKey: keysByProvider.gemini || (provider === "gemini" ? apiKey : legacyGemini),
      serverBaseUrl:
        typeof parsed.serverBaseUrl === "string"
          ? parsed.serverBaseUrl.trim().replace(/\/+$/, "")
          : "",
    };
  } catch {
    return fallback;
  }
}

export function saveAiConfig(cfg: RuntimeAiConfig): void {
  try {
    const cleanKey = cfg.apiKey.trim();
    const cleanModel = cfg.model.trim() || AI_PROVIDER_META[cfg.provider].defaultModel;
    const nextKeys: Partial<Record<AiProvider, string>> = {
      ...cfg.keysByProvider,
      [cfg.provider]: cleanKey,
    };
    const nextModels: Partial<Record<AiProvider, string>> = {
      ...cfg.modelsByProvider,
      [cfg.provider]: cleanModel,
    };
    const geminiKey =
      cfg.provider === "gemini" ? cleanKey : nextKeys.gemini ?? cfg.geminiApiKey ?? "";
    localStorage.setItem(
      AI_CONFIG_KEY,
      JSON.stringify({
        provider: cfg.provider,
        apiKey: cleanKey,
        model: cleanModel,
        customBaseUrl:
          cfg.customBaseUrl.trim().replace(/\/+$/, "") || "https://openrouter.ai/api/v1",
        keysByProvider: nextKeys,
        modelsByProvider: nextModels,
        customModelsByProvider: cfg.customModelsByProvider ?? {},
        geminiApiKey: geminiKey.trim(),
        serverBaseUrl: cfg.serverBaseUrl.trim().replace(/\/+$/, ""),
      })
    );
  } catch {
    // ignore
  }
}

/**
 * Queries the selected AI provider's live `/models` REST endpoint using the user's API key
 * so brand-new future model releases can be discovered and saved with 1 tap.
 */
export async function fetchLiveProviderModels(params: {
  provider: AiProvider;
  apiKey: string;
  customBaseUrl?: string;
}): Promise<string[]> {
  const key = params.apiKey.trim();
  if (!key && params.provider !== "openrouter") {
    throw new Error("Enter your API key first to fetch live models from this provider.");
  }

  if (params.provider === "gemini") {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`
    );
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data?.error?.message || `Gemini models error (${resp.status})`);
    }
    const list: Array<{ name?: string; supportedGenerationMethods?: string[] }> =
      Array.isArray(data?.models) ? data.models : [];
    return list
      .filter(
        (m) =>
          typeof m.name === "string" &&
          (!Array.isArray(m.supportedGenerationMethods) ||
            m.supportedGenerationMethods.includes("generateContent"))
      )
      .map((m) => String(m.name).replace(/^models\//, ""))
      .filter((id) => !id.includes("embedding") && !id.includes("aqa"))
      .sort((a, b) => b.localeCompare(a));
  }

  if (params.provider === "anthropic") {
    const resp = await fetch("https://api.anthropic.com/v1/models?limit=50", {
      headers: {
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data?.error?.message || `Anthropic models error (${resp.status})`);
    }
    const items: Array<{ id?: string }> = Array.isArray(data?.data) ? data.data : [];
    return items
      .map((m) => (typeof m.id === "string" ? m.id.trim() : ""))
      .filter(Boolean);
  }

  // OpenAI or OpenRouter / Custom OpenAI-compatible server (Ollama, vLLM, LM Studio, etc.)
  const baseUrl =
    params.provider === "openai"
      ? "https://api.openai.com/v1"
      : (params.customBaseUrl || "https://openrouter.ai/api/v1").trim().replace(/\/+$/, "");

  const headers: Record<string, string> = {};
  if (key) headers.Authorization = `Bearer ${key}`;
  const resp = await fetch(`${baseUrl}/models`, { headers });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error?.message || `Models endpoint error (${resp.status})`);
  }
  const rawList: Array<{ id?: string }> = Array.isArray(data?.data) ? data.data : [];
  const ids = rawList
    .map((m) => (typeof m.id === "string" ? m.id.trim() : ""))
    .filter(Boolean);

  if (params.provider === "openai") {
    return ids
      .filter(
        (id) =>
          /^(gpt-|o\d|chatgpt-)/i.test(id) &&
          !/(audio|realtime|tts|whisper|embedding|moderation|dall-e|transcribe)/i.test(id)
      )
      .sort((a, b) => b.localeCompare(a));
  }
  return ids.slice(0, 120);
}

export function hasConfiguredAiKey(cfg = loadAiConfig()): boolean {
  return Boolean(cfg.apiKey.trim());
}

function resolveApiUrl(endpoint: string, cfg: RuntimeAiConfig): string | null {
  if (cfg.serverBaseUrl) {
    return `${cfg.serverBaseUrl}${endpoint}`;
  }
  if (Capacitor.isNativePlatform()) {
    return null;
  }
  return endpoint;
}

async function parseApiJsonOrOfflineError<T>(resp: Response, featureName: string): Promise<T> {
  const ct = resp.headers.get("content-type") ?? "";
  if (!ct.includes("application/json")) {
    throw new Error(
      `No AI key configured and desktop server is offline. Tap "AI Key" to add a Gemini, OpenAI, Claude, or OpenRouter key to run ${featureName}.`
    );
  }
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data.error || `${featureName} request failed.`);
  }
  return data as T;
}

/* -------------------------------------------------------------------------- */
/* Universal Multimodal Provider Completion Helper                            */
/* -------------------------------------------------------------------------- */

interface MultimodalPromptParams {
  cfg: RuntimeAiConfig;
  systemPrompt?: string;
  userPrompt: string;
  imageBase64?: string;
  mimeType?: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  jsonMode?: boolean;
}

async function callConfiguredProvider(params: MultimodalPromptParams): Promise<string> {
  const { cfg, systemPrompt, userPrompt, imageBase64, mimeType = "image/png", history = [], jsonMode } =
    params;
  const key = cfg.apiKey.trim();
  const model = cfg.model.trim() || AI_PROVIDER_META[cfg.provider].defaultModel;
  const cleanB64 = imageBase64
    ? imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "")
    : undefined;

  if (cfg.provider === "gemini") {
    const { GoogleGenAI } = await import("@google/genai");
    const ai = new GoogleGenAI({ apiKey: key });

    const contents: Array<{
      role: "user" | "model";
      parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
    }> = [];

    for (const h of history) {
      contents.push({
        role: h.role === "assistant" ? "model" : "user",
        parts: [{ text: h.content }],
      });
    }

    const finalParts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
    if (cleanB64) {
      finalParts.push({ inlineData: { mimeType, data: cleanB64 } });
    }
    finalParts.push({ text: userPrompt });
    contents.push({ role: "user", parts: finalParts });

    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        ...(systemPrompt ? { systemInstruction: systemPrompt } : {}),
        ...(jsonMode ? { responseMimeType: "application/json" } : {}),
      },
    });
    return (response.text ?? "").trim();
  }

  if (cfg.provider === "anthropic") {
    const messages: Array<{
      role: "user" | "assistant";
      content:
        | string
        | Array<
            | { type: "text"; text: string }
            | {
                type: "image";
                source: { type: "base64"; media_type: string; data: string };
              }
          >;
    }> = [];

    for (const h of history) {
      messages.push({ role: h.role, content: h.content });
    }

    const userContent: Array<
      | { type: "text"; text: string }
      | { type: "image"; source: { type: "base64"; media_type: string; data: string } }
    > = [];
    if (cleanB64) {
      userContent.push({
        type: "image",
        source: { type: "base64", media_type: mimeType, data: cleanB64 },
      });
    }
    userContent.push({ type: "text", text: userPrompt });
    messages.push({ role: "user", content: userContent });

    const resp = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        ...(systemPrompt ? { system: systemPrompt } : {}),
        messages,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      throw new Error(data?.error?.message || `Anthropic error (${resp.status})`);
    }
    const textBlocks = Array.isArray(data?.content)
      ? data.content
          .filter((b: { type?: string; text?: string }) => b.type === "text")
          .map((b: { text?: string }) => b.text ?? "")
          .join("\n")
      : "";
    return textBlocks.trim();
  }

  // OpenAI or OpenRouter / Custom OpenAI-compatible endpoint
  const baseUrl =
    cfg.provider === "openai"
      ? "https://api.openai.com/v1"
      : cfg.customBaseUrl.trim().replace(/\/+$/, "") || "https://openrouter.ai/api/v1";

  const messages: Array<{
    role: "system" | "user" | "assistant";
    content:
      | string
      | Array<
          | { type: "text"; text: string }
          | { type: "image_url"; image_url: { url: string } }
        >;
  }> = [];

  if (systemPrompt) {
    messages.push({ role: "system", content: systemPrompt });
  }
  for (const h of history) {
    messages.push({ role: h.role, content: h.content });
  }

  if (cleanB64) {
    messages.push({
      role: "user",
      content: [
        { type: "image_url", image_url: { url: `data:${mimeType};base64,${cleanB64}` } },
        { type: "text", text: userPrompt },
      ],
    });
  } else {
    messages.push({ role: "user", content: userPrompt });
  }

  const resp = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
      ...(cfg.provider === "openrouter"
        ? { "HTTP-Referer": "https://smartnote.research", "X-Title": "SmartNote Research" }
        : {}),
    },
    body: JSON.stringify({
      model,
      messages,
      ...(jsonMode && cfg.provider === "openai"
        ? { response_format: { type: "json_object" } }
        : {}),
    }),
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data?.error?.message || `AI Provider error (${resp.status})`);
  }
  return String(data?.choices?.[0]?.message?.content ?? "").trim();
}

function extractFirstJsonObject<T>(raw: string): T {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    }
    throw new Error("Could not parse structured JSON response from AI provider.");
  }
}

/* -------------------------------------------------------------------------- */
/* Context-Aware PDF Area Explanation (Whole-Document Grounded!)              */
/* -------------------------------------------------------------------------- */

export interface PdfAreaAskParams {
  pdfTitle: string;
  pageNumber: number;
  totalPages: number;
  croppedImageBase64?: string;
  selectedText: string;
  pageText: string;
  fullDocumentContext: string;
  question: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
}

export async function askPdfAreaWithDocumentContext(
  params: PdfAreaAskParams
): Promise<string> {
  const cfg = loadAiConfig();

  const systemPrompt =
    "You are an expert academic research tutor embedded inside an iPad PDF studio. " +
    "The researcher has selected a specific area (equation, passage, proof step, table, or figure) on a page of a research paper and asked a question. " +
    "You are given BOTH a high-resolution visual crop of the selected region AND the full extracted text of the entire PDF document across pages. " +
    "For older scanned papers where embedded OCR text may contain typos, broken math notation, or be absent, ALWAYS trust the attached high-resolution visual crop as the ground truth for equations, symbols, and wording. " +
    "Use the whole document context to resolve mathematical symbols/notation defined earlier in the paper, connect the selected passage to the paper's core methodology and results, and cite relevant page numbers like (p. 2) when referencing other sections. " +
    "Format inline math with $...$ and display equations with $$...$$ so KaTeX renders them crisply. Keep explanations rigorous, intuitive, and well-structured.";

  const contextEnvelope = [
    `Paper Title: "${params.pdfTitle}" (Total Pages: ${params.totalPages})`,
    `Selected Region Location: Page ${params.pageNumber}`,
    params.selectedText.trim()
      ? `Extracted Text Inside Selected Box:\n"""\n${params.selectedText.trim()}\n"""`
      : `(Selected area appears to be a visual figure, diagram, or formula — inspect the attached cropped region image closely.)`,
    `Current Page (${params.pageNumber}) Surrounding Text:\n"""\n${params.pageText.slice(0, 4500)}\n"""`,
    `Whole-Document Context (All Pages Overview & Notation Reference):\n"""\n${params.fullDocumentContext}\n"""`,
    `Researcher's Question:\n${params.question.trim()}`,
  ].join("\n\n");

  if (cfg.apiKey.trim()) {
    return callConfiguredProvider({
      cfg,
      systemPrompt,
      userPrompt: contextEnvelope,
      imageBase64: params.croppedImageBase64,
      mimeType: "image/png",
      history: params.history ?? [],
    });
  }

  const url = resolveApiUrl("/api/pdf-ask", cfg);
  if (!url) {
    throw new Error(
      "Tap 'AI Key' in the PDF toolbar to add your Gemini, OpenAI, Claude, or OpenRouter API key."
    );
  }

  let resp: Response;
  try {
    resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemPrompt,
        userPrompt: contextEnvelope,
        imageBase64: params.croppedImageBase64,
        history: params.history ?? [],
      }),
    });
  } catch {
    throw new Error(
      "Offline from server. Tap 'AI Key' in the PDF toolbar to add a Gemini, OpenAI, Claude, or OpenRouter API key."
    );
  }
  const data = await parseApiJsonOrOfflineError<{ answer: string }>(resp, "PDF AI Tutor");
  return data.answer;
}

/* -------------------------------------------------------------------------- */
/* Handwriting OCR -> LaTeX                                                   */
/* -------------------------------------------------------------------------- */

export interface OcrResponse {
  transcript: string;
  keywords: string[];
  equations: string[];
  summary: string;
}

export async function runHandwritingOcr(params: {
  imageBase64: string;
  mimeType?: string;
  noteTitle?: string;
}): Promise<OcrResponse> {
  const cfg = loadAiConfig();
  const mimeType = params.mimeType ?? "image/png";

  if (cfg.apiKey.trim()) {
    const prompt = `You are a precision academic handwriting OCR engine. Transcribe every handwritten word, diagram label, bullet point, and mathematical formula visible on this research notebook sketch${
      params.noteTitle ? ` (from note "${params.noteTitle}")` : ""
    }. Preserve structure with clean Markdown headings and lists, and wrap math equations in LaTeX $...$ or $$...$$ where appropriate. Return STRICT JSON matching: {"transcript": string, "keywords": string[], "equations": string[], "summary": string}. If blank, return empty transcript string.`;

    const raw = await callConfiguredProvider({
      cfg,
      userPrompt: prompt,
      imageBase64: params.imageBase64,
      mimeType,
      jsonMode: true,
    });
    const parsed = extractFirstJsonObject<Partial<OcrResponse>>(raw);
    return {
      transcript: typeof parsed.transcript === "string" ? parsed.transcript : "",
      keywords: Array.isArray(parsed.keywords) ? parsed.keywords : [],
      equations: Array.isArray(parsed.equations) ? parsed.equations : [],
      summary: typeof parsed.summary === "string" ? parsed.summary : "",
    };
  }

  const url = resolveApiUrl("/api/ocr", cfg);
  if (!url) {
    throw new Error(
      "Add an AI API key (Gemini, OpenAI, Claude, or OpenRouter) in Settings to enable Handwriting → LaTeX OCR."
    );
  }

  let resp: Response;
  try {
    resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        imageBase64: params.imageBase64,
        mimeType,
        noteTitle: params.noteTitle ?? "",
      }),
    });
  } catch {
    throw new Error(
      "Offline from desktop server. Add your AI API key in Settings (⚙) to run Ink → LaTeX OCR directly on your iPad."
    );
  }
  return parseApiJsonOrOfflineError<OcrResponse>(resp, "Ink → LaTeX OCR");
}

/* -------------------------------------------------------------------------- */
/* Semantic Embeddings & Synthesis                                            */
/* -------------------------------------------------------------------------- */

export async function generateEmbeddings(texts: string[]): Promise<number[][]> {
  const cfg = loadAiConfig();
  const normalized = texts.map((t) =>
    typeof t === "string" && t.trim().length > 0 ? t.trim().slice(0, 8000) : "empty note"
  );

  const geminiKey =
    (cfg.provider === "gemini" ? cfg.apiKey : cfg.keysByProvider.gemini) || cfg.geminiApiKey;
  if (geminiKey) {
    const { GoogleGenAI } = await import("@google/genai");
    const ai = new GoogleGenAI({ apiKey: geminiKey });
    const result = await ai.models.embedContent({
      model: "gemini-embedding-001",
      contents: normalized,
    });
    return (result.embeddings ?? []).map((item) => item.values ?? []);
  }

  const openaiKey = cfg.provider === "openai" ? cfg.apiKey : cfg.keysByProvider.openai;
  if (openaiKey) {
    const resp = await fetch("https://api.openai.com/v1/embeddings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${openaiKey}`,
      },
      body: JSON.stringify({
        model: "text-embedding-3-small",
        input: normalized,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data?.error?.message || "OpenAI embedding failed.");
    return (data?.data ?? []).map((d: { embedding?: number[] }) => d.embedding ?? []);
  }

  const url = resolveApiUrl("/api/embed", cfg);
  if (!url) {
    throw new Error(
      "Add a Gemini or OpenAI API key in Settings to run Semantic Vector Search, or switch to Instant Keyword Search."
    );
  }
  let resp: Response;
  try {
    resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ texts: normalized }),
    });
  } catch {
    throw new Error(
      "Offline from desktop server. Switch to Instant Keyword Search or add a Gemini / OpenAI key in Settings (⚙)."
    );
  }
  const data = await parseApiJsonOrOfflineError<{ embeddings?: number[][] }>(
    resp,
    "Semantic Vector Search"
  );
  return data.embeddings ?? [];
}

export async function runSemanticSynthesis(
  query: string,
  contextNotes: Array<{ title: string; excerpt: string; ocrText: string; score: number }>
): Promise<string | null> {
  const cfg = loadAiConfig();
  if (cfg.apiKey.trim()) {
    const contextBlock = contextNotes
      .map(
        (n, idx) =>
          `[${idx + 1}] Note: [[${n.title || "Untitled"}]]\nContent: ${(n.excerpt || "").slice(0, 1400)}${
            n.ocrText ? `\nHandwritten OCR: ${n.ocrText.slice(0, 700)}` : ""
          }`
      )
      .join("\n\n");
    return callConfiguredProvider({
      cfg,
      systemPrompt:
        "You are a concise academic research assistant synthesizing answers strictly from the user's local research notes and handwritten transcripts. Always cite specific notes inline using Obsidian [[Note Title]] wiki-links. Keep the synthesis crisp, analytical, and under 180 words.",
      userPrompt: `Research query: "${query}"\n\nRetrieved local vault excerpts:\n${contextBlock || "No matching notes found."}`,
    });
  }

  const url = resolveApiUrl("/api/semantic-qa", cfg);
  if (!url) return null;
  try {
    const resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query, contextNotes }),
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    return data.answer || null;
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Academic Identifier & Citation Parsing                                     */
/* -------------------------------------------------------------------------- */

export async function lookupAcademicIdentifier(
  raw: string
): Promise<Omit<CitationEntry, "id" | "createdAt"> | null> {
  const trimmed = raw.trim();

  // 1. Detect arXiv ID
  const arxivMatch = trimmed.match(
    /(?:arxiv[:/]\s*|arxiv\.org\/(?:abs|pdf)\/|^)(\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?$/i
  );
  if (arxivMatch) {
    const arxivId = arxivMatch[1];
    const resp = await fetch(
      `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(arxivId)}`
    );
    if (resp.ok) {
      const xmlText = await resp.text();
      const doc = new DOMParser().parseFromString(xmlText, "application/xml");
      const entry = doc.querySelector("entry");
      const title = entry?.querySelector("title")?.textContent?.replace(/\s+/g, " ").trim();
      if (entry && title && title.toLowerCase() !== "error") {
        const authors = Array.from(entry.querySelectorAll("author > name"))
          .map((n) => n.textContent?.trim() ?? "")
          .filter(Boolean);
        const published = entry.querySelector("published")?.textContent ?? "";
        const year = parseInt(published.slice(0, 4), 10) || new Date().getFullYear();
        const summary = entry.querySelector("summary")?.textContent?.replace(/\s+/g, " ").trim();
        const firstSurname =
          (authors[0] ?? "arxiv")
            .split(/\s+/)
            .pop()
            ?.toLowerCase()
            .replace(/[^a-z0-9]/g, "") || "arxiv";
        const firstWord =
          title
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .find((w) => w.length > 3 && !["with", "from", "into", "over", "that"].includes(w)) ??
          "paper";
        return {
          citeKey: `${firstSurname}${year}${firstWord}`,
          title,
          authors: authors.length > 0 ? authors : ["Unknown Author"],
          year,
          venue: `arXiv:${arxivId}`,
          url: `https://arxiv.org/abs/${arxivId}`,
          abstract: summary || undefined,
          tags: ["arxiv"],
        };
      }
    }
  }

  // 2. Detect DOI
  const doiMatch = trimmed.match(/(10\.\d{4,9}\/[-._;()/:A-Z0-9]+)/i);
  if (doiMatch && trimmed.split(/\s+/).length <= 3) {
    const doi = doiMatch[1].replace(/[.,;]+$/, "");
    const resp = await fetch(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
    if (resp.ok) {
      const json = await resp.json();
      const msg = json?.message;
      if (msg) {
        const title = (Array.isArray(msg.title) ? msg.title[0] : msg.title) || "Untitled Paper";
        const authors: string[] = Array.isArray(msg.author)
          ? msg.author
              .map((a: { given?: string; family?: string; name?: string }) =>
                [a.given, a.family].filter(Boolean).join(" ") || a.name || ""
              )
              .filter(Boolean)
          : ["Unknown Author"];
        const dateParts =
          msg.published?.["date-parts"]?.[0] ??
          msg["published-print"]?.["date-parts"]?.[0] ??
          msg["published-online"]?.["date-parts"]?.[0];
        const year = Number(dateParts?.[0]) || new Date().getFullYear();
        const venue =
          (Array.isArray(msg["container-title"])
            ? msg["container-title"][0]
            : msg["container-title"]) ||
          msg.publisher ||
          "Journal";
        const firstSurname =
          (msg.author?.[0]?.family ?? authors[0]?.split(/\s+/).pop() ?? "ref")
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "") || "ref";
        const firstWord =
          String(title)
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .find((w) => w.length > 3) ?? "work";
        const rawAbstract =
          typeof msg.abstract === "string"
            ? msg.abstract.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim()
            : undefined;
        return {
          citeKey: `${firstSurname}${year}${firstWord}`,
          title: String(title),
          authors,
          year,
          venue: String(venue),
          doi,
          url: `https://doi.org/${doi}`,
          abstract: rawAbstract,
          tags: ["doi"],
        };
      }
    }
  }

  return null;
}

export async function parseSmartCitation(
  rawInput: string
): Promise<Omit<CitationEntry, "id" | "createdAt">> {
  try {
    const direct = await lookupAcademicIdentifier(rawInput);
    if (direct) return direct;
  } catch {
    // Fall through
  }

  const cfg = loadAiConfig();
  if (cfg.apiKey.trim()) {
    const raw = await callConfiguredProvider({
      cfg,
      userPrompt: `Parse this academic reference, BibTeX entry, DOI, or citation snippet into strict JSON matching {"citeKey": string, "title": string, "authors": string[], "year": number, "venue": string, "doi"?: string, "url"?: string, "abstract"?: string, "tags": string[]}:\n\n${rawInput}`,
      jsonMode: true,
    });
    const data = extractFirstJsonObject<Record<string, unknown>>(raw);
    return {
      citeKey:
        typeof data.citeKey === "string" && data.citeKey
          ? data.citeKey
          : `ref${new Date().getFullYear()}`,
      title: (typeof data.title === "string" && data.title) || "Untitled Reference",
      authors: Array.isArray(data.authors) ? (data.authors as string[]) : ["Unknown"],
      year: Number(data.year) || new Date().getFullYear(),
      venue: (typeof data.venue === "string" && data.venue) || "Preprint",
      doi: typeof data.doi === "string" && data.doi ? data.doi : undefined,
      url: typeof data.url === "string" && data.url ? data.url : undefined,
      abstract: typeof data.abstract === "string" && data.abstract ? data.abstract : undefined,
      tags: Array.isArray(data.tags) ? (data.tags as string[]) : [],
    };
  }

  const url = resolveApiUrl("/api/citation-parse", cfg);
  if (!url) {
    throw new Error(
      "Paste a BibTeX (@article{...}), DOI (10.xxxx/...), or arXiv ID (2305.xxxxx), or add an AI provider key in Settings."
    );
  }

  let resp: Response;
  try {
    resp = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawInput }),
    });
  } catch {
    throw new Error(
      "Paste a BibTeX (@article{...}), DOI (10.xxxx/...), or arXiv ID (2305.xxxxx), or add an AI provider key in Settings (⚙)."
    );
  }
  const data = await parseApiJsonOrOfflineError<Record<string, unknown>>(
    resp,
    "Citation Parser"
  );
  return {
    citeKey:
      typeof data.citeKey === "string" && data.citeKey
        ? data.citeKey
        : `ref${new Date().getFullYear()}`,
    title: (typeof data.title === "string" && data.title) || "Untitled Reference",
    authors: Array.isArray(data.authors) ? (data.authors as string[]) : ["Unknown"],
    year: Number(data.year) || new Date().getFullYear(),
    venue: (typeof data.venue === "string" && data.venue) || "Preprint",
    doi: typeof data.doi === "string" && data.doi ? data.doi : undefined,
    url: typeof data.url === "string" && data.url ? data.url : undefined,
    abstract: typeof data.abstract === "string" && data.abstract ? data.abstract : undefined,
    tags: Array.isArray(data.tags) ? (data.tags as string[]) : [],
  };
}
