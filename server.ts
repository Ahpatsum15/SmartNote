import "dotenv/config";
import { ChildProcess, execFileSync, spawn } from "node:child_process";
import express from "express";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import QRCode from "qrcode";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);

function detectLanUrls(port: number): string[] {
  const nets = os.networkInterfaces();
  const primary: string[] = [];
  const secondary: string[] = [];

  for (const [name, list] of Object.entries(nets)) {
    if (!list) continue;
    const isVirtual = /^(docker|br-|veth|virbr|tun|tap|lo)/i.test(name);
    for (const addr of list) {
      if (addr.family === "IPv4" && !addr.internal) {
        const url = `http://${addr.address}:${port}`;
        if (isVirtual) secondary.push(url);
        else primary.push(url);
      }
    }
  }
  return [...primary, ...secondary];
}

let activeTunnelUrl: string | null = null;
let activeTunnelChild: ChildProcess | null = null;
let tunnelPromise: Promise<string> | null = null;
let lastTunnelError: string | null = null;

const SPEEDCHECK_PAYLOAD = Buffer.alloc(131072, "S"); // 128 KB throughput probe

function ensureEphemeralTunnelKey(): string | null {
  const keyPath = path.join(os.tmpdir(), "smartnote_tunnel_ed25519");
  try {
    if (!fs.existsSync(keyPath)) {
      execFileSync("ssh-keygen", ["-t", "ed25519", "-N", "", "-f", keyPath, "-q"]);
    }
    return keyPath;
  } catch {
    return null;
  }
}

/**
 * Verifies BOTH that the public HTTPS tunnel resolves (`200 OK` on `/api/health`)
 * AND that it transfers a 128 KB payload in under 4.5s (rejecting bandwidth-throttled tunnels!).
 */
async function verifyPublicUrlFastAndReachable(baseUrl: string, attempts = 3): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      const t0 = Date.now();
      const resp = await fetch(`${baseUrl}/api/speedcheck`, { signal: controller.signal });
      const buf = await resp.arrayBuffer();
      clearTimeout(timer);
      const elapsed = Date.now() - t0;
      if (resp.ok && buf.byteLength >= 130000 && elapsed < 4500) {
        return true;
      }
    } catch {
      // retry after brief pause
    }
    await new Promise((r) => setTimeout(r, 700));
  }
  return false;
}

async function printTunnelBanner(url: string, provider: string): Promise<void> {
  const qrAscii = await QRCode.toString(url, { type: "terminal", small: true });
  console.log("\n==============================================================");
  console.log(`  SmartNote iPad HTTPS Link Verified & Live! (${provider})`);
  console.log(`  URL: ${url}`);
  console.log("  1. Scan the QR code below with your iPad Camera (opens Safari)");
  console.log("  2. Wait 2-3 seconds for the page to finish loading");
  console.log("  3. Tap Share -> Add to Home Screen");
  console.log("  4. Once added, SmartNote is cached 100% OFFLINE on your iPad!");
  console.log("==============================================================\n");
  console.log(qrAscii);
}

function startSshTunnel(
  port: number,
  sshArgs: string[],
  urlRegex: RegExp,
  providerLabel: string
): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn("ssh", sshArgs, { stdio: ["ignore", "pipe", "pipe"] });
    let resolved = false;

    const timeout = setTimeout(() => {
      if (!resolved) {
        proc.kill();
        reject(new Error(`${providerLabel} timed out waiting for HTTPS URL.`));
      }
    }, 18000);

    const onOutput = (buf: Buffer) => {
      const text = buf.toString().replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
      const match = text.match(urlRegex);
      if (match) {
        const candidateUrl = match[0].replace(/\/+$/, "");
        if (!resolved) {
          resolved = true;
          clearTimeout(timeout);
          activeTunnelChild = proc;
          resolve(candidateUrl);
        } else if (activeTunnelUrl && candidateUrl !== activeTunnelUrl) {
          // Handle periodic domain rotation if tunnel stays open for a long session
          activeTunnelUrl = candidateUrl;
          void printTunnelBanner(candidateUrl, `${providerLabel} (rotated)`);
        }
      }
    };

    proc.stdout.on("data", onOutput);
    proc.stderr.on("data", onOutput);
    proc.once("error", (err) => {
      clearTimeout(timeout);
      if (!resolved) reject(err);
    });
    proc.once("exit", (code) => {
      if (activeTunnelChild === proc) {
        activeTunnelChild = null;
        activeTunnelUrl = null;
        tunnelPromise = null;
      }
      if (!resolved) {
        clearTimeout(timeout);
        reject(new Error(`${providerLabel} exited (${code ?? "signal"})`));
      }
    });
  });
}

async function ensureHttpsTunnel(port: number): Promise<string> {
  if (activeTunnelUrl) return activeTunnelUrl;
  if (tunnelPromise) return tunnelPromise;

  tunnelPromise = (async () => {
    lastTunnelError = null;
    const errors: string[] = [];
    const keyPath = ensureEphemeralTunnelKey();
    const keyArgs = keyPath ? ["-i", keyPath, "-o", "IdentitiesOnly=yes"] : [];
    const baseSshArgs = [
      ...keyArgs,
      "-o",
      "StrictHostKeyChecking=no",
      "-o",
      "UserKnownHostsFile=/dev/null",
      "-o",
      "ServerAliveInterval=30",
      "-o",
      "ConnectTimeout=10",
      "-T",
    ];

    // Provider 1: srv.us over SSH (~700ms unthrottled transfer, short https://xxxx.srv.us URL)
    try {
      const url = await startSshTunnel(
        port,
        [...baseSshArgs, "-R", `1:127.0.0.1:${port}`, "srv.us"],
        /https:\/\/[a-z0-9.-]+\.srv\.us/i,
        "srv.us"
      );
      if (await verifyPublicUrlFastAndReachable(url, 3)) {
        activeTunnelUrl = url;
        await printTunnelBanner(url, "srv.us Fast HTTPS");
        return url;
      }
      activeTunnelChild?.kill();
      activeTunnelChild = null;
      errors.push("srv.us failed speed/health verification");
    } catch (err) {
      errors.push(`srv.us: ${err instanceof Error ? err.message : String(err)}`);
    }

    // Provider 2: serveo.net over SSH (~950ms unthrottled transfer)
    try {
      const url = await startSshTunnel(
        port,
        [...baseSshArgs, "-R", `80:127.0.0.1:${port}`, "serveo.net"],
        /https:\/\/[a-z0-9.-]+\.(?:serveo\.net|serveousercontent\.com)/i,
        "serveo.net"
      );
      if (await verifyPublicUrlFastAndReachable(url, 3)) {
        activeTunnelUrl = url;
        await printTunnelBanner(url, "serveo.net Fast HTTPS");
        return url;
      }
      activeTunnelChild?.kill();
      activeTunnelChild = null;
      errors.push("serveo.net failed speed/health verification");
    } catch (err) {
      errors.push(`serveo.net: ${err instanceof Error ? err.message : String(err)}`);
    }

    // Provider 3: cloudflared fallback (only accepted if DNS & speed check pass!)
    try {
      const { bin, install, Tunnel } = await import("cloudflared");
      if (!fs.existsSync(bin)) {
        await install(bin);
      }
      const cfTunnel = Tunnel.quick(`http://127.0.0.1:${port}`);
      const url = await new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("cloudflared timeout")), 15000);
        cfTunnel.once("url", (u: string) => {
          clearTimeout(timeout);
          resolve(u);
        });
        cfTunnel.once("error", (e: Error) => {
          clearTimeout(timeout);
          reject(e);
        });
      });
      if (await verifyPublicUrlFastAndReachable(url, 3)) {
        activeTunnelUrl = url;
        await printTunnelBanner(url, "Cloudflare");
        return url;
      }
      cfTunnel.stop();
      errors.push("trycloudflare.com DNS unreachable on this network");
    } catch (err) {
      errors.push(`cloudflared: ${err instanceof Error ? err.message : String(err)}`);
    }

    tunnelPromise = null;
    lastTunnelError = `All fast HTTPS tunnel providers failed (${errors.join("; ")})`;
    throw new Error(lastTunnelError);
  })();

  return tunnelPromise;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new Error("GEMINI_API_KEY is not configured in the environment.");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "20mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/api/speedcheck", (_req, res) => {
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Cache-Control", "no-store");
    res.send(SPEEDCHECK_PAYLOAD);
  });

  app.get("/api/network-info", (_req, res) => {
    res.json({
      port: PORT,
      lanUrls: detectLanUrls(PORT),
      tunnelUrl: activeTunnelUrl,
      tunnelStarting: Boolean(tunnelPromise && !activeTunnelUrl),
      tunnelError: lastTunnelError,
    });
  });

  app.post("/api/tunnel/start", async (_req, res) => {
    try {
      const url = await ensureHttpsTunnel(PORT);
      res.json({ tunnelUrl: url });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Could not start HTTPS tunnel.";
      res.status(500).json({ error: message });
    }
  });

  // 1. Handwriting OCR via Gemini multimodal vision
  app.post("/api/ocr", async (req, res) => {
    try {
      const { imageBase64, mimeType = "image/png", noteTitle = "" } = req.body ?? {};
      if (!imageBase64 || typeof imageBase64 !== "string") {
        res.status(400).json({ error: "imageBase64 is required." });
        return;
      }

      const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z+]+;base64,/, "");
      const ai = getGeminiClient();

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: cleanBase64,
              },
            },
            {
              text: `You are a precision academic handwriting OCR engine. Transcribe every handwritten word, diagram label, bullet point, and mathematical formula visible on this research notebook page${noteTitle ? ` (titled "${noteTitle}")` : ""}. Preserve structure with clean Markdown headings and lists, and wrap math equations in LaTeX $...$ or $$...$$ where appropriate. If the page is blank or has no legible handwriting, return an empty transcript string.`,
            },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              transcript: {
                type: Type.STRING,
                description: "Faithful Markdown transcription of all handwritten notes and diagram labels.",
              },
              keywords: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "Up to 8 core research concepts, terms, or symbols found in the handwriting.",
              },
              equations: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: "Any mathematical formulas or chemical/scientific expressions detected.",
              },
              summary: {
                type: Type.STRING,
                description: "One-sentence summary of the handwritten page.",
              },
            },
            required: ["transcript", "keywords", "equations", "summary"],
          },
        },
      });

      const raw = (response.text ?? "{}").trim();
      const parsed = JSON.parse(raw);
      res.json(parsed);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "OCR processing failed.";
      console.error("OCR error:", err);
      res.status(500).json({ error: message });
    }
  });

  // 2. Semantic Embeddings via gemini-embedding-2
  app.post("/api/embed", async (req, res) => {
    try {
      const { texts } = req.body ?? {};
      if (!Array.isArray(texts) || texts.length === 0) {
        res.status(400).json({ error: "texts must be a non-empty array of strings." });
        return;
      }

      const normalized = texts.map((t) =>
        typeof t === "string" && t.trim().length > 0 ? t.trim().slice(0, 8000) : "empty note"
      );

      const ai = getGeminiClient();
      const result = await ai.models.embedContent({
        model: "gemini-embedding-2",
        contents: normalized,
      });

      const embeddings = (result.embeddings ?? []).map((item) => item.values ?? []);
      res.json({ embeddings });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Embedding generation failed.";
      console.error("Embed error:", err);
      res.status(500).json({ error: message });
    }
  });

  // 3. Semantic Research Synthesis over retrieved local notes
  app.post("/api/semantic-qa", async (req, res) => {
    try {
      const { query, contextNotes } = req.body ?? {};
      if (!query || typeof query !== "string") {
        res.status(400).json({ error: "query is required." });
        return;
      }

      const notesList = Array.isArray(contextNotes) ? contextNotes : [];
      const contextBlock = notesList
        .map(
          (n: { title?: string; excerpt?: string; ocrText?: string }, idx: number) =>
            `[${idx + 1}] Note: [[${n.title ?? "Untitled"}]]\nContent: ${(n.excerpt ?? "").slice(0, 1400)}${
              n.ocrText ? `\nHandwritten OCR: ${n.ocrText.slice(0, 700)}` : ""
            }`
        )
        .join("\n\n");

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: `Research query: "${query}"\n\nRetrieved local vault excerpts:\n${contextBlock || "No matching notes found."}`,
        config: {
          systemInstruction:
            "You are a concise academic research assistant synthesizing answers strictly from the user's local research notes and handwritten transcripts. Always cite specific notes inline using Obsidian [[Note Title]] wiki-links. Keep the synthesis crisp, analytical, and under 180 words.",
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      res.json({ answer: response.text ?? "" });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Semantic synthesis failed.";
      console.error("Semantic QA error:", err);
      res.status(500).json({ error: message });
    }
  });

  // 4. Smart Citation Parser (BibTeX, raw reference, or arXiv/DOI string)
  app.post("/api/citation-parse", async (req, res) => {
    try {
      const { rawInput } = req.body ?? {};
      if (!rawInput || typeof rawInput !== "string") {
        res.status(400).json({ error: "rawInput is required." });
        return;
      }

      const ai = getGeminiClient();
      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: `Parse this academic reference, BibTeX entry, DOI, or citation snippet into clean structured metadata:\n\n${rawInput}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              citeKey: {
                type: Type.STRING,
                description: "Short lowercase alphanumeric citation key like kaplan2020scaling.",
              },
              title: { type: Type.STRING },
              authors: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              year: { type: Type.INTEGER },
              venue: { type: Type.STRING },
              doi: { type: Type.STRING },
              url: { type: Type.STRING },
              abstract: { type: Type.STRING },
              tags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ["citeKey", "title", "authors", "year", "venue", "tags"],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? "{}").trim());
      res.json(parsed);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Citation parsing failed.";
      console.error("Citation parse error:", err);
      res.status(500).json({ error: message });
    }
  });

  // 5. Context-Aware PDF Area Q&A (Vision Crop + Whole-Document Context)
  app.post("/api/pdf-ask", async (req, res) => {
    try {
      const { systemPrompt, userPrompt, imageBase64, history = [] } = req.body ?? {};
      if (!userPrompt || typeof userPrompt !== "string") {
        res.status(400).json({ error: "userPrompt is required." });
        return;
      }

      const ai = getGeminiClient();
      const contents: Array<{
        role: "user" | "model";
        parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>;
      }> = [];

      if (Array.isArray(history)) {
        for (const h of history) {
          if (h && typeof h.content === "string") {
            contents.push({
              role: h.role === "assistant" ? "model" : "user",
              parts: [{ text: h.content }],
            });
          }
        }
      }

      const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
      if (typeof imageBase64 === "string" && imageBase64.length > 10) {
        const cleanBase64 = imageBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
        parts.push({ inlineData: { mimeType: "image/png", data: cleanBase64 } });
      }
      parts.push({ text: userPrompt });
      contents.push({ role: "user", parts });

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents,
        config: {
          ...(typeof systemPrompt === "string" && systemPrompt
            ? { systemInstruction: systemPrompt }
            : {}),
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      res.json({ answer: (response.text ?? "").trim() });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "PDF AI Tutor failed.";
      console.error("PDF Ask error:", err);
      res.status(500).json({ error: message });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV === "production") {
    const distPath = path.resolve(__dirname, "dist");
    const gzipCache = new Map<string, { gz: Buffer; mime: string }>();
    const COMPRESSIBLE_EXT: Record<string, string> = {
      ".js": "application/javascript; charset=utf-8",
      ".mjs": "application/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".html": "text/html; charset=utf-8",
      ".svg": "image/svg+xml",
      ".json": "application/json; charset=utf-8",
      ".webmanifest": "application/manifest+json; charset=utf-8",
      ".wasm": "application/wasm",
      ".bcmap": "application/octet-stream",
      ".pfb": "application/octet-stream",
      ".icc": "application/vnd.iccprofile",
    };

    // High-speed in-memory Gzip middleware (cuts bundle transfer size by ~75% over mobile/tunnel!)
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.path.startsWith("/api/")) {
        next();
        return;
      }
      const acceptEnc = req.headers["accept-encoding"] ?? "";
      if (!acceptEnc.includes("gzip")) {
        next();
        return;
      }
      const relPath = req.path === "/" ? "index.html" : req.path.replace(/^\/+/, "");
      const ext = path.extname(relPath).toLowerCase();
      const mime = COMPRESSIBLE_EXT[ext];
      if (!mime) {
        next();
        return;
      }
      const absFile = path.resolve(distPath, relPath);
      if (!absFile.startsWith(distPath) || !fs.existsSync(absFile) || !fs.statSync(absFile).isFile()) {
        next();
        return;
      }
      let cached = gzipCache.get(absFile);
      if (!cached) {
        const raw = fs.readFileSync(absFile);
        cached = { gz: zlib.gzipSync(raw, { level: 6 }), mime };
        gzipCache.set(absFile, cached);
      }
      res.setHeader("Content-Type", cached.mime);
      res.setHeader("Content-Encoding", "gzip");
      res.setHeader("Vary", "Accept-Encoding");
      if (req.path.startsWith("/assets/")) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      } else {
        res.setHeader("Cache-Control", "no-cache");
      }
      res.send(cached.gz);
    });

    app.use(
      express.static(distPath, {
        maxAge: "1y",
        setHeaders(res, filePath) {
          if (!filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      })
    );
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  } else {
    const { createServer } = await import("vite");
    const disableHmr = process.env.DISABLE_HMR === "true";
    const vite = await createServer({
      server: disableHmr
        ? { middlewareMode: true, hmr: false, ws: false }
        : { middlewareMode: true, ws: { server: httpServer } },
      appType: "spa",
    });

    if (disableHmr) {
      app.get("/@vite/client", async (_req, res, next) => {
        try {
          const result = await vite.transformRequest("/@vite/client");
          if (!result) {
            next();
            return;
          }
          const patched = result.code.replace(
            /const transport = normalizeModuleRunnerTransport\(\(\(\) => \{[\s\S]*?\}\)\(\)\);/,
            "const transport = normalizeModuleRunnerTransport({ async connect() {}, async disconnect() {}, send() {} });"
          );
          res.type("application/javascript").send(patched);
        } catch (err) {
          next(err);
        }
      });
    }

    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    const lan = detectLanUrls(PORT);
    console.log(`SmartNote server listening on http://localhost:${PORT}`);
    if (lan.length > 0) {
      console.log(`Local Wi-Fi LAN URL(s): ${lan.join(", ")}`);
    }
    if (process.env.ENABLE_TUNNEL === "true") {
      console.log("[iPad Tunnel] Opening & verifying HTTPS tunnel for iPad installation...");
      void ensureHttpsTunnel(PORT).catch((err) => {
        console.error("[iPad Tunnel] Failed to open HTTPS tunnel:", err);
      });
    }
  });
}

startServer().catch((err) => {
  console.error("Failed to start SmartNote server:", err);
  process.exit(1);
});
