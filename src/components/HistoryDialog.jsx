import { useEffect, useState } from 'react';
import { getNoteHistory, keepNoteVersion, restoreNoteVersion, unkeepNoteVersion } from '../api.js';
import { cx } from '../lib/cx.js';
import { dateLabel, plural } from '../lib/format.js';
import DialogIntro from './DialogIntro.jsx';
import Icon from './Icon.jsx';
import KeepVersionDialog from './KeepVersionDialog.jsx';
import Modal from './Modal.jsx';

const DAY_MS = 86400000;
// Mirrors HISTORY_RETENTION_DAYS in store.js, which is server code and cannot
// be imported here. Change both together, along with the intro text below.
const HISTORY_RETENTION_DAYS = 7;

// When an unkept version will be dropped, e.g. "Removed in 3 days". Kept
// versions never expire, so they get no label.
function expiryLabel(revision) {
  if (revision.kept || !revision.savedAt) return '';
  const expiresAt = Date.parse(revision.savedAt) + HISTORY_RETENTION_DAYS * DAY_MS;
  const days = Math.ceil((expiresAt - Date.now()) / DAY_MS);
  return days <= 0 ? 'Removed soon' : `Removed in ${plural(days, 'day')}`;
}

const preview = (body) => body.replace(/\s+/g, ' ').trim().slice(0, 150);

export default function HistoryDialog({ open, noteId, onClose, onRestore, onError, onToast }) {
  const [history, setHistory] = useState([]);
  // The version being named in KeepVersionDialog, and the name typed so far.
  const [naming, setNaming] = useState(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open || !noteId) return;
    let active = true;
    getNoteHistory(noteId)
      .then((items) => {
        if (active) setHistory(items);
      })
      .catch(onError);
    return () => {
      active = false;
    };
  }, [open, noteId, onError]);

  // Every action changes the list, so reload it afterwards and keep the
  // buttons disabled until that is done.
  const runThenReload = async (action) => {
    setBusy(true);
    try {
      await action();
      setHistory(await getNoteHistory(noteId));
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
    }
  };
  const restore = (revision) =>
    runThenReload(async () => {
      const note = await restoreNoteVersion(noteId, revision.id);
      await onRestore(note);
      onClose();
      onToast('Earlier version restored');
    });
  const unkeep = (revision) =>
    runThenReload(async () => {
      await unkeepNoteVersion(noteId, revision.id);
      onToast('Version is no longer kept');
    });

  const askForName = (revision, suggestion = '') => {
    setNaming(revision);
    setName(suggestion);
  };
  const stopNaming = () => setNaming(null);
  const toggleKept = (revision) => {
    if (revision.kept) unkeep(revision);
    else askForName(revision);
  };
  const saveName = () => {
    const revision = naming;
    if (!revision || !name.trim()) return;
    stopNaming();
    runThenReload(async () => {
      await keepNoteVersion(noteId, revision.id, name.trim());
      onToast(revision.kept ? 'Version renamed' : 'Version kept');
    });
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="History"
        eyebrow="THIS NOTE"
        className="history-dialog"
      >
        <DialogIntro>
          Past versions stay for seven days. Keep a version to save it for longer.
        </DialogIntro>
        <div id="history-list">
          {history.length ? (
            history.map((revision) => {
              const expires = expiryLabel(revision);
              return (
                <div key={revision.id} className={cx('history-entry', revision.kept && 'is-kept')}>
                  <div>
                    {revision.kept && (
                      <span className="kept-mark">
                        <Icon name="bookmark" />
                        {revision.name || 'Kept version'}
                      </span>
                    )}
                    <strong>{revision.title || 'Untitled'}</strong>
                    <small>
                      {dateLabel(revision.createdAt)}
                      {expires && ` · ${expires}`}
                    </small>
                    <p>{preview(revision.body) || 'No content'}</p>
                  </div>
                  <div className="history-actions flex shrink-0 flex-wrap justify-end gap-1.5">
                    <button type="button" disabled={busy} onClick={() => restore(revision)}>
                      Restore
                    </button>
                    <button type="button" disabled={busy} onClick={() => toggleKept(revision)}>
                      {revision.kept ? "Don't keep" : 'Keep'}
                    </button>
                    {revision.kept && (
                      <button
                        type="button"
                        className="icon-button border-transparent bg-transparent hover:bg-noot-accent-wash"
                        title="Rename kept version"
                        disabled={busy}
                        onClick={() => askForName(revision, revision.name || '')}
                      >
                        <Icon name="pencil" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          ) : (
            <p className="history-empty p-4 text-[.82rem] leading-[1.5] text-noot-muted">
              Earlier versions will appear here as you edit and save this note.
            </p>
          )}
        </div>
      </Modal>
      <KeepVersionDialog
        revision={naming}
        name={name}
        onNameChange={setName}
        onSave={saveName}
        onCancel={stopNaming}
      />
    </>
  );
}
