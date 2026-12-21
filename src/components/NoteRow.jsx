import { cx } from '../lib/cx.js';
import { shortDate } from '../lib/format.js';
import Icon from './Icon.jsx';

// One of the small icon buttons that sit on top of a note row.
function NoteAction({ label, icon, onClick, pressed, danger = false }) {
  return (
    <button
      type="button"
      className={cx(
        'note-action size-[26px] min-h-[26px] border-transparent bg-transparent p-1 text-noot-muted hover:bg-noot-accent-wash aria-pressed:text-noot-accent-strong',
        danger
          ? 'danger hover:border-noot-danger hover:text-noot-danger'
          : 'hover:border-noot-border hover:text-noot-text',
      )}
      title={`${label} note`}
      aria-label={`${label} note`}
      aria-pressed={pressed}
      onClick={onClick}
    >
      <Icon name={icon} />
    </button>
  );
}

// The date under a note and the class that colours it: when the note was
// deleted or archived if it sits in one of those lists, otherwise its last edit.
function noteDate(note) {
  if (note.deletedAt) {
    return { className: 'deleted-mark', label: 'Deleted ' + shortDate(note.deletedAt) };
  }
  if (note.archivedAt) {
    return { className: 'archived-mark', label: 'Archived ' + shortDate(note.archivedAt) };
  }
  return { className: '', label: shortDate(note.updatedAt) };
}

// Padding that keeps the text clear of the action buttons, which sit to the
// right on desktop and along the bottom on mobile: none in the trash, three
// when archived, five otherwise.
function actionClearance(note) {
  if (note.deletedAt) return 'pr-3 mobile:pb-2.5';
  return cx('mobile:pb-[39px]', note.archivedAt ? 'pr-[95px]' : 'pr-[151px]');
}

export default function NoteRow({ note, selected, actions, onOpen }) {
  const date = noteDate(note);
  return (
    <li
      className={cx(
        'note-row relative my-[3px] mobile:shrink-0 mobile:basis-[min(190px,64vw)]',
        note.deletedAt && 'is-trashed',
        note.archivedAt && 'is-archived',
      )}
    >
      <button
        type="button"
        className={cx(
          'note-open flex w-full flex-col items-stretch gap-1 rounded-[11px] border py-[11px] pl-3 text-left mobile:min-h-[101px] mobile:px-2.5 mobile:pt-2.5',
          actionClearance(note),
          selected
            ? 'active border-noot-border bg-noot-surface shadow-sm'
            : 'border-transparent bg-transparent hover:bg-noot-soft focus-within:bg-noot-soft',
        )}
        aria-current={selected}
        onClick={() => onOpen(note.id)}
      >
        <span className="note-title block truncate text-[.88rem] font-semibold text-noot-text">
          {note.title || 'Untitled'}
        </span>
        <span className="note-snippet block truncate text-[.76rem] leading-[1.4] text-noot-muted">
          {note.snippet || 'No content yet'}
        </span>
        <span className="note-meta mt-0.5 flex items-center gap-1.5 text-[.69rem] text-noot-muted">
          {note.pinned && !note.deletedAt && (
            <span className="pin-mark">
              <Icon name="pin" />
              Pinned
            </span>
          )}
          <span className={date.className}>{date.label}</span>
          {note.tags.length > 0 && (
            <span className="note-tags">
              {note.tags
                .slice(0, 2)
                .map((tag) => `#${tag}`)
                .join(' ')}
            </span>
          )}
        </span>
      </button>
      {!note.deletedAt && (
        <div className="note-actions absolute top-2.5 right-[9px] z-1 flex gap-0.5 mobile:top-auto mobile:right-[7px] mobile:bottom-[7px]">
          {note.archivedAt ? (
            <>
              <NoteAction
                label="Unarchive"
                icon="archive-arrow-up"
                onClick={() => actions.unarchive(note.id)}
              />
              <NoteAction
                label="Duplicate"
                icon="copy"
                onClick={() => actions.duplicate(note.id)}
              />
              <NoteAction
                label="Delete"
                icon="trash"
                danger
                onClick={() => actions.delete(note.id)}
              />
            </>
          ) : (
            <>
              <NoteAction
                label={note.pinned ? 'Unpin' : 'Pin'}
                icon="pin"
                pressed={note.pinned}
                onClick={() => actions.toggleFlag(note.id, 'pinned')}
              />
              <NoteAction
                label={note.favorite ? 'Unfavourite' : 'Favourite'}
                icon="star"
                pressed={note.favorite}
                onClick={() => actions.toggleFlag(note.id, 'favorite')}
              />
              <NoteAction
                label="Duplicate"
                icon="copy"
                onClick={() => actions.duplicate(note.id)}
              />
              <NoteAction label="Archive" icon="archive" onClick={() => actions.archive(note.id)} />
              <NoteAction
                label="Delete"
                icon="trash"
                danger
                onClick={() => actions.delete(note.id)}
              />
            </>
          )}
        </div>
      )}
    </li>
  );
}
