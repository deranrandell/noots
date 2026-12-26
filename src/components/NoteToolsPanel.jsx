import { cx } from '../lib/cx.js';
import AppTools from './AppTools.jsx';
import Icon from './Icon.jsx';

// App and note tools share one compact icon rail. On small screens the rail
// becomes a horizontally scrollable strip so every action remains available.
export default function NoteToolsPanel({
  draft,
  focusMode,
  status,
  hasOutline,
  appTools,
  actions,
}) {
  const { onHistory, onOutline, onFavorite, onArchive, onPrint, onCopy, onFocus } = actions;

  return (
    <aside
      className="note-tools col-start-2 row-start-1 flex min-h-0 flex-col gap-1.5 mobile:relative mobile:col-start-1 mobile:row-start-2 mobile:w-auto mobile:flex-row mobile:flex-wrap mobile:items-center mobile:border-t mobile:border-noot-border mobile:bg-noot-surface"
      aria-label="Tools"
    >
      <div className="note-tool-strip">
        <AppTools {...appTools} />
        <div className="note-actions-group" role="group" aria-label="Note actions">
          {!draft.deletedAt && (
            <button
              id="favorite-button"
              type="button"
              aria-label={draft.favorite ? 'Remove from favourites' : 'Add to favourites'}
              title={draft.favorite ? 'Remove from favourites' : 'Add to favourites'}
              aria-pressed={Boolean(draft.favorite)}
              onClick={onFavorite}
            >
              <Icon name="star" />
            </button>
          )}
          {!draft.deletedAt && (
            <button
              id="history-button"
              type="button"
              aria-label="History"
              title="History"
              onClick={onHistory}
            >
              <Icon name="rotate-ccw" />
            </button>
          )}
          {draft.renderType === 'markdown' && hasOutline && (
            <button type="button" aria-label="Contents" title="Contents" onClick={onOutline}>
              <Icon name="list" />
            </button>
          )}
          {!draft.deletedAt && !draft.archivedAt && (
            <button type="button" aria-label="Archive" title="Archive" onClick={onArchive}>
              <Icon name="archive" />
            </button>
          )}
          <button type="button" aria-label="Print" title="Print" onClick={onPrint}>
            <Icon name="printer" />
          </button>
          <button type="button" aria-label="Copy" title="Copy" onClick={onCopy}>
            <Icon name="clipboard-copy" />
          </button>
          <button
            id="focus-button"
            type="button"
            aria-label={focusMode ? 'Exit focus' : 'Focus'}
            title={focusMode ? 'Exit focus' : 'Focus'}
            aria-pressed={focusMode}
            onClick={onFocus}
          >
            <Icon name="focus" />
          </button>
        </div>
      </div>
      <div className="editor-status flex flex-col items-start gap-1 pt-2 text-left">
        <span id="status" className={cx('status', status?.error && 'error')} role="status">
          {status?.message}
        </span>
      </div>
    </aside>
  );
}
