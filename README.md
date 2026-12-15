# SmartNote

**SmartNote** is a local-first tactile research notebook and native iPadOS knowledge studio built for Apple Pencil and academic workflows. Inspired by **Bear**, Markdown prose, LaTeX math, and expandable inline Apple Pencil sketch canvases coexist sequentially on the same customizable paper sheet—never floating or colliding one on top of the other.

## Key Highlights

- **Native iPadOS App + Standalone PWA (`ios/` + Capacitor 9)**
  - Ready-to-run Xcode project (`npm run ios`) with a custom Swift `UIPencilInteraction` plugin (`SmartNotePencilPlugin.swift`) supporting **Apple Pencil Double-Tap**, **Apple Pencil Pro Squeeze**, low-latency WKWebView touch delivery, ProMotion 120Hz, and native iPadOS Share Sheet (*Save to Files, AirDrop, Zotero*).
  - See [IPAD_INSTALL.md](./IPAD_INSTALL.md) for step-by-step iPad installation.
- **Bear-Style Unified Paper Sheet (Markdown + Inline Pencil Sketches)**
  - Markdown blocks (headings, `$...$` & `$$...$$` KaTeX math, interactive `- [ ]` tasks, code fences, tables, `[[wiki-links]]`, `[@citations]`, `#tags`) and **expandable inline Apple Pencil sketch blocks** flow together sequentially on the same Grid, Dotted, Lined, Cornell, or Blank paper sheet.
  - Tap any paragraph to edit in-place with live math preview and an iPad virtual-keyboard **LaTeX Math Symbol Ribbon**; tap **+ Sketch** (or type `/sketch`, or tap the bottom of the paper with Apple Pencil) to sketch diagrams or derivations right between paragraphs.
- **Zero-Lag 240Hz Apple Pencil Ink Engine & Gestures**
  - Dual-layer DPR canvas (`static` cached `Path2D` layer + `desynchronized` wet-ink layer) reading 240Hz `getCoalescedEvents()` and `getPredictedEvents()` via `perfect-freehand` with zero React re-renders during strokes.
  - Full gesture suite: **Double-Tap**, **Pencil Pro Squeeze floating palette**, **Hover nib preview**, **Draw & Hold (~0.4s) geometric shape snapping**, **Scratch-Out to erase**, **2-Finger Tap Undo / 3-Finger Tap Redo**, **Lasso select/move/recolor/duplicate/→LaTeX**, and **Auto Palm Rejection**.
- **Researcher iPad Workflow Enhancements**
  - **Split PDF Companion Reader**: Open a research PDF side-by-side next to your Bear note on iPad landscape; dragging a highlight automatically extracts the underlying PDF text and lets you 1-tap **Quote → Note** (`> "Excerpt…" [@citeKey, p. 4]`).
  - **1-Tap Ink → LaTeX OCR**: Convert an inline sketch (or just a lassoed derivation) into clean Markdown and LaTeX equations directly below the sketch—works standalone on iPad with an on-device Gemini API key.
  - **Direct DOI & arXiv Lookup**: Paste any arXiv ID (`2305.14314`) or DOI (`10.1038/...`) in Citations to resolve metadata directly on iPad via arXiv / Crossref APIs.

## Tech Stack

- **Frontend:** React 19, TypeScript, Tailwind CSS v4, KaTeX, `pdfjs-dist`, `jspdf`, `qrcode`, `lucide-react`
- **Backend:** Express (`server.ts`) + Vite middleware, `@google/genai` (`gemini-4-hydrogen`, `gemini-embedding-2`)
- **Storage:** Local-first browser `IndexedDB` (`smartnote_local_vault_v1`) + `localStorage`

## Getting Started

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Configure environment variables**

   Copy `.env.example` and set your Gemini API key:

   ```bash
   GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
   ```

3. **Run the development server**

   ```bash
   npm run dev
   ```

   Open `http://localhost:3000` in your browser or scan the QR code under **Open on iPad / Install** to launch on an iPad.

4. **Build and run for production**

   ```bash
   npm run build
   npm start
   ```

## Scripts

- `npm run dev` — Starts Express + Vite dev server on port `3000`
- `npm run build` — Builds the production frontend bundle into `dist/`
- `npm run ios:sync` — Builds `dist/` and syncs assets + Swift plugins into `ios/`
- `npm run ios` — Builds, syncs, and opens `ios/App/App.xcodeproj` in Xcode
- `npm start` — Runs `server.ts` in production mode
- `npm run lint` — Type-checks with `tsc --noEmit`
