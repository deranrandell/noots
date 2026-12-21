import { useCallback, useEffect, useRef, useState } from 'react';
import { createNote, getNote, getNoteOrNull, updateNote } from '../api.js';

// The server copy is the save baseline; the draft is the controlled editor
// value. Refs let an in-flight save see edits made before its response arrives.
export function useNoteSession({ onSaved, onError }) {
  const [note, setNote] = useState(null);
  const [draft, setDraft] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(null);
  const noteRef = useRef(null);
  const draftRef = useRef(null);
  const dirtyRef = useRef(false);
  const conflictRef = useRef(null);
  const versionRef = useRef(0);
  const taskRef = useRef(null);
  const onSavedRef = useRef(onSaved);
  const onErrorRef = useRef(onError);
  onSavedRef.current = onSaved;
  onErrorRef.current = onError;

  const load = useCallback((next) => {
    noteRef.current = next;
    draftRef.current = next;
    dirtyRef.current = false;
    conflictRef.current = null;
    versionRef.current++;
    setNote(next);
    setDraft(next);
    setDirty(false);
    setConflict(null);
  }, []);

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
      return result;
    } finally {
      if (taskRef.current === task) taskRef.current = null;
      setSaving(false);
      if (succeeded && dirtyRef.current && !conflictRef.current && noteRef.current?.id === id) {
        queueMicrotask(() => save().catch((error) => onErrorRef.current?.(error)));
      }
    }
  }, []);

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
      save().catch((error) => onErrorRef.current?.(error));
    }, 750);
    return () => clearTimeout(timer);
  }, [draft, dirty, conflict, save]);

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
