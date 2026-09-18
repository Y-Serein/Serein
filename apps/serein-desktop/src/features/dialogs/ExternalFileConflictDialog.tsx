import { useEffect, useState } from "react";
import { Button } from "../../shared/ui";

type ConflictDialogLabels = {
  title: string;
  message: string;
  missing: string;
  compare: string;
  hideCompare: string;
  overwrite: string;
  overwriteHint: string;
  saveAs: string;
  revert: string;
  revertHint: string;
  retry: string;
  cancel: string;
  localVersion: string;
  diskVersion: string;
};

type ExternalFileConflictDialogProps = {
  conflictKey: string;
  filePath: string;
  localContent: string;
  diskContent: string | null;
  diskError: string | null;
  busy: boolean;
  actionError: string | null;
  labels: ConflictDialogLabels;
  onOverwrite: () => void;
  onSaveAs: () => void;
  onRevert: () => void;
  onRetry: () => void;
  onCancel: () => void;
};

export function ExternalFileConflictDialog({
  conflictKey,
  filePath,
  localContent,
  diskContent,
  diskError,
  busy,
  actionError,
  labels,
  onOverwrite,
  onSaveAs,
  onRevert,
  onRetry,
  onCancel,
}: ExternalFileConflictDialogProps) {
  const [comparing, setComparing] = useState(false);

  useEffect(() => {
    setComparing(false);
  }, [conflictKey]);

  return (
    <div className="app-dialog-backdrop external-conflict-backdrop" role="presentation">
      <section
        className={`app-dialog external-conflict-dialog${comparing ? " comparing" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={labels.title}
      >
        <div className="app-dialog-header external-conflict-header">
          <div>
            <h2>{labels.title}</h2>
            <span title={filePath}>{filePath}</span>
          </div>
        </div>
        <p className="app-dialog-message">{labels.message}</p>
        {diskError ? <p className="external-conflict-error">{labels.missing}<br />{diskError}</p> : null}
        {actionError ? <p className="external-conflict-error">{actionError}</p> : null}
        {comparing && diskContent !== null ? (
          <div className="external-conflict-compare">
            <label>
              <span>{labels.localVersion}</span>
              <textarea readOnly spellCheck={false} value={localContent} />
            </label>
            <label>
              <span>{labels.diskVersion}</span>
              <textarea readOnly spellCheck={false} value={diskContent} />
            </label>
          </div>
        ) : null}
        <div className="external-conflict-hints">
          <span>{labels.overwriteHint}</span>
          {diskContent !== null ? <span>{labels.revertHint}</span> : null}
        </div>
        <div className="app-dialog-actions external-conflict-actions">
          <Button variant="soft" disabled={busy} onClick={onCancel}>{labels.cancel}</Button>
          <Button variant="soft" disabled={busy} onClick={onRetry}>{labels.retry}</Button>
          <Button
            variant="soft"
            disabled={busy || diskContent === null}
            onClick={() => setComparing((value) => !value)}
          >
            {comparing ? labels.hideCompare : labels.compare}
          </Button>
          <Button variant="soft" disabled={busy} onClick={onSaveAs}>{labels.saveAs}</Button>
          <Button variant="danger" disabled={busy || diskContent === null} onClick={onRevert}>{labels.revert}</Button>
          <Button variant="primary" disabled={busy} onClick={onOverwrite}>{labels.overwrite}</Button>
        </div>
      </section>
    </div>
  );
}
