import type { DocumentState } from "./types";

// One writer per page. Never let an acknowledgement in another tab erase
// this page's unsaved text. Keep only the Markdown, not chat or settings.
const writer = "journal:" + (globalThis.crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`);
const prefix = "skribe:unsaved:v1:";

export function draftKey(document: DocumentState) {
  // Internal drafts can share an id across different Skribe data directories.
  return prefix + (document.fileInfo?.markdownPath ?? document.id) + "\n";
}

// A checkpoint is self-contained. A second, atomic record replaces a
// single interval in that checkpoint, never a chain of dependent changes.
// Both records carry the generation so interrupted compaction is safe.
type EditWindow = { source: { markdown: string }; start: number; tail: number };
let checkpoint: (EditWindow & { key: string; generation: number }) | undefined;
let generation = 0;

function patchKey(key: string) {
  return "skribe:patch:" + key;
}

export function rememberDraft(document: DocumentState, text: string, edit?: EditWindow) {
  const key = draftKey(document) + writer;
  const savedAt = Date.now();
  try {
    if (edit && checkpoint?.key === key && edit.source === checkpoint.source &&
        edit.start <= checkpoint.start && edit.tail <= checkpoint.tail) {
      const { start, tail } = edit;
      localStorage.setItem(patchKey(key), JSON.stringify({ generation: checkpoint.generation, savedAt, start, tail, text }));
    } else {
      const markdown = edit
        ? edit.source.markdown.slice(0, edit.start) + text + edit.source.markdown.slice(edit.source.markdown.length - edit.tail)
        : text;
      generation++;
      localStorage.setItem(key, JSON.stringify({ generation, savedAt, markdown }));
      checkpoint = edit && { ...edit, key, generation };
      localStorage.removeItem(patchKey(key));
    }
    return true;
  } catch {
    // A full or disabled browser store must never block the real save.
    return false;
  }
}

export function forgetDraft(document: DocumentState) {
  const key = draftKey(document) + writer;
  checkpoint = undefined;
  try {
    localStorage.removeItem(key);
    localStorage.removeItem(patchKey(key));
  } catch {
    // The file save is independent of browser storage.
  }
}

export type RecoveryCopy = { key: string; markdown: string; savedAt: number; raw: string; patch: string | null };

function readCopy(key: string, journal: boolean): RecoveryCopy | null {
  const raw = localStorage.getItem(key);
  if (raw === null) return null;
  const patch = localStorage.getItem(patchKey(key));
  if (!journal) return { key, markdown: raw, raw, patch, savedAt: 0 };
  const base = JSON.parse(raw);
  let { markdown, savedAt } = base;
  const delta = patch && JSON.parse(patch);
  if (delta && delta.generation === base.generation) {
    markdown = markdown.slice(0, delta.start) + delta.text + markdown.slice(markdown.length - delta.tail);
    savedAt = delta.savedAt;
  }
  return { key, markdown, raw, patch, savedAt };
}

export function discardCopy(copy: RecoveryCopy) {
  try {
    if (localStorage.getItem(copy.key) !== copy.raw || localStorage.getItem(patchKey(copy.key)) !== copy.patch) return false;
    localStorage.removeItem(copy.key);
    localStorage.removeItem(patchKey(copy.key));
    return true;
  } catch {
    return false;
  }
}

export function markWriterActive() {
  let release: () => void;
  const active = new Promise<void>((resolve) => { release = resolve; });
  // A reload or crash releases the lock. Browsers without Web Locks may
  // also offer a copy from another open tab. Never apply a copy silently.
  void navigator.locks?.request(prefix + writer, () => active).catch(() => {});
  return () => release();
}

export async function recoveryCopies(key: string, saved: string) {
  const copies: RecoveryCopy[] = [];
  try {
    const locks = await navigator.locks?.query().catch(() => undefined);
    const active = new Set(locks?.held?.map((lock) => lock.name));
    for (const name of Object.keys(localStorage)) {
      if (!name.startsWith(key)) continue;
      const owner = name.slice(key.length);
      if (owner === writer || active.has(prefix + owner)) continue;
      let copy;
      try {
        copy = readCopy(name, owner.startsWith("journal:"));
      } catch {
        // Keep unreadable records intact and still offer the other copies.
        continue;
      }
      if (!copy) continue;
      if (copy.markdown === saved) {
        // The browser may have closed after the file write but before its response.
        discardCopy(copy);
      } else {
        copies.push(copy);
      }
    }
  } catch {
    // Private browsing or a storage policy can deny access.
  }
  return copies.sort((a, b) => b.savedAt - a.savedAt);
}
