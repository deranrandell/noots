// Turns the preview's HTML back into Markdown: the inverse of markdown.js for
// the markup it produces, tolerant of what a browser adds while the preview is
// being edited (divs for new lines, <b>/<i>, non-breaking spaces, stray spans).
// A pure walk over DOM-shaped nodes (nodeType, nodeName, childNodes,
// nodeValue, textContent, getAttribute, hasAttribute), with no app state, so
// it can be driven by any DOM-like tree.

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DIV', 'DL', 'FIGURE', 'FOOTER', 'H1', 'H2', 'H3',
  'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'UL',
]);
// Controls and non-content never contribute text.
const SKIP_TAGS = new Set(['BUTTON', 'SCRIPT', 'SELECT', 'STYLE', 'TEMPLATE', 'TEXTAREA']);
// Only images the renderer would show again are kept; a pasted data: URL is dropped.
const SAFE_IMAGE = /^(?:https?:\/\/|\/attachments\/)/i;

const isElement = (node) => node.nodeType === ELEMENT_NODE;
const isText = (node) => node.nodeType === TEXT_NODE;
const tag = (node) => node.nodeName.toUpperCase();
const text = (node) => String(node.nodeValue ?? node.textContent ?? '');
const classes = (node) => (node.getAttribute('class') || '').split(/\s+/);
const hasClass = (node, name) => isElement(node) && classes(node).includes(name);
const children = (node) => [...node.childNodes];
const elementChildren = (node, name) => children(node).filter((child) => isElement(child) && tag(child) === name);

function findDescendant(node, name) {
  for (const child of children(node)) {
    if (!isElement(child)) continue;
    if (tag(child) === name) return child;
    const found = findDescendant(child, name);
    if (found) return found;
  }
  return null;
}

// ---------- Inline ----------

// HTML collapses runs of whitespace; non-breaking spaces come from browsers
// preserving consecutive spaces while editing.
const collapse = (value) => value.replace(/ /g, ' ').replace(/\s+/g, ' ');

function inline(nodes) {
  let out = '';
  for (const node of nodes) {
    if (isText(node)) out += collapse(text(node));
    else if (isElement(node)) out += inlineElement(node);
  }
  return out;
}

// Emphasis markers must hug the text, so surrounding whitespace moves outside.
function wrap(node, marker) {
  const inner = inline(children(node));
  const [, lead, body, tail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
  return body ? lead + marker + body + marker + tail : inner;
}

function codeSpan(raw) {
  const code = raw.replace(/ /g, ' ').replace(/\n/g, ' ');
  if (!code) return '';
  const longest = Math.max(0, ...[...code.matchAll(/`+/g)].map((m) => m[0].length));
  const ticks = '`'.repeat(longest + 1);
  // The renderer strips one space from each end when both are present.
  const pad = code.startsWith('`') || code.endsWith('`') || (code.startsWith(' ') && code.endsWith(' ') && code.trim()) ? ' ' : '';
  return ticks + pad + code + pad + ticks;
}

function image(node) {
  const src = node.getAttribute('src') || '';
  if (!SAFE_IMAGE.test(src)) return '';
  const alt = (node.getAttribute('alt') || '').replace(/[[\]]/g, '');
  return '![' + alt + '](' + src + ')';
}

function link(node) {
  const label = inline(children(node)).trim();
  if (hasClass(node, 'wikilink')) {
    let title = '';
    try {
      title = decodeURIComponent(node.getAttribute('data-note') || '').trim();
    } catch {
      title = '';
    }
    if (!title) return label;
    return label && label !== title ? '[[' + title + '|' + label + ']]' : '[[' + title + ']]';
  }
  const href = node.getAttribute('href') || '';
  if (!href || href === '#') return label;
  if (label === href) return href;
  return '[' + (label || href) + '](' + href + ')';
}

function inlineElement(node) {
  const name = tag(node);
  if (SKIP_TAGS.has(name)) return '';
  switch (name) {
    case 'BR': return '\n';
    case 'STRONG': case 'B': return wrap(node, '**');
    case 'EM': case 'I': return wrap(node, '*');
    case 'DEL': case 'S': case 'STRIKE': return wrap(node, '~~');
    case 'CODE': return codeSpan(node.textContent);
    case 'A': return link(node);
    case 'IMG': return image(node);
    case 'INPUT': return '';
    default:
      // A block that ended up inside an inline run stands on its own lines.
      return BLOCK_TAGS.has(name) ? '\n' + blocks(node).join('\n\n') + '\n' : inline(children(node));
  }
}

// ---------- Blocks ----------

// Markdown blocks for the children of `container`: runs of inline content
// become paragraphs, block elements are converted on their own.
function blocks(container) {
  const out = [];
  let run = [];
  const flush = () => {
    const paragraph = inline(run)
      .split('\n')
      .map((line) => line.trim())
      .join('\n')
      .replace(/^\n+|\n+$/g, '');
    run = [];
    if (paragraph) out.push(paragraph);
  };
  for (const node of children(container)) {
    if (isElement(node) && BLOCK_TAGS.has(tag(node))) {
      flush();
      out.push(...block(node));
    } else {
      run.push(node);
    }
  }
  flush();
  return out.filter(Boolean);
}

function block(node) {
  if (hasClass(node, 'code-block')) {
    const pre = findDescendant(node, 'PRE');
    return pre ? [fenced(pre)] : [];
  }
  const name = tag(node);
  switch (name) {
    case 'H1': case 'H2': case 'H3': case 'H4': case 'H5': case 'H6':
      return ['#'.repeat(Number(name[1])) + ' ' + collapse(inline(children(node))).trim()];
    case 'HR': return ['---'];
    case 'PRE': return [fenced(node)];
    case 'BLOCKQUOTE':
      return [blocks(node).join('\n\n').split('\n').map((line) => (line ? '> ' + line : '>')).join('\n')];
    case 'UL': case 'OL': return [list(node)];
    case 'TABLE': return [table(node)];
    default: return blocks(node);
  }
}

// Text of a code block, keeping the line breaks a browser may have turned
// into <br> or <div> while the block was edited.
function rawText(node) {
  if (isText(node)) return text(node).replace(/ /g, ' ');
  if (!isElement(node)) return '';
  const name = tag(node);
  if (name === 'BR') return '\n';
  const inner = children(node).map(rawText).join('');
  return name === 'DIV' || name === 'P' ? '\n' + inner + '\n' : inner;
}

function fenced(pre) {
  const code = elementChildren(pre, 'CODE')[0] ?? pre;
  const lang = classes(code).find((name) => name.startsWith('language-'))?.slice('language-'.length) || '';
  const body = rawText(code).replace(/^\n/, '').replace(/\n$/, '');
  const longest = Math.max(2, ...[...body.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = '`'.repeat(longest + 1);
  return fence + lang + '\n' + body + '\n' + fence;
}

// null when the item is not a task; otherwise whether its box is ticked. The
// live `checked` property wins over the attribute the renderer wrote.
function taskState(item) {
  const first = children(item).find((child) => isElement(child) || (isText(child) && text(child).trim()));
  if (!first || !isElement(first) || tag(first) !== 'INPUT') return null;
  if ((first.getAttribute('type') || '').toLowerCase() !== 'checkbox') return null;
  return typeof first.checked === 'boolean' ? first.checked : first.hasAttribute('checked');
}

function list(node) {
  const ordered = tag(node) === 'OL';
  const start = Number(node.getAttribute('start')) || 1;
  const items = elementChildren(node, 'LI');
  const loose = items.some((item) => elementChildren(item, 'P').length > 0);
  const lines = items.map((item, index) => {
    const marker = ordered ? (start + index) + '. ' : '- ';
    const ticked = taskState(item);
    const prefix = marker + (ticked === null ? '' : ticked ? '[x] ' : '[ ] ');
    const indent = ' '.repeat(marker.length);
    const body = blocks(item).join(loose ? '\n\n' : '\n');
    return prefix + body.split('\n').map((line, i) => (i > 0 && line ? indent + line : line)).join('\n');
  });
  return lines.join(loose ? '\n\n' : '\n');
}

function table(node) {
  const rows = [];
  const collect = (el) => {
    for (const child of children(el)) {
      if (!isElement(child)) continue;
      const name = tag(child);
      if (name === 'TR') rows.push(child);
      else if (name === 'THEAD' || name === 'TBODY' || name === 'TFOOT') collect(child);
    }
  };
  collect(node);
  if (!rows.length) return '';
  const cells = (row) => children(row).filter((child) => isElement(child) && (tag(child) === 'TH' || tag(child) === 'TD'));
  const cellText = (cell) => inline(children(cell)).replace(/\s*\n\s*/g, ' ').trim().replace(/\|/g, '\\|');
  const header = cells(rows[0]);
  const width = Math.max(1, ...rows.map((row) => cells(row).length));
  const aligns = Array.from({ length: width }, (_, i) => {
    const match = /text-align:\s*(left|center|right)/i.exec(header[i]?.getAttribute('style') || '');
    return match ? match[1].toLowerCase() : '';
  });
  const delimiter = aligns.map((align) =>
    (align === 'center' ? ':---:' : align === 'right' ? '---:' : align === 'left' ? ':---' : '---'));
  const line = (values) => '| ' + Array.from({ length: width }, (_, i) => values[i] || ' ').join(' | ') + ' |';
  return [line(header.map(cellText)), line(delimiter), ...rows.slice(1).map((row) => line(cells(row).map(cellText)))].join('\n');
}

// ---------- Public API ----------

// Markdown for the content of `root` (an element whose children are the
// rendered blocks, e.g. the preview article).
export function htmlToMarkdown(root) {
  return blocks(root).join('\n\n');
}
