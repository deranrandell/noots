import { useState } from 'react';
import { cx } from '../lib/cx.js';
import { clientKind, searchHint } from '../lib/shortcuts.js';
import Icon from './Icon.jsx';
import NoteContextMenu from './NoteContextMenu.jsx';
import NoteRow from './NoteRow.jsx';
import SidebarFilters from './SidebarFilters.jsx';

// What the list says when it has nothing to show, by view.
const EMPTY_LIST_MESSAGES = {
  all: 'No notes yet. Create one to begin.',
  favorites: 'No favourite notes yet.',
  archived: 'No archived notes yet.',
  trash: 'The trash is empty.',
};

function emptyListMessage(view, query) {
  if (query) return 'No notes match this search.';
  return EMPTY_LIST_MESSAGES[view] ?? EMPTY_LIST_MESSAGES.all;
}

export default function Sidebar({
  notes,
  tags,
  query,
  onQuery,
  view,
  onView,
  selectedTags,
  onToggleTag,
  selectedId,
  onOpen,
  actions,
  onNew,
  onTasks,
  onEmptyTrash,
  searchRef,
  mobileBrowseOpen,
  onToggleMobileBrowse,
}) {
  const [actionNoteId, setActionNoteId] = useState(null);
  const [menuAnchor, setMenuAnchor] = useState(null);
  const actionNote = notes.find((note) => note.id === actionNoteId) ?? null;
  const closeMenu = (restoreFocus = false) => {
    if (restoreFocus) menuAnchor?.focus();
    setActionNoteId(null);
    setMenuAnchor(null);
  };
  const toggleMenu = (id, anchor) => {
    if (actionNoteId === id) closeMenu();
    else {
      setActionNoteId(id);
      setMenuAnchor(anchor);
    }
  };
  // The favourites, archive and trash buttons switch back to the main list when pressed again.
  const toggleView = (name) => onView(view === name ? 'all' : name);
  return (
    <nav
      className={cx(
        'sidebar flex min-w-0 shrink-0 basis-[310px] flex-col border-r border-noot-border bg-noot-sidebar mobile:max-h-[46vh] mobile:w-full mobile:basis-auto mobile:overflow-y-auto mobile:border-r-0 mobile:border-b',
        !mobileBrowseOpen && 'is-mobile-collapsed',
      )}
      aria-label="Notes"
    >
      <header className="sidebar-header flex items-center justify-between gap-3 px-[19px] pt-[23px] pb-[19px] mobile:px-4 mobile:py-3">
        <div className="brand flex items-center gap-2.5">
          <span
            className="brand-mark grid size-[33px] place-items-center rounded-[10px] bg-noot-accent-strong font-bold text-noot-on-accent"
            aria-hidden="true"
          >
            n.
          </span>
          <div>
            <h1>noots</h1>
            <small>Your private notes</small>
          </div>
        </div>
        <div className="sidebar-actions flex flex-col items-end gap-1.5 mobile:flex-row mobile:items-center">
          <button
            className="mobile-browse-toggle hidden mobile:inline-flex"
            type="button"
            aria-controls="sidebar-contents"
            aria-expanded={mobileBrowseOpen}
            onClick={onToggleMobileBrowse}
          >
            <Icon name="menu" />
            Notes
          </button>
          <button id="new-note" className="primary" type="button" onClick={onNew}>
            <Icon name="plus" />
            New
          </button>
        </div>
      </header>
      <div
        id="sidebar-contents"
        className={cx(
          'sidebar-contents flex min-h-0 flex-1 flex-col',
          !mobileBrowseOpen && 'mobile:hidden',
        )}
      >
        <div className="sidebar-search relative mx-4 mb-4 mobile:mb-[9px]">
          <label className="sr-only" htmlFor="search">
            Search notes
          </label>
          <Icon name="search" className="search-icon" />
          <input
            id="search"
            className="block h-[42px] w-full rounded-[10px] border border-noot-border bg-noot-surface pr-[46px] pl-9 text-[.86rem] text-noot-text outline-none focus:border-noot-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-noot-accent"
            ref={searchRef}
            type="search"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            placeholder="Search all notes"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <kbd>{searchHint(clientKind(navigator))}</kbd>
        </div>
        <SidebarFilters
          tags={tags}
          view={view}
          onView={onView}
          onToggleView={toggleView}
          selectedTags={selectedTags}
          onToggleTag={onToggleTag}
        />
        <div className="list-heading mx-[21px] mt-1 mb-2.5 flex items-center justify-between text-[.69rem] font-bold tracking-[.1em] text-noot-muted uppercase mobile:mb-[5px]">
          <span>Notes</span>
          <span className="list-heading-tools flex items-center gap-2">
            {view === 'trash' && !!notes.length && !query && (
              <button id="empty-trash" type="button" onClick={onEmptyTrash}>
                Empty trash
              </button>
            )}
            <small id="note-count">{notes.length}</small>
          </span>
        </div>
        <ul
          id="note-list"
          className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3 mobile:flex mobile:min-h-[75px] mobile:gap-[5px] mobile:overflow-x-auto mobile:overflow-y-hidden mobile:pb-[7px]"
        >
          {notes.length ? (
            notes.map((note) => (
              <NoteRow
                key={note.id}
                note={note}
                selected={note.id === selectedId}
                menuOpen={note.id === actionNoteId}
                onMore={toggleMenu}
                onOpen={onOpen}
              />
            ))
          ) : (
            <li className="list-empty mx-3 my-[22px] text-center text-[.82rem] leading-[1.5] text-noot-muted">
              {emptyListMessage(view, query)}
            </li>
          )}
        </ul>
        <div
          className="list-views grid grid-cols-3 gap-1 border-t border-noot-border px-[15px] py-2.5 mobile:sticky mobile:bottom-0 mobile:shrink-0 mobile:bg-noot-sidebar mobile:px-3 mobile:py-1.5"
          role="group"
          aria-label="Other lists"
        >
          <button
            type="button"
            aria-pressed={view === 'archived'}
            onClick={() => toggleView('archived')}
          >
            <Icon name="archive" />
            Archived
          </button>
          <button
            id="trash-view"
            type="button"
            aria-pressed={view === 'trash'}
            onClick={() => toggleView('trash')}
          >
            <Icon name="trash" />
            Trash
          </button>
          <button type="button" onClick={onTasks}>
            <Icon name="list-todo" />
            Tasks
          </button>
        </div>
      </div>
      {actionNote && menuAnchor && (
        <NoteContextMenu
          note={actionNote}
          anchor={menuAnchor}
          actions={actions}
          onClose={closeMenu}
        />
      )}
    </nav>
  );
}
