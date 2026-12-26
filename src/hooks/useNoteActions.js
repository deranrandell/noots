import { useCallback, useRef, useState } from 'react';
import {
  archiveNote,
  createNote as createNoteRequest,
  emptyTrash as emptyTrashRequest,
  findNoteByTitle,
  getNote,
  purgeNote,
  recoverNote,
  trashNote,
  unarchiveNote,
  updateNote,
  uploadImage,
} from '../api.js';
import { copyFormattedNote } from '../lib/clipboard.js';
import { imageFiles, plural } from '../lib/format.js';
import { getSetting, removeSetting, setSetting } from '../lib/preferences.js';

// A note's read-only lock is a per-browser preference, not part of the note.
const lockKey = (id) => `noot-lock:${id}`;
const isNoteLocked = (id) => getSetting(lockKey(id)) === '1';

const defaultRenderType = () =>
  getSetting('noot-default-render-type', 'markdown') === 'latex' ? 'latex' : 'markdown';

const uploadProgress = (index, total) =>
  total > 1 ? `Uploading image ${index + 1} of ${total}…` : 'Uploading image…';

// The file name without its extension or square brackets, which would break the Markdown.
const imageAltText = (file) =>
  file.name
    .replace(/\.[^.]+$/, '')
    .replace(/[[\]]/g, '')
    .trim() || 'image';

const imageMarkup = (renderType, alt, url) =>
  renderType === 'latex' ? `$$\\includegraphics[height=10em]{${url}}$$` : `![${alt}](${url})`;

// Everything the user can do to a note from the sidebar, the editor or a
// shortcut, plus the lock state those actions keep in step with the open note.
// `session` is useNoteSession's result and `list` is useNoteList's.
//
// Actions that replace or reload the open note save its pending edits first
// (`flush`), because loading the server's copy discards the draft. Failures
// are reported through `runWithErrorHandling`, so callers never need to catch.
// `confirm` asks before anything permanent and resolves to true or false.
export function useNoteActions({
  session,
  list,
  notify,
  confirm,
  runWithErrorHandling,
  setStatus,
  exitFocusMode,
  previewRef,
}) {
  const { draft, load, flush, open, create } = session;
  const { notes, view, resetFilters, refreshAll } = list;
  const currentId = draft?.id || null;
  const currentIdRef = useRef(currentId);
  currentIdRef.current = currentId;
  const [locked, setLocked] = useState(false);

  // Wraps an action so that calling it reports any failure instead of throwing.
  const guarded =
    (action) =>
    (...args) =>
      runWithErrorHandling(() => action(...args));

  // Show `next` (or nothing) in the editor without asking the server again.
  const loadNote = useCallback(
    (next) => {
      load(next);
      setLocked(Boolean(next && isNoteLocked(next.id)));
      if (!next) exitFocusMode();
    },
    [load, exitFocusMode],
  );
  const openWithLockState = async (id) => {
    await open(id);
    setLocked(isNoteLocked(id));
  };
  // After changing a note that may not be the open one.
  const showChangedNote = async (id, next) => {
    if (id === currentId) loadNote(next);
    await refreshAll();
  };

  // Opening and creating

  const openNote = guarded(openWithLockState);

  const createNote = guarded(async () => {
    await create(defaultRenderType());
    setLocked(false);
    resetFilters();
    await refreshAll();
  });

  const duplicate = guarded(async (id) => {
    await flush();
    const source = await getNote(id);
    const next = await createNoteRequest({
      title: source.title ? `${source.title} (copy)` : 'Untitled copy',
      body: source.body,
      renderType: source.renderType,
      tags: source.tags,
    });
    loadNote(next);
    resetFilters();
    await refreshAll();
    notify('Note duplicated');
  });

  // Follow a [[wiki link]], creating the note it names if there is none yet.
  const wikiLink = guarded(async (title) => {
    await flush();
    let target = await findNoteByTitle(title);
    if (!target) {
      target = await createNoteRequest({ title });
      await refreshAll();
    }
    await openWithLockState(target.id);
  });

  // Favourite, archive and trash

  const toggleFlag = guarded(async (id, key) => {
    if (id === currentId) await flush();
    const source = await getNote(id);
    const next = await updateNote(id, { [key]: !source[key] }, source.revision);
    await showChangedNote(id, next);
  });

  const archive = guarded(async (id = currentId) => {
    await flush();
    const next = await archiveNote(id);
    await showChangedNote(id, next);
    notify('Note archived', false, { label: 'Undo', onClick: () => unarchive(id) });
  });

  const unarchive = guarded(async (id = currentId) => {
    await flush();
    const next = await unarchiveNote(id);
    await showChangedNote(id, next);
    notify('Note moved back to your notes');
  });

  const remove = guarded(async (id) => {
    await flush();
    await trashNote(id);
    if (id === currentId) loadNote(null);
    await refreshAll();
    notify('Moved to trash', false, { label: 'Undo', onClick: () => recover(id) });
  });

  const recover = guarded(async (id = currentId) => {
    await flush();
    const next = await recoverNote(id);
    loadNote(next);
    if (view === 'trash') resetFilters();
    await refreshAll();
    notify(next.archivedAt ? 'Note restored to the archive' : 'Note restored');
  });

  const purge = guarded(async () => {
    if (!currentId) return;
    const confirmed = await confirm({
      title: 'Delete this note for good?',
      message: `“${draft.title || 'Untitled'}” and its saved versions will be deleted permanently. This can’t be undone.`,
      confirmLabel: 'Delete forever',
    });
    // The open note may have changed while the dialog was up.
    if (!confirmed || currentIdRef.current !== currentId) return;
    await purgeNote(currentId);
    loadNote(null);
    await refreshAll();
    notify('Note deleted for good');
  });

  const emptyTrash = guarded(async () => {
    // The button only shows in the unfiltered trash list, so the list is the trash.
    const count = view === 'trash' ? notes.length : 0;
    const confirmed = await confirm({
      title: 'Empty the trash?',
      message: `${count ? plural(count, 'note') : 'Every note in the trash'} and ${count === 1 ? 'its' : 'their'} saved versions will be deleted permanently. This can’t be undone.`,
      confirmLabel: 'Empty trash',
    });
    if (!confirmed) return;
    const result = await emptyTrashRequest();
    if (draft?.deletedAt) loadNote(null);
    await refreshAll();
    notify(`Deleted ${plural(result.purged, 'note')} for good`);
  });

  // Working in the open note

  const upload = guarded(async (files, insertText) => {
    const images = imageFiles(files);
    if (!images.length) {
      notify('Only PNG, JPEG, GIF and WebP images can be added', true);
      return;
    }
    const uploadNoteId = currentId;
    for (const [index, file] of images.entries()) {
      setStatus({ message: uploadProgress(index, images.length), error: false });
      const saved = await uploadImage(file);
      const alt = imageAltText(file);
      if (currentIdRef.current !== uploadNoteId) {
        notify('Image uploaded, but the note changed before it could be inserted', true);
        break;
      }
      insertText(imageMarkup(draft.renderType, alt, saved.url));
    }
    setStatus({ message: '', error: false });
  });

  const copy = guarded(async () => {
    const missing = await copyFormattedNote(draft, previewRef.current);
    notify(
      missing
        ? `Copied, but ${plural(missing, 'image is', 'images are')} missing and shown as a placeholder`
        : 'Formatted note copied',
      Boolean(missing),
    );
  });

  const toggleLock = guarded(async () => {
    if (!locked) await flush();
    if (locked) removeSetting(lockKey(currentId));
    else setSetting(lockKey(currentId), '1');
    setLocked(!locked);
  });

  return {
    locked,
    loadNote,
    openNote,
    createNote,
    duplicate,
    wikiLink,
    toggleFlag,
    archive,
    unarchive,
    remove,
    recover,
    purge,
    emptyTrash,
    upload,
    copy,
    toggleLock,
  };
}
