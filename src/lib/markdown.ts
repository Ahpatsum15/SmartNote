import { BacklinkMatch, CitationEntry, ResearchNote } from "../types/vault";

export function extractWikiLinks(content: string): string[] {
  const matches = new Set<string>();
  const regex = /\[\[([^[\]|]+)(?:\|[^[\]]+)?\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    const target = match[1].trim();
    if (target) matches.add(target);
  }
  return Array.from(matches);
}

export function extractCitationKeys(content: string): string[] {
  const matches = new Set<string>();
  const regex = /\[@([a-zA-Z0-9_:-]+)(?:,\s*[^\]]+)?\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    matches.add(match[1].trim());
  }
  return Array.from(matches);
}

export function extractInlineTags(content: string): string[] {
  const matches = new Set<string>();
  const regex = /(?:^|\s)#([a-zA-Z][a-zA-Z0-9_-]{1,30})/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    matches.add(match[1].toLowerCase());
  }
  return Array.from(matches);
}

export function computeBacklinks(
  targetNote: ResearchNote,
  allNotes: ResearchNote[]
): BacklinkMatch[] {
  const targetTitleLower = targetNote.title.trim().toLowerCase();
  if (!targetTitleLower) return [];

  const results: BacklinkMatch[] = [];

  for (const note of allNotes) {
    if (note.id === targetNote.id) continue;

    const sketchOcr = Object.values(note.sketches ?? {})
      .map((s) => s.ocrText ?? "")
      .filter(Boolean)
      .join("\n");
    const combinedText = [note.content, note.ocrText, sketchOcr].filter(Boolean).join("\n");
    const links = extractWikiLinks(combinedText);
    const hasExplicitLink = links.some((l) => l.toLowerCase() === targetTitleLower);

    if (hasExplicitLink) {
      const lines = combinedText.split("\n");
      const matchingLine =
        lines.find((line) =>
          line.toLowerCase().includes(`[[${targetTitleLower}`)
        ) ?? combinedText.slice(0, 140);

      results.push({
        sourceNoteId: note.id,
        sourceTitle: note.title,
        sourceFolder: note.folder,
        contextSnippet: matchingLine.trim().slice(0, 180),
        isUnlinkedMention: false,
      });
      continue;
    }

    // Check unlinked mention if title is >= 4 chars
    if (targetTitleLower.length >= 4) {
      const idx = combinedText.toLowerCase().indexOf(targetTitleLower);
      if (idx !== -1) {
        const start = Math.max(0, idx - 45);
        const end = Math.min(combinedText.length, idx + targetTitleLower.length + 75);
        results.push({
          sourceNoteId: note.id,
          sourceTitle: note.title,
          sourceFolder: note.folder,
          contextSnippet: combinedText.slice(start, end).replace(/\n+/g, " ").trim(),
          isUnlinkedMention: true,
        });
      }
    }
  }

  return results;
}

export function formatCitation(
  entry: CitationEntry,
  style: "apa" | "ieee" | "chicago" | "bibtex"
): string {
  const authors = entry.authors.length > 0 ? entry.authors : ["Unknown Author"];

  if (style === "bibtex") {
    const authorStr = authors.join(" and ");
    return [
      `@article{${entry.citeKey},`,
      `  title={${entry.title}},`,
      `  author={${authorStr}},`,
      `  journal={${entry.venue}},`,
      `  year={${entry.year}}${entry.doi ? "," : ""}`,
      entry.doi ? `  doi={${entry.doi}}` : "",
      `}`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  if (style === "ieee") {
    const authorList = authors.slice(0, 3).join(", ") + (authors.length > 3 ? " et al." : "");
    return `${authorList}, "${entry.title}," ${entry.venue}, ${entry.year}.${
      entry.doi ? ` doi: ${entry.doi}.` : ""
    }`;
  }

  if (style === "chicago") {
    const authorList = authors.slice(0, 3).join(", ") + (authors.length > 3 ? ", et al." : "");
    return `${authorList}. "${entry.title}." ${entry.venue} (${entry.year}).${
      entry.doi ? ` https://doi.org/${entry.doi}.` : ""
    }`;
  }

  // APA default
  const authorList = authors.slice(0, 3).join(", ") + (authors.length > 3 ? ", et al." : "");
  return `${authorList} (${entry.year}). ${entry.title}. ${entry.venue}.${
    entry.doi ? ` https://doi.org/${entry.doi}` : ""
  }`;
}

export function parseBibtexEntries(raw: string): Omit<CitationEntry, "id" | "createdAt">[] {
  const entries: Omit<CitationEntry, "id" | "createdAt">[] = [];
  const blocks = raw.split(/@(?=[a-zA-Z]+\s*\{)/).filter((b) => b.trim().length > 0);

  for (const block of blocks) {
    const headerMatch = block.match(/^[a-zA-Z]+\s*\{\s*([^,\s]+)\s*,/);
    if (!headerMatch) continue;
    const citeKey = headerMatch[1].trim();

    const extractField = (name: string): string => {
      const re = new RegExp(`${name}\\s*=\\s*(?:\\{([\\s\\S]*?)\\}|"([\\s\\S]*?)")`, "i");
      const m = block.match(re);
      return (m?.[1] ?? m?.[2] ?? "").replace(/\s+/g, " ").trim();
    };

    const title = extractField("title") || "Untitled Reference";
    const authorRaw = extractField("author");
    const authors = authorRaw
      ? authorRaw.split(/\s+and\s+/i).map((a) => a.trim()).filter(Boolean)
      : ["Unknown Author"];
    const yearNum = parseInt(extractField("year"), 10) || new Date().getFullYear();
    const venue = extractField("journal") || extractField("booktitle") || "Preprint";
    const doi = extractField("doi") || undefined;
    const url = extractField("url") || undefined;
    const abstract = extractField("abstract") || undefined;

    entries.push({
      citeKey,
      title,
      authors,
      year: yearNum,
      venue,
      doi,
      url,
      abstract,
      tags: ["imported"],
    });
  }

  return entries;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

export function noteToObsidianMarkdown(
  note: ResearchNote,
  citations: CitationEntry[]
): string {
  const usedKeys = extractCitationKeys(note.content);
  const matchedCitations = citations.filter((c) => usedKeys.includes(c.citeKey));

  const frontmatter = [
    "---",
    `title: "${note.title.replace(/"/g, '\\"')}"`,
    `folder: "${note.folder}"`,
    `template: ${note.paperTemplate}`,
    `tags: [${note.tags.join(", ")}]`,
    `updated: ${new Date(note.updatedAt).toISOString()}`,
    "---",
    "",
  ].join("\n");

  const cleanedBody = note.content
    .split("\n")
    .map((line) => {
      const m = line.trim().match(/^!\[sketch\]\(ink:([a-zA-Z0-9_-]+)\)$/);
      if (!m) return line;
      const sk = note.sketches?.[m[1]];
      if (sk?.ocrText?.trim()) {
        return `> **[Handwritten Sketch Transcript]**\n> ${sk.ocrText.trim().replace(/\n/g, "\n> ")}`;
      }
      return sk && sk.strokes.length > 0
        ? `> *[Inline Apple Pencil Sketch — ${sk.strokes.length} strokes]*`
        : "";
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const ocrSection =
    note.ocrText && !cleanedBody.includes(note.ocrText.trim())
      ? `\n\n## Handwritten OCR Transcript\n\n${note.ocrText}\n`
      : "";

  const bibSection =
    matchedCitations.length > 0
      ? `\n\n## References\n\n${matchedCitations
          .map((c) => `- [@${c.citeKey}] ${formatCitation(c, "apa")}`)
          .join("\n")}\n`
      : "";

  return `${frontmatter}# ${note.title}\n\n${cleanedBody}${ocrSection}${bibSection}`;
}

export function computeNoteTextHash(note: ResearchNote): string {
  const sketchOcr = Object.values(note.sketches ?? {})
    .map((s) => s.ocrText ?? "")
    .join("|");
  const payload = `${note.title}|${note.content}|${note.ocrText}|${sketchOcr}`;
  let hash = 0;
  for (let i = 0; i < payload.length; i++) {
    hash = (hash * 31 + payload.charCodeAt(i)) | 0;
  }
  return String(hash);
}
