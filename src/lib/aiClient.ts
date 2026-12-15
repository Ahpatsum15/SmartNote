import { Capacitor } from "@capacitor/core";
import type { CitationEntry } from "../types/vault";

export interface RuntimeAiConfig {
  geminiApiKey: string;
  serverBaseUrl: string; // optional remote backend URL when running natively on iPad
}

const AI_CONFIG_KEY = "smartnote_ai_config_v1";

export function loadAiConfig(): RuntimeAiConfig {
  try {
    const raw = localStorage.getItem(AI_CONFIG_KEY);
    if (!raw) return { geminiApiKey: "", serverBaseUrl: "" };
    const parsed = JSON.parse(raw);
    return {
      geminiApiKey: typeof parsed.geminiApiKey === "string" ? parsed.geminiApiKey.trim() : "",
      serverBaseUrl:
        typeof parsed.serverBaseUrl === "string"
          ? parsed.serverBaseUrl.trim().replace(/\/+$/, "")
          : "",
    };
  } catch {
    return { geminiApiKey: "", serverBaseUrl: "" };
  }
}

export function saveAiConfig(cfg: RuntimeAiConfig): void {
  try {
    localStorage.setItem(
      AI_CONFIG_KEY,
      JSON.stringify({
        geminiApiKey: cfg.geminiApiKey.trim(),
        serverBaseUrl: cfg.serverBaseUrl.trim().replace(/\/+$/, ""),
      })
    );
  } catch {
    // ignore
  }
}

function resolveApiUrl(endpoint: string, cfg: RuntimeAiConfig): string | null {
  if (cfg.serverBaseUrl) {
    return `${cfg.serverBaseUrl}${endpoint}`;
  }
  if (Capacitor.isNativePlatform()) {
    // No local Express server inside the packaged iOS app unless user configured serverBaseUrl
    return null;
  }
  return endpoint;
}

async function parseApiJsonOrOfflineError<T>(resp: Response, featureName: string): Promise<T> {
  const ct = resp.headers.get("content-type") ?? "";
  if (!ct.includes("application/json")) {
    throw new Error(
      `Desktop server tunnel is offline. Open Pencil Settings (⚙) on your iPad and enter a Gemini API key to run ${featureName} standalone.`
    );
  }
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data.error || `${featureName} request failed.`);
  }
  return data as T;
}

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
  const cleanBase64 = params.imageBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, "");

  if (cfg.geminiApiKey) {
    const { GoogleGenAI, ThinkingLevel, Type } = await import("@google/genai");
    const ai = new GoogleGenAI({ apiKey: cfg.geminiApiKey });
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: {
        parts: [
          { inlineData: { mimeType, data: cleanBase64 } },
          {
            text: `You are a precision academic handwriting OCR engine. Transcribe every handwritten word, diagram label, bullet point, and mathematical formula visible on this research notebook sketch${
              params.noteTitle ? ` (from note "${params.noteTitle}")` : ""
            }. Preserve structure with clean Markdown headings and lists, and wrap math equations in LaTeX $...$ or $$...$$ where appropriate. If blank, return an empty transcript string.`,
          },
        ],
      },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            transcript: { type: Type.STRING },
            keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
            equations: { type: Type.ARRAY, items: { type: Type.STRING } },
            summary: { type: Type.STRING },
          },
          required: ["transcript", "keywords", "equations", "summary"],
        },
      },
    });
    return JSON.parse((response.text ?? "{}").trim()) as OcrResponse;
  }

  const url = resolveApiUrl("/api/ocr", cfg);
  if (!url) {
    throw new Error(
      "Add your Gemini API key (or desktop server URL) in iPad & Pencil Settings to enable Handwriting OCR offline/standalone."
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
      "Offline from desktop server. Add your Gemini API key in Pencil Settings (⚙) to run Ink → LaTeX OCR directly on your iPad."
    );
  }
  return parseApiJsonOrOfflineError<OcrResponse>(resp, "Ink → LaTeX OCR");
}

export async function generateEmbeddings(texts: string[]): Promise<number[][]> {
  const cfg = loadAiConfig();
  const normalized = texts.map((t) =>
    typeof t === "string" && t.trim().length > 0 ? t.trim().slice(0, 8000) : "empty note"
  );

  if (cfg.geminiApiKey) {
    const { GoogleGenAI } = await import("@google/genai");
    const ai = new GoogleGenAI({ apiKey: cfg.geminiApiKey });
    const result = await ai.models.embedContent({
      model: "gemini-embedding-001",
      contents: normalized,
    });
    return (result.embeddings ?? []).map((item) => item.values ?? []);
  }

  const url = resolveApiUrl("/api/embed", cfg);
  if (!url) {
    throw new Error(
      "Configure a Gemini API key in Settings to run Semantic Vector Search on iPad, or switch to Instant Keyword Search."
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
      "Offline from desktop server. Switch to Instant Keyword Search or add a Gemini API key in Pencil Settings (⚙)."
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
  if (cfg.geminiApiKey) {
    const { GoogleGenAI, ThinkingLevel } = await import("@google/genai");
    const ai = new GoogleGenAI({ apiKey: cfg.geminiApiKey });
    const contextBlock = contextNotes
      .map(
        (n, idx) =>
          `[${idx + 1}] Note: [[${n.title || "Untitled"}]]\nContent: ${(n.excerpt || "").slice(0, 1400)}${
            n.ocrText ? `\nHandwritten OCR: ${n.ocrText.slice(0, 700)}` : ""
          }`
      )
      .join("\n\n");
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: `Research query: "${query}"\n\nRetrieved local vault excerpts:\n${contextBlock || "No matching notes found."}`,
      config: {
        systemInstruction:
          "You are a concise academic research assistant synthesizing answers strictly from the user's local research notes and handwritten transcripts. Always cite specific notes inline using Obsidian [[Note Title]] wiki-links. Keep the synthesis crisp, analytical, and under 180 words.",
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });
    return response.text ?? null;
  }

  const url = resolveApiUrl("/api/semantic-qa", cfg);
  if (!url) return null;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, contextNotes }),
  });
  if (!resp.ok) return null;
  const data = await resp.json();
  return data.answer || null;
}

/**
 * Direct academic identifier resolver for DOI (Crossref) and arXiv IDs.
 * Works directly on iPad without requiring an AI key or backend server!
 */
export async function lookupAcademicIdentifier(
  raw: string
): Promise<Omit<CitationEntry, "id" | "createdAt"> | null> {
  const trimmed = raw.trim();

  // 1. Detect arXiv ID (e.g., arXiv:2001.08361, https://arxiv.org/abs/2001.08361v2, 2305.14314)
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

  // 2. Detect DOI (e.g., 10.1038/..., https://doi.org/10.1145/...)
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
  // Fast direct DOI / arXiv lookup first (works everywhere without Gemini API key)
  try {
    const direct = await lookupAcademicIdentifier(rawInput);
    if (direct) return direct;
  } catch {
    // Fall through to Gemini parser
  }

  const cfg = loadAiConfig();
  if (cfg.geminiApiKey) {
    const { GoogleGenAI, ThinkingLevel, Type } = await import("@google/genai");
    const ai = new GoogleGenAI({ apiKey: cfg.geminiApiKey });
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: `Parse this academic reference, BibTeX entry, DOI, or citation snippet into clean structured metadata:\n\n${rawInput}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            citeKey: { type: Type.STRING },
            title: { type: Type.STRING },
            authors: { type: Type.ARRAY, items: { type: Type.STRING } },
            year: { type: Type.INTEGER },
            venue: { type: Type.STRING },
            doi: { type: Type.STRING },
            url: { type: Type.STRING },
            abstract: { type: Type.STRING },
            tags: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ["citeKey", "title", "authors", "year", "venue", "tags"],
        },
      },
    });
    const data = JSON.parse((response.text ?? "{}").trim());
    return {
      citeKey: data.citeKey || `ref${new Date().getFullYear()}`,
      title: data.title || "Untitled Reference",
      authors: Array.isArray(data.authors) ? data.authors : ["Unknown"],
      year: Number(data.year) || new Date().getFullYear(),
      venue: data.venue || "Preprint",
      doi: data.doi || undefined,
      url: data.url || undefined,
      abstract: data.abstract || undefined,
      tags: Array.isArray(data.tags) ? data.tags : [],
    };
  }

  const url = resolveApiUrl("/api/citation-parse", cfg);
  if (!url) {
    throw new Error(
      "Paste a BibTeX (@article{...}), DOI (10.xxxx/...), or arXiv ID (2305.xxxxx), or add a Gemini API key in Settings for free-text citation parsing."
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
      "Paste a BibTeX (@article{...}), DOI (10.xxxx/...), or arXiv ID (2305.xxxxx), or add a Gemini API key in Pencil Settings (⚙)."
    );
  }
  const data = await parseApiJsonOrOfflineError<Record<string, unknown>>(
    resp,
    "Citation Parser"
  );
  let citeKey = typeof data.citeKey === "string" && data.citeKey ? data.citeKey : `ref${new Date().getFullYear()}`;
  return {
    citeKey,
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
