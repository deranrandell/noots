// Math-focused LaTeX notes: prose stays plain text, while delimited equations
// are rendered by KaTeX. The caller supplies renderToString so this module can
// be tested without a browser.
const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text) => text.replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
const localImage = /^\/attachments\/[0-9a-f-]{36}\.(?:png|jpg|gif|webp)$/;
const environments = new Set(['equation', 'equation*', 'align', 'align*', 'alignat', 'alignat*',
  'gather', 'gather*', 'aligned', 'alignedat', 'gathered', 'matrix', 'pmatrix', 'bmatrix',
  'Bmatrix', 'vmatrix', 'Vmatrix', 'cases', 'array', 'CD']);
const bareCommands = /^\\(?:frac|dfrac|tfrac|sqrt|sum|prod|int|oint|lim|left|overline|underline|vec|hat|bar|sin|cos|tan|log|ln|alpha|beta|gamma|delta|theta|pi|infty|mathbf|mathbb|text)\b/;

function escaped(text, index) {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i--) slashes++;
  return slashes % 2 === 1;
}

function opener(text, index) {
  if (escaped(text, index)) return null;
  if (text.startsWith('$$', index)) return { open: '$$', close: '$$', displayMode: true };
  if (text.startsWith('\\[', index)) return { open: '\\[', close: '\\]', displayMode: true };
  if (text.startsWith('\\(', index)) return { open: '\\(', close: '\\)', displayMode: false };
  if (text.startsWith('\\begin{', index)) {
    const match = /^\\begin\{([^}]+)\}/.exec(text.slice(index));
    if (match && environments.has(match[1])) return {
      open: match[0], close: `\\end{${match[1]}}`, displayMode: true, whole: true,
    };
  }
  if (text[index] === '$') return { open: '$', close: '$', displayMode: false };
  return null;
}

function closing(text, token, from) {
  let index = text.indexOf(token.close, from);
  while (index !== -1 && escaped(text, index)) index = text.indexOf(token.close, index + 1);
  return index;
}

const options = (displayMode) => ({
  displayMode, throwOnError: false, strict: 'ignore',
  trust: (context) => context.command === '\\includegraphics' && localImage.test(context.url),
  maxExpand: 1000,
});

function mathLine(line) {
  const text = line.trim();
  if (!text) return false;
  if (bareCommands.test(text)) return true;
  // A short algebra line can be written without delimiters; prose with longer
  // words still needs explicit $...$ so sentences are not read as equations.
  return /[=^_]/.test(text) && /^[\w\s{}[\]()^_=+\-*/.,\\]+$/.test(text)
    && !text.split(/\s+/).some((word) => /^[A-Za-z]{4,}$/.test(word));
}

function prose(text, renderToString) {
  return text.split('\n').map((line) => {
    if (!mathLine(line)) return escapeHtml(line);
    try { return renderToString(line.trim(), options(true)); }
    catch { return `<span class="latex-error">${escapeHtml(line)}</span>`; }
  }).join('<br>');
}

export function isInsideLatexMath(source, position) {
  for (let i = 0; i < source.length && i < position; i++) {
    const token = opener(source, i);
    if (!token) continue;
    const start = i + token.open.length;
    const end = closing(source, token, start);
    if (position >= start && (end === -1 || position <= end)) return true;
    if (end !== -1) i = end + token.close.length - 1;
  }
  return false;
}

export function renderLatex(source, renderToString) {
  if (!source) return '';
  let html = '';
  let plainStart = 0;
  for (let i = 0; i < source.length; i++) {
    const token = opener(source, i);
    if (!token) continue;
    const start = i + token.open.length;
    const end = closing(source, token, start);
    if (end === -1 || end === start) continue;
    html += prose(source.slice(plainStart, i), renderToString);
    const expression = source.slice(token.whole ? i : start, token.whole ? end + token.close.length : end);
    try {
      html += renderToString(expression, options(token.displayMode));
    } catch {
      html += `<span class="latex-error">${escapeHtml(source.slice(i, end + token.close.length))}</span>`;
    }
    i = end + token.close.length - 1;
    plainStart = i + 1;
  }
  return html + prose(source.slice(plainStart), renderToString);
}
