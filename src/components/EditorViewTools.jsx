import { PAGE_FORMAT_OPTIONS } from '../lib/page-format.js';
import Icon from './Icon.jsx';

const VIEW_OPTIONS = [
  { name: 'write', label: 'Raw' },
  { name: 'split', label: 'Split' },
  { name: 'preview', label: 'Preview' },
];

// Render type, this note's page format, editor view and lock. A locked note is
// always shown as a preview, so the view switch is left out.
export default function EditorViewTools({
  renderType,
  view,
  pageFormat,
  locked,
  deleted,
  onRenderType,
  onView,
  onPageFormat,
  onLock,
}) {
  const readOnly = deleted || locked;
  return (
    <div className="view-tools flex w-full max-w-full flex-wrap items-center gap-1.5 tiny:grid tiny:grid-cols-[minmax(0,1fr)_auto]">
      <label className="render-type-field inline-flex items-center gap-[5px] whitespace-nowrap text-[.75rem] text-noot-muted">
        <span className="render-type-caption">Render</span>
        <select
          value={renderType}
          disabled={readOnly}
          aria-label="Render this note as"
          onChange={(event) => onRenderType(event.target.value)}
        >
          <option value="markdown">Markdown</option>
          <option value="latex">LaTeX</option>
        </select>
      </label>
      <label className="page-format-field inline-flex items-center gap-[5px] whitespace-nowrap text-[.75rem] text-noot-muted">
        <span>Page</span>
        <select
          value={pageFormat}
          aria-label="Page format for this note"
          onChange={(event) => onPageFormat(event.target.value)}
        >
          {PAGE_FORMAT_OPTIONS.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {!locked && (
        <div
          className="view-switch mb-0 inline-flex self-start gap-0.5 rounded-[9px] border border-noot-border bg-noot-soft p-[3px]"
          role="group"
          aria-label="Editor view"
        >
          {VIEW_OPTIONS.map(({ name, label }) => (
            <button
              key={name}
              type="button"
              aria-pressed={view === name}
              onClick={() => onView(name)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      <button
        id="lock-button"
        type="button"
        aria-pressed={locked}
        title={locked ? 'Unlock this note' : 'Lock this note'}
        disabled={deleted}
        onClick={onLock}
      >
        <Icon name={locked ? 'lock' : 'lock-open'} />
      </button>
    </div>
  );
}
