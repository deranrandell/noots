// Small, dependency-free Markdown renderer for note previews. Pure module (no
// DOM), so it runs in the browser and in Node tests.
//
// Safety model: every piece of user text is HTML-escaped before it is wrapped
// in tags; tag and attribute names are always literals from this file; link
// URLs are checked against an allow-list. Raw HTML in a note is shown as text.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text) => text.replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
const escapeText = (text) => escapeHtml(text).replace(/\n/g, '<br>');

// ---------- Block level ----------

const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const LIST_ITEM = /^( {0,3})(?:([-*+])|(\d{1,9})[.)])(?:([ \t]+)(.*))?$/;
const TASK = /^\[([ xX])\](?:[ \t]+|$)(.*)$/;
const DELIMITER_CELL = /^:?-+:?$/;

const isBlank = (text) => /^[ \t]*$/.test(text);

// Width of the leading whitespace, with tabs advancing to the next multiple of 4.
function indentOf(text) {
  let col = 0;
  for (const ch of text) {
    if (ch === ' ') col++;
    else if (ch === '\t') col += 4 - (col % 4);
    else break;
  }
  return col;
}

// Remove up to `cols` columns of indentation, splitting a tab if needed.
function stripIndent(text, cols) {
  let col = 0;
  let i = 0;
  for (; i < text.length && col < cols; i++) {
    if (text[i] === ' ') col++;
    else if (text[i] !== '\t') break;
    else if ((col += 4 - (col % 4)) > cols) return ' '.repeat(col - cols) + text.slice(i + 1);
  }
  return text.slice(i);
}

function openFence(text) {
  const m = FENCE_OPEN.exec(text);
  // A backtick fence's info string can't contain backticks (that's inline code).
  if (!m || (m[2][0] === '`' && m[3].includes('`'))) return null;
  return { indent: m[1].length, fence: m[2], info: m[3].trim() };
}

function closesFence(text, fence) {
  const m = FENCE_CLOSE.exec(text);
  return m !== null && m[1][0] === fence[0] && m[1].length >= fence.length;
}

function matchItem(text) {
  const m = LIST_ITEM.exec(text);
  if (!m || RULE.test(text)) return null;
  const [, indent, bullet, number, gap = '', content = ''] = m;
  const markerEnd = indent.length + (bullet ? 1 : number.length + 1);
  return {
    ordered: !bullet,
    start: bullet ? 1 : Number(number),
    indent: indent.length,
    contentIndent: markerEnd + Math.min(Math.max(gap.length, 1), 4),
    content,
  };
}

// A line belongs to a list item if it is indented to the item's content, or
// is a nested list marker indented past the item's own marker.
function continuesItem(text, item) {
  const indent = indentOf(text);
  return indent >= item.contentIndent || (indent > item.indent && matchItem(text.trimStart()) !== null);
}

function splitRow(text) {
  let row = text.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  return row.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

function isTableStart(lines, i) {
  if (i + 1 >= lines.length || !lines[i].text.includes('|') || !lines[i + 1].text.includes('|')) return false;
  const delimiters = splitRow(lines[i + 1].text);
  return delimiters.every((cell) => DELIMITER_CELL.test(cell)) && delimiters.length === splitRow(lines[i].text).length;
}

// Whether line i starts a block that ends a paragraph (or a table body).
function startsBlock(lines, i) {
  const { text } = lines[i];
  const item = matchItem(text);
  return Boolean(
    openFence(text) || HEADING.test(text) || RULE.test(text) || QUOTE.test(text) ||
      (item && item.content.trim() && (!item.ordered || item.start === 1)) ||
      isTableStart(lines, i),
  );
}

// Each block parser takes (lines, i, ctx, tight) and returns { html, next } or null.

function fencedCode(lines, i) {
  const open = openFence(lines[i].text);
  if (!open) return null;
  const lang = /^[\w+#.-]*/.exec(open.info)[0];
  const body = [];
  for (i++; i < lines.length && !closesFence(lines[i].text, open.fence); i++) {
    body.push(stripIndent(lines[i].text, open.indent));
  }
  const cls = lang ? ` class="language-${escapeHtml(lang)}"` : '';
  const html =
    `<div class="code-block"><div class="code-header"><span class="code-lang">${escapeHtml(lang)}</span>` +
    '<button type="button" class="copy-code">Copy</button></div>' +
    `<pre><code${cls}>${escapeHtml(body.join('\n'))}</code></pre></div>`;
  return { html, next: i + 1 };
}

function heading(lines, i, ctx) {
  const m = HEADING.exec(lines[i].text);
  if (!m) return null;
  const level = m[1].length;
  const text = (m[2] ?? '').replace(/(?:^|[ \t]+)#+$/, '');
  ctx.headings.push({ level, text, line: lines[i].n });
  return { html: `<h${level}>${renderInline(text)}</h${level}>`, next: i + 1 };
}

function rule(lines, i) {
  return RULE.test(lines[i].text) ? { html: '<hr>', next: i + 1 } : null;
}

function blockquote(lines, i, ctx) {
  const inner = [];
  for (; i < lines.length && QUOTE.test(lines[i].text); i++) {
    inner.push({ ...lines[i], text: lines[i].text.replace(QUOTE, '') });
  }
  return inner.length ? { html: `<blockquote>${parseBlocks(inner, ctx)}</blockquote>`, next: i } : null;
}

// Index of the first non-blank line at or after i.
function skipBlank(lines, i) {
  while (i < lines.length && isBlank(lines[i].text)) i++;
  return i;
}

function list(lines, i, ctx) {
  const first = matchItem(lines[i].text);
  if (!first) return null;
  const items = [];
  let loose = false;
  for (;;) {
    const marker = matchItem(lines[i].text);
    const body = [{ ...lines[i], text: marker.content }];
    for (i++; i < lines.length; i++) {
      const { text } = lines[i];
      if (isBlank(text)) {
        // Blank lines stay in the item only if indented content follows.
        const next = skipBlank(lines, i);
        if (next === lines.length || !continuesItem(lines[next].text, marker)) break;
        loose = true;
        body.push(...lines.slice(i, next).map((line) => ({ ...line, text: '' })));
        i = next - 1;
      } else if (continuesItem(text, marker)) {
        body.push({ ...lines[i], text: stripIndent(text, Math.min(indentOf(text), marker.contentIndent)) });
      } else {
        break;
      }
    }
    items.push(body);
    // Another marker of the same kind continues the list; blank lines before it make it loose.
    const next = skipBlank(lines, i);
    const sibling = next < lines.length && matchItem(lines[next].text);
    if (!sibling || sibling.ordered !== first.ordered) break;
    loose ||= next > i;
    i = next;
  }
  const tag = first.ordered ? 'ol' : 'ul';
  const start = first.ordered && first.start !== 1 ? ` start="${first.start}"` : '';
  const html = items.map((body) => listItem(body, ctx, !loose)).join('');
  return { html: `<${tag}${start}>${html}</${tag}>`, next: i };
}

// Task items are numbered in source order; ctx.tasks maps index -> source line.
function listItem(body, ctx, tight) {
  const task = TASK.exec(body[0].text);
  if (!task) return `<li>${parseBlocks(body, ctx, tight)}</li>`;
  const index = ctx.tasks.push({ line: body[0].n, checked: task[1] !== ' ', text: task[2] }) - 1;
  const checked = task[1] === ' ' ? '' : ' checked';
  const content = parseBlocks([{ ...body[0], text: task[2] }, ...body.slice(1)], ctx, tight);
  return `<li class="task"><input type="checkbox" data-task="${index}"${checked}> ${content}</li>`;
}

const ALIGN = { left: 'left', center: 'center', right: 'right' };

function alignment(cell) {
  if (cell.startsWith(':') && cell.endsWith(':')) return ALIGN.center;
  if (cell.endsWith(':')) return ALIGN.right;
  return cell.startsWith(':') ? ALIGN.left : null;
}

function table(lines, i) {
  if (!isTableStart(lines, i)) return null;
  const header = splitRow(lines[i].text);
  const aligns = splitRow(lines[i + 1].text).map(alignment);
  const rows = [];
  for (i += 2; i < lines.length && lines[i].text.includes('|') && !startsBlock(lines, i); i++) {
    rows.push(splitRow(lines[i].text));
  }
  // Rows are padded or truncated to the header's width.
  const row = (cells, tag) =>
    `<tr>${aligns
      .map((align, c) => `<${tag}${align ? ` style="text-align:${align}"` : ''}>${renderInline(cells[c] ?? '')}</${tag}>`)
      .join('')}</tr>`;
  const body = rows.length ? `<tbody>${rows.map((cells) => row(cells, 'td')).join('')}</tbody>` : '';
  return { html: `<table><thead>${row(header, 'th')}</thead>${body}</table>`, next: i };
}

function paragraph(lines, i, ctx, tight) {
  const text = [lines[i].text.trim()];
  for (i++; i < lines.length && !isBlank(lines[i].text) && !startsBlock(lines, i); i++) {
    text.push(lines[i].text.trim());
  }
  const html = renderInline(text.join('\n'));
  return { html: tight ? html : `<p>${html}</p>`, next: i };
}

const BLOCKS = [fencedCode, heading, rule, blockquote, list, table, paragraph];

// lines: [{ text, n }] where n is the source line number (used by toggleTask).
// In tight list items paragraphs are rendered without <p>.
function parseBlocks(lines, ctx, tight = false) {
  const html = [];
  let i = 0;
  while ((i = skipBlank(lines, i)) < lines.length) {
    for (const parse of BLOCKS) {
      const block = parse(lines, i, ctx, tight);
      if (block) {
        html.push(block.html);
        i = block.next;
        break;
      }
    }
  }
  return html.join('\n');
}

// NUL is reserved for inline placeholders, so it is replaced up front.
const toLines = (source) =>
  String(source ?? '')
    .replace(/\0/g, '�')
    .split(/\r\n?|\n/)
    .map((text, n) => ({ text, n }));

function parse(source) {
  const ctx = { tasks: [], headings: [], links: [] };
  const previous = linkSink;
  linkSink = ctx.links;
  try {
    return { html: parseBlocks(toLines(source), ctx), tasks: ctx.tasks, headings: ctx.headings, links: ctx.links };
  } finally {
    linkSink = previous;
  }
}

// ---------- Inline level ----------

const CODE_OR_ESCAPE = /\\([!-/:-@[-`{-~])|(?<!`)(`+)(?!`)([\s\S]*?[^`])\2(?!`)/g;
// [[Title]] or [[Title|label]]: an internal link to another note by title.
const WIKI = /\[\[([^[\]\n|]+?)(?:\|([^[\]\n]+?))?\]\]/g;
// Set by parse() so renderInline can report the wiki links it finds.
let linkSink = null;
// Titles go into data-note percent-encoded (decodeURIComponent restores them),
// so the attribute can never contain spaces, quotes or '='.
const encodeTitle = (title) =>
  encodeURIComponent(title).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

const LINK = /(!?)\[((?:[^[\]]|\[[^[\]]*\])*)\]\(\s*(<[^<>\n\0]*>|(?:[^\s()\0]|\([^\s()\0]*\))*)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g;
// A whole label that is exactly one image, e.g. the "![alt](src)" in "[![alt](src)](href)".
const IMAGE_ONLY = new RegExp(`^${LINK.source}$`);
const AUTOLINK = /(?<![\w/])https?:\/\/[^\s<>\0]+/gi;
const SAFE_SCHEME = /^(?:https?|mailto)$/i;

// Emphasis rules, tried together; the earliest match wins, then list order.
const EMPHASIS = [
  { tags: ['em', 'strong'], re: /\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/ },
  { tags: ['em', 'strong'], re: /(?<![\p{L}\p{N}_])___(?=\S)([\s\S]*?\S)___(?![\p{L}\p{N}_])/u },
  { tags: ['strong'], re: /\*\*(?=\S)([\s\S]*?\S)\*\*/ },
  { tags: ['strong'], re: /(?<![\p{L}\p{N}_])__(?=\S)([\s\S]*?\S)__(?![\p{L}\p{N}_])/u },
  { tags: ['del'], re: /~~(?=\S)([\s\S]*?\S)~~/ },
  { tags: ['em'], re: /\*(?![\s*])([\s\S]*?[^\s*])\*(?!\*)/ },
  // Underscores never emphasise inside words (snake_case_names).
  { tags: ['em'], re: /(?<![\p{L}\p{N}_])_(?![\s_])([\s\S]*?[^\s_])_(?![\p{L}\p{N}_])/u },
];

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", colon: ':', tab: '\t', newline: '\n', sol: '/', num: '#' };

// Decode entities in a URL so tricks like 'java&#115;cript:' are caught by the
// scheme check. The result is re-escaped on output, so nothing is double-decoded.
function decodeEntities(text) {
  return text.replace(/&#(\d{1,7});?|&#x([\da-f]{1,6});?|&([a-z]+);/gi, (match, dec, hex, name) => {
    if (name) return NAMED_ENTITIES[name.toLowerCase()] ?? match;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    const valid = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
    return valid ? String.fromCodePoint(code) : '�';
  });
}

// Returns the URL to use, or null if it isn't http(s), mailto, '#…' or relative.
// Mirrors browser URL parsing: tabs/newlines removed, edge control chars trimmed.
function safeUrl(raw) {
  const url = decodeEntities(raw)
    .replace(/[\t\n\r]/g, '')
    .replace(/^[\0-\x20]+|[\0-\x20]+$/g, '');
  const colon = url.indexOf(':');
  const pathStart = url.search(/[/?#]/);
  // No scheme: a ':' after '/', '?' or '#' can't be one.
  if (colon === -1 || (pathStart !== -1 && pathStart < colon)) return url;
  return SAFE_SCHEME.test(url.slice(0, colon)) ? url : null;
}

const anchor = (url, html) =>
  `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${html}</a>`;
// Images are lazy and send no referrer, so a remote image can't learn which note shows it.
const image = (src, alt) =>
  `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" loading="lazy" referrerpolicy="no-referrer">`;
const trimAngle = (raw) => raw.replace(/^<([\s\S]*)>$/, '$1');

const count = (text, ch) => text.split(ch).length - 1;

// Drop trailing punctuation that usually ends the sentence, not the URL.
function trimUrl(url) {
  for (;;) {
    if (/[?!.,:;*_~'"]$/.test(url)) url = url.slice(0, -1);
    else if (url.endsWith(')') && count(url, '(') < count(url, ')')) url = url.slice(0, -1);
    else return url;
  }
}

function trimCodeSpan(code) {
  const text = code.replace(/\n/g, ' ');
  return /^ [\s\S]* $/.test(text) && /[^ ]/.test(text) ? text.slice(1, -1) : text;
}

// Escapes text and applies emphasis, recursing into each emphasised span.
function emphasis(text) {
  let html = '';
  for (;;) {
    let best = null;
    for (const rule of EMPHASIS) {
      const m = rule.re.exec(text);
      if (m && (!best || m.index < best.m.index)) best = { m, tags: rule.tags };
    }
    if (!best) return html + escapeText(text);
    const { m, tags } = best;
    const open = tags.map((tag) => `<${tag}>`).join('');
    const close = tags.map((tag) => `</${tag}>`).reverse().join('');
    html += escapeText(text.slice(0, m.index)) + open + emphasis(m[1]) + close;
    text = text.slice(m.index + m[0].length);
  }
}

// Code spans and escapes are swapped for \0N\0 placeholders first so nothing
// later touches them, then links (also placeholders), then emphasis.
// A link label that is exactly one (safe) image becomes that image; anything
// else is formatted text.
function linkLabel(label) {
  const nested = IMAGE_ONLY.exec(label);
  if (nested?.[1]) {
    const src = safeUrl(trimAngle(nested[3]));
    if (src !== null) return image(src, nested[2]);
  }
  return emphasis(label);
}

function renderInline(text) {
  const slots = [];
  const stash = (html) => `\0${slots.push(html) - 1}\0`;
  const restore = (html) => html.replace(/\0(\d+)\0/g, (_, k) => restore(slots[k]));

  let out = text.replace(CODE_OR_ESCAPE, (_, escaped, ticks, code) =>
    stash(escaped ? escapeHtml(escaped) : `<code>${escapeHtml(trimCodeSpan(code))}</code>`),
  );
  out = out.replace(LINK, (match, bang, label, rawUrl) => {
    const url = safeUrl(trimAngle(rawUrl));
    if (url === null) return stash(escapeText(match));
    // Alt text is escaped, never formatted.
    if (bang) return stash(image(url, label));
    return stash(anchor(url, linkLabel(label) || escapeHtml(url)));
  });
  // After LINK so "[[x]](url)" stays an ordinary link labelled "[x]".
  out = out.replace(WIKI, (match, rawTitle, rawLabel) => {
    const title = rawTitle.trim();
    if (!title) return match;
    linkSink?.push(title);
    const label = rawLabel?.trim();
    const html = label ? emphasis(label) : escapeHtml(title);
    return stash(`<a href="#" class="wikilink" data-note="${encodeTitle(title)}">${html}</a>`);
  });
  out = out.replace(AUTOLINK, (match) => {
    const url = trimUrl(match);
    if (!/^https?:\/\/[^/?#]/i.test(url)) return match;
    return stash(anchor(url, escapeHtml(url))) + match.slice(url.length);
  });
  return restore(emphasis(out));
}

// ---------- Public API ----------

export function renderMarkdown(source) {
  return parse(source).html;
}

// Headings in rendered order, with zero-based source line numbers. Text is
// unformatted Markdown source, so callers should display it as plain text.
export function extractOutline(source) {
  return parse(source).headings;
}

// Every task in source order as { index, line, checked, text }, numbered the
// same way as the rendered checkboxes and toggleTask. `text` is the raw
// Markdown of the task's first line.
export function extractTasks(source) {
  return parse(source).tasks.map((task, index) => ({ index, ...task }));
}

// Titles referenced by [[wiki links]], trimmed, each once, in source order.
// Links inside code spans and fenced blocks are not links and are skipped.
export function extractWikiLinks(source) {
  return [...new Set(parse(source).links)];
}

// Flips '[ ]' <-> '[x]' on the index-th task item (numbered as in renderMarkdown).
export function toggleTask(source, index) {
  const line = Number.isInteger(index) ? parse(source).tasks[index]?.line : undefined;
  if (line === undefined) return source;
  // Keep the original line endings: odd entries are the separators.
  const parts = source.split(/(\r\n?|\n)/);
  parts[line * 2] = parts[line * 2].replace(
    /^((?:[ \t>]|(?:[-*+]|\d{1,9}[.)])[ \t])*\[)([ xX])\]/,
    (_, prefix, mark) => `${prefix}${mark === ' ' ? 'x' : ' '}]`,
  );
  return parts.join('');
}
