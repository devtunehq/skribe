import type { DocumentState } from "./types";

// One writer per page. Never let an acknowledgement in another tab erase
// this page's unsaved text. Keep only the Markdown, not chat or settings.
const writer = globalThis.crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
const prefix = "skribe:unsaved:v1:";

export function draftKey(document: DocumentState) {
  // Internal drafts can share an id across different Skribe data directories.
  return prefix + (document.fileInfo?.markdownPath ?? document.id) + "\n";
}

export function rememberDraft(document: DocumentState, markdown: string) {
  try {
    localStorage.setItem(draftKey(document) + writer, markdown);
    return true;
  } catch {
    // A full or disabled browser store must never block the real save.
    return false;
  }
}

export function forgetDraft(document: DocumentState) {
  try {
    localStorage.removeItem(draftKey(document) + writer);
  } catch {
    // The file save is independent of browser storage.
  }
}

export type RecoveryCopy = { key: string; markdown: string };

export function discardCopy(copy: RecoveryCopy) {
  try {
    if (localStorage.getItem(copy.key) === copy.markdown) localStorage.removeItem(copy.key);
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
      const markdown = localStorage.getItem(name);
      if (markdown === null) continue;
      if (markdown === saved) {
        // The browser may have closed after the file write but before its response.
        discardCopy({ key: name, markdown });
      } else {
        copies.push({ key: name, markdown });
      }
    }
  } catch {
    // Private browsing or a storage policy can deny access.
  }
  return copies;
}
