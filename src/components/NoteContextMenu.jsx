import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import Icon from './Icon.jsx';

function Action({ icon, label, onClick, pressed, danger = false }) {
  return (
    <button
      type="button"
      className={danger ? 'danger' : ''}
      role={pressed === undefined ? 'menuitem' : 'menuitemcheckbox'}
      aria-checked={pressed}
      onClick={onClick}
    >
      <Icon name={icon} />
      {label}
    </button>
  );
}

export default function NoteContextMenu({ note, anchor, actions, onClose }) {
  const menuRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const menu = menuRef.current;
    menu.querySelector('button')?.focus();
    const closeOutside = (event) => {
      if (!menu.contains(event.target) && !anchor.contains(event.target)) closeRef.current(false);
    };
    const closeOnScroll = (event) => {
      if (!(event.target instanceof Node && menu.contains(event.target))) closeRef.current(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    window.addEventListener('scroll', closeOnScroll, true);
    window.addEventListener('resize', closeOnScroll);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
      window.removeEventListener('scroll', closeOnScroll, true);
      window.removeEventListener('resize', closeOnScroll);
    };
  }, [anchor, note.id]);

  const rect = anchor.getBoundingClientRect();
  const width = 208;
  const height = (note.archivedAt ? 3 : 5) * 40 + 12;
  const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
  const below = rect.bottom + 5;
  const top = below + height <= window.innerHeight - 8 ? below : Math.max(8, rect.top - height - 5);
  const run = (action) => {
    onClose(false);
    action();
  };
  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose(true);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...menuRef.current.querySelectorAll('button')];
    const current = buttons.indexOf(document.activeElement);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : (current + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  };

  return createPortal(
    <div
      id="note-context-menu"
      ref={menuRef}
      role="menu"
      aria-label={`Actions for ${note.title || 'Untitled'}`}
      style={{ top, left }}
      onKeyDown={onKeyDown}
    >
      {note.archivedAt ? (
        <Action
          icon="archive-arrow-up"
          label="Unarchive"
          onClick={() => run(() => actions.unarchive(note.id))}
        />
      ) : (
        <>
          <Action
            icon="pin"
            label={note.pinned ? 'Unpin' : 'Pin'}
            pressed={note.pinned}
            onClick={() => run(() => actions.toggleFlag(note.id, 'pinned'))}
          />
          <Action
            icon="star"
            label={note.favorite ? 'Remove favourite' : 'Add to favourites'}
            pressed={note.favorite}
            onClick={() => run(() => actions.toggleFlag(note.id, 'favorite'))}
          />
        </>
      )}
      <Action icon="copy" label="Duplicate" onClick={() => run(() => actions.duplicate(note.id))} />
      {!note.archivedAt && (
        <Action
          icon="archive"
          label="Archive"
          onClick={() => run(() => actions.archive(note.id))}
        />
      )}
      <Action
        icon="trash"
        label="Delete"
        danger
        onClick={() => run(() => actions.delete(note.id))}
      />
    </div>,
    document.body,
  );
}
