import { useEffect, useMemo, useRef, useState } from 'react';
import { cx } from '../lib/cx.js';
import { extractOutline, toggleTask } from '../lib/markdown.js';
import { imageFiles } from '../lib/format.js';
import { formatEditor } from '../lib/editor-format.js';
import { noteStats } from '../lib/note-stats.js';
import { getSetting, setSetting } from '../lib/preferences.js';
import { pageFormatOrDefault } from '../lib/page-format.js';
import { saveLabel } from '../lib/save-status.js';
import BacklinksPanel from './BacklinksPanel.jsx';
import EditorViewTools from './EditorViewTools.jsx';
import FormattingToolbar from './FormattingToolbar.jsx';
import NoteBanners from './NoteBanners.jsx';
import NoteToolsPanel from './NoteToolsPanel.jsx';
import OutlineDialog from './OutlineDialog.jsx';
import Preview from './Preview.jsx';
import TagInput from './TagInput.jsx';

const MARKDOWN_PLACEHOLDER = 'Start writing… Markdown is welcome.';
const LATEX_PLACEHOLDER = 'Write prose with $inline$ math, or put \\frac{a}{b} on its own line.';

// The current time, ticking each second while a retry countdown is shown.
function useCountdownClock(failure) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (failure?.retryAt == null) return undefined;
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [failure]);
  return now;
}

export default function Editor({
  draft,
  note,
  dirty,
  saving,
  conflict,
  failure,
  online,
  onRetry,
  onEdit,
  onSave,
  onKeepMine,
  onReloadTheirs,
  locked,
  onLock,
  tags,
  titles,
  backlinks,
  onOpenNote,
  onWikiLink,
  onUpload,
  onToast,
  onHistory,
  onFavorite,
  onArchive,
  onUnarchive,
  onRecover,
  onPurge,
  onPrint,
  onCopy,
  onFocus,
  focusMode,
  onTheme,
  onSettings,
  onProfile,
  profileOpen,
  onHelp,
  theme,
  status,
  previewRef,
}) {
  const readOnly = Boolean(draft.deletedAt) || locked;
  const isLatex = draft.renderType === 'latex';
  const spellCheckEnabled = getSetting('noot-spellcheck', 'true') !== 'false';
  const autoCorrectEnabled = getSetting('noot-autocorrect', 'true') !== 'false';
  const [view, setView] = useState('write');
  const [pageSelection, setPageSelection] = useState({ noteId: null, value: 'default' });
  const pageFormat =
    pageSelection.noteId === draft.id
      ? pageSelection.value
      : pageFormatOrDefault(getSetting(`noot-page-format:${draft.id}`, 'default'));
  const [outlineOpen, setOutlineOpen] = useState(false);
  const bodyRef = useRef(null);
  const fileRef = useRef(null);
  const now = useCountdownClock(failure);
  const notSaved = Boolean(failure && dirty && !saving && !draft.deletedAt);

  // Each note remembers its own view; a locked note is always a preview.
  useEffect(() => {
    setView(
      locked ? 'preview' : getSetting(`noot-view:${draft.id}`, getSetting('noot-view', 'write')),
    );
  }, [draft.id, locked]);

  const outline = useMemo(
    () => (draft.renderType === 'markdown' ? extractOutline(draft.body) : []),
    [draft.body, draft.renderType],
  );

  const changeView = (next) => {
    setView(next);
    setSetting('noot-view', next);
    setSetting(`noot-view:${draft.id}`, next);
  };

  const changePageFormat = (next) => {
    const value = pageFormatOrDefault(next);
    setPageSelection({ noteId: draft.id, value });
    setSetting(`noot-page-format:${draft.id}`, value);
  };

  const applyText = (next, start, end) => {
    onEdit({ body: next });
    if (typeof start === 'number')
      requestAnimationFrame(() => {
        bodyRef.current?.focus();
        bodyRef.current?.setSelectionRange(start, end ?? start);
      });
  };

  // Toolbar and upload edits change the source text, so a note shown only as
  // a preview switches to the textarea for the result to be visible.
  const showSourceText = () => {
    if (view === 'preview') changeView('write');
  };

  // Where such an edit lands: the textarea's selection, or the end of the text
  // when the textarea is hidden (preview) or has not mounted.
  const editTarget = () => {
    const inPreview = view === 'preview';
    const input = bodyRef.current;
    const value = input?.value ?? draft.body;
    return {
      value,
      start: inPreview ? value.length : (input?.selectionStart ?? value.length),
      end: inPreview ? value.length : (input?.selectionEnd ?? value.length),
    };
  };

  const insertText = (text) => {
    showSourceText();
    const { value, start, end } = editTarget();
    applyText(value.slice(0, start) + text + value.slice(end), start + text.length);
  };

  const uploadFiles = (files) => {
    if (readOnly) return;
    onUpload(files, insertText);
  };

  const format = (kind) => {
    if (readOnly) return;
    if (kind === 'image') {
      fileRef.current?.click();
      return;
    }
    showSourceText();
    const { value, start, end } = editTarget();
    const result = formatEditor(value, start, end, kind);
    if (result) applyText(result.text, result.start, result.end);
  };

  // No dependency array on purpose: the listener is re-attached after every
  // render so it always calls the latest format(), which closes over the
  // current view and draft.
  useEffect(() => {
    const shortcut = (event) => {
      if (draft.renderType !== 'markdown' || document.activeElement !== bodyRef.current) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'b' || key === 'i') {
        event.preventDefault();
        format(key === 'b' ? 'bold' : 'italic');
      }
    };
    document.addEventListener('keydown', shortcut);
    return () => document.removeEventListener('keydown', shortcut);
  });

  // In the textarea, jump by line; in a preview, by the heading's position.
  const goToHeading = (entry, index) => {
    setOutlineOpen(false);
    if (view !== 'write') {
      const headings = previewRef.current?.querySelectorAll('h1,h2,h3,h4,h5,h6');
      headings?.[index]?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    const position = draft.body
      .split('\n')
      .slice(0, entry.line)
      .reduce((total, line) => total + line.length + 1, 0);
    bodyRef.current?.focus();
    bodyRef.current?.setSelectionRange(position, position);
  };

  const handleSubmit = (event) => {
    event.preventDefault();
    onSave();
  };

  // Clear the input afterwards so picking the same file again still fires.
  const handleFilePick = (event) => {
    uploadFiles(event.target.files);
    event.target.value = '';
  };

  // Only claim the drag when it carries files, so text drags keep working.
  const handleDragOver = (event) => {
    if ([...(event.dataTransfer?.types || [])].includes('Files')) event.preventDefault();
  };

  const handleDrop = (event) => {
    if (event.dataTransfer?.files?.length) {
      event.preventDefault();
      uploadFiles(event.dataTransfer.files);
    }
  };

  // Pasted images are uploaded; any other paste is left to the browser.
  const handlePaste = (event) => {
    const files = imageFiles(event.clipboardData?.files);
    if (files.length) {
      event.preventDefault();
      uploadFiles(files);
    }
  };

  return (
    <>
      <form
        id="editor"
        className={cx(
          'grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,1fr)] justify-center mobile:grid-cols-[minmax(0,1fr)] mobile:grid-rows-[minmax(0,1fr)_auto]',
          view === 'split'
            ? 'is-split grid-cols-[minmax(0,1600px)_auto]'
            : 'grid-cols-[minmax(0,1400px)_auto]',
          view === 'preview' && 'is-preview',
        )}
        onSubmit={handleSubmit}
      >
        <div className="editor-content col-start-1 row-start-1 flex min-h-0 w-full flex-1 flex-col px-4 pt-4 pb-0 pl-6 mobile:px-4 mobile:pt-[19px] mobile:pb-0">
          <NoteBanners
            draft={draft}
            conflict={conflict}
            offline={!online}
            onRecover={onRecover}
            onPurge={onPurge}
            onUnarchive={onUnarchive}
            onKeepMine={onKeepMine}
            onReloadTheirs={onReloadTheirs}
          />
          <h1 id="print-title" className="print-only">
            {draft.title || 'Untitled'}
          </h1>
          <input
            id="title"
            className="mt-[5px] w-full min-w-0 border-0 bg-transparent p-0 text-[clamp(1.8rem,2.8vw,2.55rem)] font-bold leading-[1.2] tracking-[-.055em] text-noot-text outline-none focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-noot-accent tiny:text-[1.65rem]"
            value={draft.title}
            onChange={(event) => onEdit({ title: event.target.value })}
            placeholder="Untitled note"
            aria-label="Note title"
            autoComplete="off"
            autoCorrect={autoCorrectEnabled ? 'on' : 'off'}
            spellCheck={spellCheckEnabled}
            readOnly={readOnly}
          />
          <div className="note-subline my-2 mb-3 flex items-center gap-[9px] mobile:flex-wrap">
            <label htmlFor="tags-input">Tags</label>
            <TagInput
              noteId={draft.id}
              revision={note?.revision}
              value={draft.tags}
              available={tags}
              readOnly={readOnly}
              onChange={(next) => onEdit({ tags: next })}
            />
            <div className="save-meta flex basis-[200px] flex-col items-end gap-0.5 text-right mobile:basis-full mobile:items-start mobile:text-left">
              <span className="save-state flex max-w-full items-center gap-1.5">
                <span
                  id="updated-label"
                  className={notSaved ? 'is-failed' : dirty || saving ? 'is-busy' : ''}
                >
                  {saveLabel({ draft, note, dirty, saving, failure, now })}
                </span>
                {notSaved && (
                  <button type="button" className="retry-save" onClick={onRetry}>
                    Retry now
                  </button>
                )}
              </span>
              <span id="stats" className="stats">
                {noteStats(draft.body)}
              </span>
            </div>
          </div>
          {locked && (
            <div className="locked-tags mt-[13px] mb-2.5 flex flex-wrap gap-1.5" aria-label="Tags">
              {draft.tags.map((tag) => (
                <span className="tag-chip" key={tag}>
                  #{tag}
                </span>
              ))}
            </div>
          )}
          <div className="editor-tools mb-2 flex flex-col items-start gap-2">
            {!locked && view !== 'preview' && (
              <FormattingToolbar latex={isLatex} disabled={readOnly} onFormat={format} />
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              multiple
              hidden
              onChange={handleFilePick}
            />
            <EditorViewTools
              renderType={draft.renderType}
              view={view}
              pageFormat={pageFormat}
              locked={locked}
              deleted={Boolean(draft.deletedAt)}
              onRenderType={(renderType) => onEdit({ renderType })}
              onView={changeView}
              onPageFormat={changePageFormat}
              onLock={onLock}
            />
          </div>
          {backlinks.length > 0 && !draft.deletedAt && (
            <BacklinksPanel backlinks={backlinks} onOpenNote={onOpenNote} />
          )}
          <div
            className={cx(
              'writing-area',
              'flex min-h-0 flex-1 gap-3.5 pb-1.5',
              pageFormat !== 'default' && `page-format-${pageFormat}`,
            )}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
          >
            <div
              className={cx('writing-page', `is-${view}`, view === 'split' && 'mobile:flex-col')}
            >
              <textarea
                id="body"
                className="min-h-0 min-w-0 flex-1 resize-none overflow-y-auto rounded-xl border border-noot-border bg-noot-soft p-[20px_22px] text-[.91rem] leading-[1.72] text-noot-text outline-none focus:border-noot-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-noot-accent mobile:p-3.5"
                ref={bodyRef}
                value={draft.body}
                hidden={view === 'preview'}
                readOnly={readOnly}
                placeholder={isLatex ? LATEX_PLACEHOLDER : MARKDOWN_PLACEHOLDER}
                spellCheck={spellCheckEnabled}
                autoCorrect={autoCorrectEnabled && !isLatex ? 'on' : 'off'}
                onChange={(event) => onEdit({ body: event.target.value })}
                onPaste={handlePaste}
              />
              <Preview
                body={draft.body}
                renderType={draft.renderType}
                spellCheckEnabled={spellCheckEnabled}
                autoCorrectEnabled={autoCorrectEnabled}
                readOnly={readOnly}
                titles={titles}
                onBodyChange={(body) => onEdit({ body })}
                onWikiLink={onWikiLink}
                onToggleTask={(index) => onEdit({ body: toggleTask(draft.body, index) })}
                onImagePaste={uploadFiles}
                onToast={onToast}
                previewRef={previewRef}
                hidden={view === 'write'}
              />
            </div>
          </div>
        </div>
        <NoteToolsPanel
          draft={draft}
          focusMode={focusMode}
          status={status}
          hasOutline={outline.length > 0}
          appTools={{ theme, onTheme, onSettings, onProfile, profileOpen, onHelp }}
          actions={{
            onHistory,
            onOutline: () => setOutlineOpen(true),
            onFavorite,
            onArchive,
            onPrint,
            onCopy,
            onFocus,
          }}
        />
      </form>
      <OutlineDialog
        open={outlineOpen}
        outline={outline}
        onClose={() => setOutlineOpen(false)}
        onSelect={goToHeading}
      />
    </>
  );
}
