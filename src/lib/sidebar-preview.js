import katex from 'katex';
import { renderLatex } from './latex.js';
import { renderMarkdown } from './markdown.js';

// Keep a short, inert version of the editor preview inside a note-row button.
// The renderers escape note text; links and controls are removed here because
// interactive elements cannot be nested inside the row's button.
export function sidebarPreviewHtml(raw, renderType, title) {
  if (!raw) return '';
  let source = raw;
  const firstBreak = source.indexOf('\n');
  if (
    firstBreak !== -1 &&
    source
      .slice(0, firstBreak)
      .replace(/^#{1,6}\s*/, '')
      .trim()
      .toLowerCase() === title?.trim().toLowerCase()
  )
    source = source.slice(firstBreak + 1).trimStart();
  if (!source) return '';

  // Older servers may not yet send renderType. The normal list response does.
  const latex =
    renderType === 'latex' || (!renderType && /\$\$|\\(?:frac|begin|mid|lim|dots)/.test(source));
  const html = latex ? renderLatex(source, katex.renderToString) : renderMarkdown(source);
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const image of template.content.querySelectorAll('img'))
    image.replaceWith(image.alt || 'Image');
  for (const checkbox of template.content.querySelectorAll('input[type="checkbox"]'))
    checkbox.replaceWith(checkbox.checked ? '☑ ' : '☐ ');
  for (const control of template.content.querySelectorAll('.code-header, button')) control.remove();
  for (const link of template.content.querySelectorAll('a')) link.replaceWith(...link.childNodes);
  for (const display of template.content.querySelectorAll('.katex-display'))
    display.classList.remove('katex-display');
  for (const br of template.content.querySelectorAll('br')) br.replaceWith(' ');
  const blocks = template.content.querySelectorAll(
    'div, p, h1, h2, h3, h4, h5, h6, ul, ol, li, blockquote, pre, table, thead, tbody, tr, td, th, hr',
  );
  for (const block of [...blocks].reverse()) block.replaceWith(...block.childNodes, ' ');
  return template.innerHTML;
}
