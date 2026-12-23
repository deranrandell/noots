import { useCallback, useEffect, useRef, useState } from 'react';
import { createNote, getNote, getNoteOrNull, updateNote } from '../api.js';
import { isRetryable, retryDelay } from '../lib/save-status.js';

const browserOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

// fetch's own message ("Failed to fetch") does not say what happened to the edits.
const UNREACHABLE =
  "Couldn't reach the server. Your edits are kept in this window and will be saved when it is back.";
const explained = (error) => (error instanceof TypeError ? new Error(UNREACHABLE) : error);

// The server copy is the save baseline; the draft is the controlled editor
// value. Refs let an in-flight save see edits made before its response arrives.
//
// A failed save is kept in `failure` until a save succeeds or another note
// loads: { retryAt, offline }. Failures worth retrying are tried again after
// 2s, 4s, 8s and so on (at most 30s), and at once when the connection comes
// back or the window regains focus. Only the first failure in a row is reported.
export function useNoteSession({ onSaved, onError }) {
  const [note, setNote] = useState(null);
  const [draft, setDraft] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(null);
  const [failure, setFailure] = useState(null);
  const [online, setOnline] = useState(() => !browserOffline());
  const noteRef = useRef(null);
  const draftRef = useRef(null);
  const dirtyRef = useRef(false);
  const conflictRef = useRef(null);
  const versionRef = useRef(0);
  const taskRef = useRef(null);
  const failuresRef = useRef(0);
  const onSavedRef = useRef(onSaved);
  const onErrorRef = useRef(onError);
  onSavedRef.current = onSaved;
  onErrorRef.current = onError;

  const clearFailure = useCallback(() => {
    failuresRef.current = 0;
    setFailure(null);
  }, []);

  const recordFailure = useCallback((error) => {
    failuresRef.current++;
    const retryable = isRetryable(error);
    const offline = retryable && browserOffline();
    setFailure({
      retryAt: retryable && !offline ? Date.now() + retryDelay(failuresRef.current) : null,
      offline,
    });
  }, []);

  // For saves nobody is waiting on: automatic and retried ones.
  const reportFailure = useCallback((error) => {
    if (failuresRef.current <= 1) onErrorRef.current?.(explained(error));
  }, []);

  const load = useCallback(
    (next) => {
      noteRef.current = next;
      draftRef.current = next;
      dirtyRef.current = false;
      conflictRef.current = null;
      versionRef.current++;
      setNote(next);
      setDraft(next);
      setDirty(false);
      setConflict(null);
      clearFailure();
    },
    [clearFailure],
  );

  const edit = useCallback((patch) => {
    if (!draftRef.current) return;
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    dirtyRef.current = true;
    versionRef.current++;
    setDraft(next);
    setDirty(true);
  }, []);

  const save = useCallback(async () => {
    if (taskRef.current) return taskRef.current;
    if (!dirtyRef.current || !draftRef.current || conflictRef.current) return false;
    const current = draftRef.current;
    const id = current.id;
    const version = versionRef.current;
    const baseline = noteRef.current?.revision;
    const payload = {
      title: current.title,
      body: current.body,
      tags: current.tags,
      renderType: current.renderType,
    };
    const task = (async () => {
      try {
        const saved = await updateNote(id, payload, baseline);
        if (noteRef.current?.id !== id) return true;
        noteRef.current = saved;
        setNote(saved);
        if (versionRef.current === version) {
          draftRef.current = saved;
          dirtyRef.current = false;
          setDraft(saved);
          setDirty(false);
        }
        onSavedRef.current?.();
        return true;
      } catch (error) {
        if (error.status === 409 && noteRef.current?.id === id) {
          conflictRef.current = error.data.note;
          setConflict(error.data.note);
          return false;
        }
        throw error;
      }
    })();
    taskRef.current = task;
    setSaving(true);
    let succeeded = false;
    try {
      const result = await task;
      succeeded = result === true;
      if (succeeded && noteRef.current?.id === id) clearFailure();
      return result;
    } catch (error) {
      if (noteRef.current?.id === id) recordFailure(error);
      throw explained(error);
    } finally {
      if (taskRef.current === task) taskRef.current = null;
      setSaving(false);
      if (succeeded && dirtyRef.current && !conflictRef.current && noteRef.current?.id === id) {
        queueMicrotask(() => save().catch(reportFailure));
      }
    }
  }, [clearFailure, recordFailure, reportFailure]);

  const flush = useCallback(async () => {
    while (dirtyRef.current || taskRef.current) {
      if (conflictRef.current) throw new Error('Resolve the note conflict before continuing');
      const result = await save();
      if (result === false && conflictRef.current)
        throw new Error('Resolve the note conflict before continuing');
    }
  }, [save]);

  const open = useCallback(
    async (id) => {
      if (id === noteRef.current?.id) return;
      await flush();
      load(await getNote(id));
    },
    [flush, load],
  );

  const create = useCallback(
    async (renderType = 'markdown', title = '') => {
      await flush();
      const next = await createNote({ title, renderType });
      load(next);
      onSavedRef.current?.();
      return next;
    },
    [flush, load],
  );

  const keepMine = useCallback(async () => {
    const theirs = conflictRef.current;
    if (!theirs || !noteRef.current) return;
    noteRef.current = { ...noteRef.current, revision: theirs.revision };
    setNote(noteRef.current);
    conflictRef.current = null;
    setConflict(null);
    await flush();
  }, [flush]);

  const reloadTheirs = useCallback(() => {
    if (conflictRef.current) load(conflictRef.current);
  }, [load]);

  const sync = useCallback(async () => {
    if (dirtyRef.current || taskRef.current || conflictRef.current || !noteRef.current) return;
    const id = noteRef.current.id;
    const fresh = await getNoteOrNull(id);
    if (
      noteRef.current?.id === id &&
      !dirtyRef.current &&
      !taskRef.current &&
      (!fresh || fresh.revision !== noteRef.current.revision)
    )
      load(fresh);
  }, [load]);

  useEffect(() => {
    if (!dirty || conflict) return undefined;
    const timer = setTimeout(() => {
      save().catch(reportFailure);
    }, 750);
    return () => clearTimeout(timer);
  }, [draft, dirty, conflict, save, reportFailure]);

  // The next automatic try after a failure that retrying can fix.
  useEffect(() => {
    if (!failure || failure.retryAt == null || conflict) return undefined;
    const timer = setTimeout(
      () => save().catch(reportFailure),
      Math.max(0, failure.retryAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [failure, conflict, save, reportFailure]);

  // Try again at once when the connection or the user comes back.
  useEffect(() => {
    const retryNow = () => {
      if (failuresRef.current && dirtyRef.current && !conflictRef.current)
        save().catch(reportFailure);
    };
    const connected = () => {
      setOnline(true);
      retryNow();
    };
    const disconnected = () => setOnline(false);
    window.addEventListener('online', connected);
    window.addEventListener('offline', disconnected);
    window.addEventListener('focus', retryNow);
    return () => {
      window.removeEventListener('online', connected);
      window.removeEventListener('offline', disconnected);
      window.removeEventListener('focus', retryNow);
    };
  }, [save, reportFailure]);

  // "Retry now": the caller reports the outcome.
  const retry = useCallback(() => save(), [save]);

  useEffect(() => {
    if (!dirty && !saving) return undefined;
    const warn = (event) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, saving]);

  return {
    note,
    draft,
    dirty,
    saving,
    conflict,
    failure,
    online,
    retry,
    load,
    edit,
    save,
    flush,
    open,
    create,
    keepMine,
    reloadTheirs,
    sync,
  };
}
