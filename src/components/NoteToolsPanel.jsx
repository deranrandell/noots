import { useEffect, useRef, useState } from 'react';
import { cx } from '../lib/cx.js';
import AppTools from './AppTools.jsx';
import Icon from './Icon.jsx';

// The column to the right of the editor: app tools, the note's actions and
// the status line. On mobile it becomes a bar under the editor and the note
// actions collapse into a pop-up menu behind the "Note actions" toggle.
export default function NoteToolsPanel({
  draft,
  focusMode,
  status,
  hasOutline,
  appTools,
  actions,
}) {
  const { onHistory, onOutline, onFavorite, onArchive, onPrint, onCopy, onFocus } = actions;
  const [actionsOpen, setActionsOpen] = useState(false);
  const panelRef = useRef(null);

  // While the mobile menu is open, Escape or a press outside the panel closes it.
  useEffect(() => {
    if (!actionsOpen) return undefined;
    const dismiss = (event) => {
      if (
        event.key === 'Escape' ||
        (event.type === 'pointerdown' && !panelRef.current?.contains(event.target))
      ) {
        setActionsOpen(false);
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', dismiss);
    };
  }, [actionsOpen]);

  const toggleActions = () => setActionsOpen((open) => !open);

  // Choosing any action closes the mobile menu. Runs in the capture phase so
  // it also covers the app tools, and skips the toggle so it can still open.
  const closeActionsOnButtonClick = (event) => {
    if (event.target.closest('button') && !event.target.closest('.mobile-actions-toggle')) {
      setActionsOpen(false);
    }
  };

  return (
    <aside
      ref={panelRef}
      className="note-tools col-start-2 row-start-1 flex w-[148px] min-h-0 flex-col gap-1.5 pt-4 pr-2 pb-2.5 pl-2 mobile:relative mobile:col-start-1 mobile:row-start-2 mobile:w-auto mobile:flex-row mobile:flex-wrap mobile:items-center mobile:justify-between mobile:border-t mobile:border-noot-border mobile:bg-noot-surface mobile:px-[15px] mobile:py-2"
      aria-label="Tools"
      onClickCapture={closeActionsOnButtonClick}
    >
      <AppTools {...appTools} />
      <button
        className="mobile-actions-toggle hidden mobile:inline-flex"
        type="button"
        aria-controls="note-action-menu"
        aria-expanded={actionsOpen}
        onClick={toggleActions}
      >
        <Icon name="menu" />
        Note actions
      </button>
      <div
        id="note-action-menu"
        className={cx(
          'note-actions-group flex shrink-0 flex-col gap-1.5 mobile:absolute mobile:right-3 mobile:bottom-[calc(100%+8px)] mobile:z-20 mobile:max-h-[min(65dvh,440px)] mobile:min-w-[190px] mobile:overflow-y-auto mobile:rounded-xl mobile:border mobile:border-noot-border mobile:bg-noot-surface mobile:p-2.5 mobile:shadow-noot',
          actionsOpen ? 'is-open mobile:flex' : 'mobile:hidden',
        )}
        role="group"
        aria-label="Note actions"
      >
        <div className="section-label">Note</div>
        <button type="button" disabled={Boolean(draft.deletedAt)} onClick={onHistory}>
          <Icon name="rotate-ccw" />
          History
        </button>
        {draft.renderType === 'markdown' && (
          <button type="button" disabled={!hasOutline} onClick={onOutline}>
            <Icon name="list" />
            Contents
          </button>
        )}
        {!draft.deletedAt && (
          <button
            id="favorite-button"
            type="button"
            aria-pressed={Boolean(draft.favorite)}
            onClick={onFavorite}
          >
            <Icon name="star" />
            Favourite
          </button>
        )}
        {!draft.deletedAt && !draft.archivedAt && (
          <button type="button" onClick={onArchive}>
            <Icon name="archive" />
            Archive
          </button>
        )}
        <button type="button" onClick={onPrint}>
          <Icon name="printer" />
          Print
        </button>
        <button type="button" onClick={onCopy}>
          <Icon name="clipboard-copy" />
          Copy
        </button>
        <button id="focus-button" type="button" aria-pressed={focusMode} onClick={onFocus}>
          <Icon name="focus" />
          {focusMode ? 'Exit focus' : 'Focus'}
        </button>
      </div>
      <div className="editor-status flex flex-col items-start gap-1 pt-2 text-left mobile:mt-0 mobile:basis-full mobile:flex-row mobile:flex-wrap mobile:gap-3 mobile:pt-1">
        <span id="status" className={cx('status', status?.error && 'error')} role="status">
          {status?.message}
        </span>
      </div>
    </aside>
  );
}
