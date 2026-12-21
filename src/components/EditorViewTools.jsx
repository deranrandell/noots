import Icon from './Icon.jsx';

const VIEW_OPTIONS = [
  { name: 'write', label: 'Raw' },
  { name: 'split', label: 'Split' },
  { name: 'preview', label: 'Preview' },
];

// The row under the formatting toolbar: how the note renders (Markdown or
// LaTeX), which panes are shown, and the lock. A locked note is always shown
// as a preview, so the view switch is left out. A trashed note can be neither
// re-typed nor locked.
export default function EditorViewTools({
  renderType,
  view,
  locked,
  deleted,
  onRenderType,
  onView,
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
