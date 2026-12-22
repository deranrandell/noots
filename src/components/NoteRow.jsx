import { useMemo } from 'react';
import { cx } from '../lib/cx.js';
import { shortDate } from '../lib/format.js';
import { sidebarPreviewHtml } from '../lib/sidebar-preview.js';
import Icon from './Icon.jsx';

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

export default function NoteRow({ note, selected, menuOpen, onMore, onOpen }) {
  const date = noteDate(note);
  const preview = useMemo(
    () => sidebarPreviewHtml(note.previewSource ?? note.snippet, note.renderType, note.title),
    [note.previewSource, note.snippet, note.renderType, note.title],
  );
  return (
    <li
      className={cx(
        'note-row relative my-[3px] mobile:shrink-0 mobile:basis-[min(190px,64vw)]',
        note.deletedAt && 'is-trashed',
      )}
    >
      <button
        type="button"
        className={cx(
          'note-open flex w-full flex-col items-stretch gap-1 rounded-[11px] border py-[11px] pl-3 text-left mobile:min-h-[101px] mobile:px-2.5 mobile:pt-2.5',
          note.deletedAt ? 'pr-3' : 'pr-[46px]',
          selected
            ? 'active border-noot-border bg-noot-surface shadow-sm'
            : 'border-transparent bg-transparent hover:bg-noot-soft focus-within:bg-noot-soft',
        )}
        aria-current={selected}
        onClick={() => onOpen(note.id)}
      >
        <span
          className="note-title block truncate text-[.88rem] font-semibold text-noot-text"
          title={note.title || 'Untitled'}
        >
          {note.title || 'Untitled'}
        </span>
        <span
          className="note-snippet line-clamp-2 text-[.76rem] leading-[1.4] text-noot-muted mobile:line-clamp-1"
          dangerouslySetInnerHTML={{ __html: preview || 'No content yet' }}
        />
        <span className="note-meta mt-0.5 flex items-center gap-1.5 text-[.69rem] text-noot-muted">
          {note.pinned && !note.deletedAt && (
            <span className="pin-mark">
              <Icon name="pin" />
              <span className="sr-only">Pinned</span>
            </span>
          )}
          {note.favorite && !note.deletedAt && (
            <span className="favorite-mark">
              <Icon name="star" />
              <span className="sr-only">Favourite</span>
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
        <button
          type="button"
          className="note-more absolute top-2.5 right-[9px] z-1 grid size-[29px] place-items-center border-transparent bg-transparent p-1 text-noot-muted"
          aria-label={`Actions for ${note.title || 'Untitled'}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? 'note-context-menu' : undefined}
          title="Note actions"
          onClick={(event) => onMore(note.id, event.currentTarget)}
        >
          <Icon name="ellipsis" />
        </button>
      )}
    </li>
  );
}
