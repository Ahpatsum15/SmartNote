# SmartNote

**SmartNote** is a local-first tactile research notebook and knowledge studio built for iPad (Apple Pencil & touch) and desktop workflows. It pairs customizable digital paper and handwriting OCR with Obsidian-style Markdown, LaTeX math rendering, bi-directional linking, a force-directed knowledge graph, PDF annotation, citation management, and semantic search.

## Features

- **Customizable Paper Canvas (iPad & Apple Pencil Ready)**
  - Paper layouts: **Grid**, **Dotted**, **Lined** (with optional margin rule), **Cornell Notes**, and **Blank**.
  - Surface tints (**Cream**, **White**, **Slate**, **Dark**) and adjustable grid/rule spacing (**Compact**, **Medium**, **Wide**).
  - Pressure-sensitive fountain pen, technical fineliner, highlighter, stroke eraser, undo/redo, and **Pencil Only (Palm Rejection)** mode so fingers scroll while Apple Pencil writes.
- **Handwriting OCR & Indexing**
  - Converts handwritten notes, sketches, and equations on the paper canvas into searchable Markdown transcripts and indexed keywords/equations via `/api/ocr` (`gemini-4-hydrogen`).
- **Local-First Obsidian Markdown & LaTeX Math**
  - Stored locally in browser `IndexedDB` with `.md` import and Obsidian-compatible `.md` export (YAML frontmatter, `[[wiki-links]]`, `[@citations]`, and OCR transcripts).
  - Instant `[[Wiki-Link]]` and `[@Citation]` autocomplete, automatic **Linked References (Backlinks)** and **Unlinked Mentions** detection.
  - Inline (`$...$`) and block (`$$...$$`) LaTeX math rendering via **KaTeX**, with a live equation preview strip while editing.
- **Interactive Knowledge Graph**
  - Force-directed graph visualizing notes, uncreated wiki-links, and cited papers with drag, pan, zoom, search filtering, and a node inspector.
- **PDF Annotation Studio**
  - Render local PDF papers via `pdfjs-dist`, highlight regions, pin margin notes, draw Apple Pencil margin ink, and extract annotations into a linked research note.
- **Citation Management**
  - Import/export `.bib` (BibTeX), parse raw citations/DOIs via `/api/citation-parse`, copy formatted citations (**APA**, **IEEE**, **Chicago**, **BibTeX**), and insert `[@citeKey]` references directly into notes.
- **Semantic & Keyword Search**
  - Rank notes and handwritten OCR transcripts by conceptual similarity using `gemini-embedding-2` (`/api/embed`) with local vector caching and cited research synthesis (`/api/semantic-qa`).
- **PDF Extraction & iPad PWA**
  - Export notes (including paper layout, handwritten ink strokes, Markdown prose, OCR transcript, and bibliography) to `.pdf` via `jspdf`.
  - Installable standalone Progressive Web App (`vite-plugin-pwa`) with offline caching, iPad Safari **Add to Home Screen** support, and a scannable QR code modal.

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
- `npm start` — Runs `server.ts` in production mode
- `npm run lint` — Type-checks with `tsc --noEmit`
