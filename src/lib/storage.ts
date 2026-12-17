import { CitationEntry, PdfDocumentRecord, ResearchNote } from "../types/vault";
import { createSampleResearchPdf, SEED_CITATIONS, SEED_NOTES } from "./seedData";
import { migrateNoteToInlineSketches } from "./paperStyles";

const DB_NAME = "smartnote_local_vault_v1";
const DB_VERSION = 1;
const STORE_NOTES = "notes";
const STORE_CITATIONS = "citations";
const STORE_PDFS = "pdfs";
const STORE_META = "meta";

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NOTES)) {
        db.createObjectStore(STORE_NOTES, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_CITATIONS)) {
        db.createObjectStore(STORE_CITATIONS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_PDFS)) {
        db.createObjectStore(STORE_PDFS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: "key" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function txGetAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

function txGet<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

function txPut<T>(db: IDBDatabase, storeName: string, value: T): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    const req = store.put(value);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function txDelete(db: IDBDatabase, storeName: string, key: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    const req = store.delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export interface LoadedVault {
  notes: ResearchNote[];
  citations: CitationEntry[];
  pdfs: PdfDocumentRecord[];
}

export async function loadLocalVault(): Promise<LoadedVault> {
  const fallbackVault = (): LoadedVault => ({
    notes: SEED_NOTES.map((n) => migrateNoteToInlineSketches(n).note),
    citations: [...SEED_CITATIONS],
    pdfs: [],
  });

  if (typeof indexedDB === "undefined") {
    return fallbackVault();
  }

  let db: IDBDatabase;
  try {
    db = await Promise.race([
      openVaultDb(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("IndexedDB open timed out")), 3000)
      ),
    ]);
  } catch (err) {
    console.warn("IndexedDB unavailable or timed out; using in-memory vault:", err);
    return fallbackVault();
  }

  const seeded = await txGet<{ key: string; value: boolean }>(db, STORE_META, "seeded");

  if (!seeded?.value) {
    for (const n of SEED_NOTES) {
      await txPut(db, STORE_NOTES, n);
    }
    for (const c of SEED_CITATIONS) {
      await txPut(db, STORE_CITATIONS, c);
    }
    await txPut(db, STORE_META, { key: "seeded", value: true });
    try {
      const samplePdf = await createSampleResearchPdf();
      await txPut(db, STORE_PDFS, samplePdf);
    } catch {
      // Sample PDF is optional
    }
  }

  const [rawNotes, citations, rawPdfs] = await Promise.all([
    txGetAll<ResearchNote>(db, STORE_NOTES),
    txGetAll<CitationEntry>(db, STORE_CITATIONS),
    txGetAll<PdfDocumentRecord>(db, STORE_PDFS),
  ]);

  const pdfs: PdfDocumentRecord[] = rawPdfs
    .filter((p) => Boolean(p && p.id && p.data))
    .map((p) => ({
      ...p,
      annotations: Array.isArray(p.annotations) ? p.annotations : [],
    }));

  const notes: ResearchNote[] = [];
  for (const n of rawNotes) {
    const { note: migratedNote, migrated } = migrateNoteToInlineSketches(n);
    notes.push(migratedNote);
    if (migrated) {
      await txPut(db, STORE_NOTES, migratedNote);
    }
  }

  notes.sort((a, b) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });
  citations.sort((a, b) => b.createdAt - a.createdAt);
  pdfs.sort((a, b) => b.updatedAt - a.updatedAt);

  return { notes, citations, pdfs };
}

export async function saveNoteToVault(note: ResearchNote): Promise<void> {
  const db = await openVaultDb();
  await txPut(db, STORE_NOTES, note);
}

export async function deleteNoteFromVault(noteId: string): Promise<void> {
  const db = await openVaultDb();
  await txDelete(db, STORE_NOTES, noteId);
}

export async function saveCitationToVault(citation: CitationEntry): Promise<void> {
  const db = await openVaultDb();
  await txPut(db, STORE_CITATIONS, citation);
}

export async function deleteCitationFromVault(citationId: string): Promise<void> {
  const db = await openVaultDb();
  await txDelete(db, STORE_CITATIONS, citationId);
}

export async function savePdfToVault(pdf: PdfDocumentRecord): Promise<void> {
  try {
    const db = await Promise.race([
      openVaultDb(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("IndexedDB open timed out")), 4000)
      ),
    ]);
    await txPut(db, STORE_PDFS, pdf);
  } catch (err) {
    console.warn("Could not persist PDF to IndexedDB (continuing in memory):", err);
  }
}

export async function deletePdfFromVault(pdfId: string): Promise<void> {
  const db = await openVaultDb();
  await txDelete(db, STORE_PDFS, pdfId);
}
