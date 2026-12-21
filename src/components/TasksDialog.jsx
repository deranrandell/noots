import { useEffect, useState } from 'react';
import { getNote, listTasks, updateNote } from '../api.js';
import { plural } from '../lib/format.js';
import { toggleTask } from '../lib/markdown.js';
import DialogIntro from './DialogIntro.jsx';
import Modal from './Modal.jsx';

// A task is identified by its note and its position among that note's tasks.
const isSameTask = (a, b) => a.noteId === b.noteId && a.index === b.index;

// Tasks arrive as one flat list; the dialog shows them under their note, in
// the order each note first appears.
function groupByNote(tasks) {
  const groups = new Map();
  for (const task of tasks) {
    if (!groups.has(task.noteId)) {
      groups.set(task.noteId, { noteId: task.noteId, title: task.noteTitle, tasks: [] });
    }
    groups.get(task.noteId).tasks.push(task);
  }
  return [...groups.values()];
}

export default function TasksDialog({
  open,
  currentId,
  draft,
  onEdit,
  onOpenNote,
  onRefresh,
  onError,
  onToast,
  flush,
  onClose,
}) {
  const [tasks, setTasks] = useState([]);
  const [showDone, setShowDone] = useState(false);
  // The task being saved, as "noteId:index"; every checkbox waits while it is set.
  const [busy, setBusy] = useState('');
  useEffect(() => {
    if (!open) return;
    let active = true;
    flush()
      .then(() => listTasks())
      .then((items) => {
        if (active) setTasks(items);
      })
      .catch(onError);
    return () => {
      active = false;
    };
  }, [open, flush, onError]);

  // The open note is edited through its draft so unsaved typing is not lost;
  // any other note is loaded, changed and saved directly.
  const changeTask = async (task) => {
    setBusy(`${task.noteId}:${task.index}`);
    try {
      if (task.noteId === currentId) {
        onEdit({ body: toggleTask(draft.body, task.index) });
      } else {
        const note = await getNote(task.noteId);
        await updateNote(task.noteId, { body: toggleTask(note.body, task.index) }, note.revision);
        await onRefresh();
      }
      setTasks((items) =>
        items.map((item) => (isSameTask(item, task) ? { ...item, checked: !item.checked } : item)),
      );
    } catch (error) {
      if (error.status === 409) {
        setTasks(await listTasks());
        onToast('That note changed elsewhere, so the list was reloaded', true);
      } else onError(error);
    } finally {
      setBusy('');
    }
  };
  const openNote = (noteId) => {
    onClose();
    onOpenNote(noteId);
  };

  const groups = groupByNote(tasks.filter((task) => showDone || !task.checked));
  const openCount = tasks.filter((task) => !task.checked).length;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Tasks"
      eyebrow="ACROSS YOUR NOTES"
      className="tasks-dialog"
    >
      <DialogIntro as="div" className="tasks-intro flex items-center justify-between gap-3">
        <span>{openCount ? plural(openCount, 'open task') : 'Nothing left to do.'}</span>
        <label className="tasks-toggle inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap text-[.78rem] text-noot-text">
          <input
            type="checkbox"
            checked={showDone}
            onChange={(event) => setShowDone(event.target.checked)}
          />
          Show completed
        </label>
      </DialogIntro>
      <div id="tasks-list">
        {groups.length ? (
          groups.map((group) => (
            <section
              className="task-group mt-2.5 rounded-[9px] border border-noot-border px-2.5 pt-2 pb-2.5"
              key={group.noteId}
            >
              <button
                type="button"
                className="task-note mb-0.5 w-full justify-start border-0 bg-transparent px-1.5 py-0.5 text-left text-[.84rem] font-bold hover:bg-noot-accent-wash hover:text-noot-accent-strong"
                onClick={() => openNote(group.noteId)}
              >
                {group.title || 'Untitled'}
              </button>
              <ul>
                {group.tasks.map((task) => (
                  <li key={task.index} className={task.checked ? 'done' : ''}>
                    <label>
                      <input
                        type="checkbox"
                        checked={task.checked}
                        disabled={Boolean(busy)}
                        onChange={() => changeTask(task)}
                      />
                      <span>{task.text || 'Untitled task'}</span>
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          ))
        ) : (
          <p className="tasks-empty mt-2.5 text-[.82rem] leading-[1.5] text-noot-muted">
            {tasks.length
              ? 'All done. Tick “Show completed” to see finished tasks.'
              : 'Add a checklist with “- [ ]” to any note and it will show up here.'}
          </p>
        )}
      </div>
    </Modal>
  );
}
