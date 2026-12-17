import { useEffect, useRef, useState } from "react";
import { ModalDialogShell } from "./ModalDialogShell";
import { discardCopy, recoveryCopies, type RecoveryCopy } from "./draftRecovery";

export function DraftRecoveryDialog({ storageKey, saved, onRestore }: {
  storageKey: string;
  saved: string;
  onRestore: (copy: RecoveryCopy, original: string) => boolean;
}) {
  // Compare against the file we opened, even if another tab updates it later.
  const original = useRef(saved);
  const [copies, setCopies] = useState<RecoveryCopy[]>([]);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let closed = false;
    void recoveryCopies(storageKey, original.current).then((found) => {
      if (!closed) setCopies(found);
    });
    return () => { closed = true; };
  }, [storageKey]);

  const copy = copies[0];
  if (!copy) return null;
  const later = () => setCopies([]);
  function download() {
    const url = URL.createObjectURL(new Blob([copy.markdown], { type: "text/markdown" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "recovered-draft.md";
    link.click();
    URL.revokeObjectURL(url);
  }
  function discard() {
    if (!window.confirm("Delete this browser copy? The saved file will stay unchanged.")) return;
    if (!discardCopy(copy)) return setMessage("Could not remove the browser copy.");
    setMessage("");
    setCopies((previous) => previous.slice(1));
  }
  function restore() {
    if (onRestore(copy, original.current)) later();
    else setMessage("The draft changed while this copy was open. Download the copy to keep both versions.");
  }
  return (
    <ModalDialogShell className="settings-backdrop" labelledBy="recovery-title" onCancel={later}>
      <section className="settings-dialog recovery-dialog">
        <header className="settings-dialog-header">
          <div>
            <span>
              Draft recovery{copies.length > 1 ? ` · ${copies.length} copies` : ""}
              {copies.length > 1 && copy.savedAt ? ` · ${new Date(copy.savedAt).toLocaleString()}` : ""}
            </span>
            <h2 id="recovery-title">Unsaved browser copy</h2>
          </div>
          <button type="button" className="ghost-button small" onClick={later}>Later</button>
        </header>
        <p>This copy differs from the file. Restoring replaces the current text and saves a new revision.
          Download a separate copy to keep both.</p>
        <textarea readOnly aria-label="Unsaved Markdown" rows={8} value={copy.markdown} placeholder="Empty document" />
        {message && <p role="alert">{message}</p>}
        <footer className="settings-dialog-actions">
          <button type="button" className="ghost-button small" onClick={discard}>Discard</button>
          <button type="button" className="secondary-button small" onClick={download}>Download copy</button>
          <button type="button" className="primary-button small" onClick={restore}>Restore draft</button>
        </footer>
      </section>
    </ModalDialogShell>
  );
}
