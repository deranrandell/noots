import { useCallback, useEffect, useMemo, useRef } from 'react';
import katex from 'katex';
import { renderMarkdown } from '../lib/markdown.js';
import { renderLatex } from '../lib/latex.js';
import { htmlToMarkdown } from '../lib/markdown-from-html.js';
import { imageFiles } from '../lib/format.js';

const titleKey = (title) => title.trim().toLowerCase();

export default function Preview({
  body,
  renderType,
  spellCheckEnabled,
  autoCorrectEnabled,
  readOnly,
  titles,
  onBodyChange,
  onWikiLink,
  onToggleTask,
  onImagePaste,
  onToast,
  previewRef,
  hidden,
}) {
  const editing = useRef(false);
  const pending = useRef(false);
  const html = useMemo(
    () => (renderType === 'latex' ? renderLatex(body, katex.renderToString) : renderMarkdown(body)),
    [body, renderType],
  );

  const decorate = useCallback(() => {
    const node = previewRef.current;
    if (!node) return;
    const known = new Set(titles.map((entry) => titleKey(entry.title)));
    for (const link of node.querySelectorAll('a.wikilink')) {
      let title = '';
      try {
        title = decodeURIComponent(link.dataset.note || '');
      } catch {
        /* Invalid link is shown as missing. */
      }
      const exists = known.has(titleKey(title));
      link.classList.toggle('missing', !exists);
      link.title = exists ? 'Open note' : 'Create this note';
    }
    for (const control of node.querySelectorAll('input, .code-header'))
      control.contentEditable = 'false';
    for (const box of node.querySelectorAll('input[data-task]')) box.disabled = readOnly;
  }, [titles, readOnly, previewRef]);

  useEffect(() => {
    const node = previewRef.current;
    if (!node) return;
    if (renderType === 'latex' || readOnly) {
      editing.current = false;
      pending.current = false;
    }
    if (editing.current) {
      pending.current = true;
      return;
    }
    node.innerHTML = html;
    decorate();
  }, [html, decorate, previewRef, renderType, readOnly]);

  const follow = (link) => {
    let title = '';
    try {
      title = decodeURIComponent(link.dataset.note || '');
    } catch {
      return;
    }
    if (title) onWikiLink(title);
  };

  return (
    <article
      id="preview"
      ref={previewRef}
      className={`preview min-h-0 min-w-0 flex-1 overflow-y-auto rounded-xl border border-noot-border bg-noot-soft p-[20px_22px] text-[.92rem] leading-[1.72] text-noot-text break-words focus:border-noot-accent focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-noot-accent mobile:p-3.5${renderType === 'latex' ? ' is-latex' : ''}`}
      hidden={hidden}
      contentEditable={!readOnly && renderType === 'markdown'}
      suppressContentEditableWarning
      spellCheck={spellCheckEnabled}
      autoCorrect={autoCorrectEnabled && renderType === 'markdown' ? 'on' : 'off'}
      aria-label={
        renderType === 'latex'
          ? 'Rendered LaTeX preview, edit in Raw or Split view'
          : 'Note preview, editable'
      }
      data-placeholder="Start writing… Markdown is welcome."
      onFocus={(event) => {
        if (event.currentTarget.isContentEditable) editing.current = true;
      }}
      onBlur={() => {
        editing.current = false;
        if (pending.current && previewRef.current) {
          previewRef.current.innerHTML = html;
          decorate();
          pending.current = false;
        }
      }}
      onInput={(event) => {
        if (editing.current && !readOnly && !event.target.closest('input')) {
          onBodyChange(htmlToMarkdown(event.currentTarget));
        }
      }}
      onPaste={(event) => {
        if (!editing.current) return;
        event.preventDefault();
        const files = imageFiles(event.clipboardData?.files);
        if (files.length) onImagePaste(files);
        else
          document.execCommand(
            'insertText',
            false,
            event.clipboardData?.getData('text/plain') || '',
          );
      }}
      onChange={(event) => {
        const task = event.target.closest('input[data-task]');
        if (task) onToggleTask(Number(task.dataset.task));
      }}
      onClick={(event) => {
        const link = event.target.closest('a.wikilink');
        if (link) {
          event.preventDefault();
          follow(link);
          return;
        }
        const button = event.target.closest('.copy-code');
        if (button) {
          const code = button.closest('.code-block')?.querySelector('code')?.textContent || '';
          navigator.clipboard
            .writeText(code)
            .then(() => onToast('Code copied'))
            .catch(() => onToast('Could not copy code', true));
        }
      }}
    />
  );
}
