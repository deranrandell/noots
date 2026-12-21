import { isInsideLatexMath } from './latex.js';

const replace = (value, start, end, before, after, placeholder) => {
  const selected = value.slice(start, end) || placeholder;
  const text = value.slice(0, start) + before + selected + after + value.slice(end);
  return { text, start: start + before.length, end: start + before.length + selected.length };
};

const prefixLines = (value, start, end, prefix) => {
  const from = value.lastIndexOf('\n', start - 1) + 1;
  const nextBreak = value.indexOf('\n', end);
  const to = nextBreak < 0 ? value.length : nextBreak;
  const block = value.slice(from, to);
  const prefixed = block.split('\n').map((line, i) => prefix(i) + line).join('\n');
  const text = value.slice(0, from) + prefixed + value.slice(to);
  return start === end
    ? { text, start: start + prefix(0).length, end: start + prefix(0).length }
    : { text, start: from, end: from + prefixed.length };
};

const block = (value, start, end, content) => {
  const before = value.slice(0, start);
  const after = value.slice(end);
  const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const tail = !after ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const text = before + lead + content + tail + after;
  return { text, start: start + lead.length, end: start + lead.length + content.length };
};

function table(value, start, end) {
  const selected = value.slice(start, end).split('\n').filter((line) => line.trim());
  const rows = selected.map((line) => line.includes('\t') ? line.split('\t')
    : line.includes('|') ? line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|') : [line]);
  if (!rows.length) rows.push(['Heading'], []);
  else if (rows.length === 1) rows.push([]);
  const width = Math.max(1, ...rows.map((row) => row.length));
  const cell = (item) => (item ?? '').trim().replace(/\|/g, '\\|') || ' ';
  const row = (cells) => '| ' + Array.from({ length: width }, (_, i) => cell(cells[i])).join(' | ') + ' |';
  const markup = [row(rows[0]), row(Array(width).fill('---')), ...rows.slice(1).map(row)].join('\n');
  return block(value, start, end, markup);
}

const math = (value, start, end, before, after, placeholder, display = false) => {
  const delimiter = isInsideLatexMath(value, start) && isInsideLatexMath(value, end)
    ? '' : display ? '$$' : '$';
  return replace(value, start, end, delimiter + before, after + delimiter, placeholder);
};

const symbol = (value, start, end, command) => {
  const delimiter = isInsideLatexMath(value, start) && isInsideLatexMath(value, end) ? '' : '$';
  const text = value.slice(0, start) + delimiter + command + delimiter + value.slice(end);
  const caret = start + delimiter.length + command.length + delimiter.length;
  return { text, start: caret, end: caret };
};

export function formatEditor(value, start, end, format) {
  const lines = (prefix) => prefixLines(value, start, end, typeof prefix === 'function' ? prefix : () => prefix);
  switch (format) {
    case 'heading':
    case 'heading1': return lines('# ');
    case 'heading2': return lines('## ');
    case 'heading3': return lines('### ');
    case 'bullet': return lines('- ');
    case 'numbered': return lines((i) => `${i + 1}. `);
    case 'task': return lines('- [ ] ');
    case 'quote': return lines('> ');
    case 'bold': return replace(value, start, end, '**', '**', 'bold text');
    case 'italic': return replace(value, start, end, '*', '*', 'italic text');
    case 'bolditalic': return replace(value, start, end, '***', '***', 'bold italic text');
    case 'strike': return replace(value, start, end, '~~', '~~', 'struck text');
    case 'code': return replace(value, start, end, '`', '`', 'code');
    case 'link': return replace(value, start, end, '[', '](https://)', 'link text');
    case 'wikilink': return replace(value, start, end, '[[', ']]', 'Note title');
    case 'codeblock': return block(value, start, end, '```\n' + value.slice(start, end) + '\n```');
    case 'table': return table(value, start, end);
    case 'divider': return block(value, end, end, '---');
    case 'inline': return replace(value, start, end, '$', '$', 'x^2');
    case 'display': return replace(value, start, end, '$$', '$$', '\\frac{a}{b}');
    case 'fraction': return math(value, start, end, '\\frac{', '}{b}', 'a');
    case 'sqrt': return math(value, start, end, '\\sqrt{', '}', 'x');
    case 'power': return math(value, start, end, '{', '}^{2}', 'x');
    case 'subscript': return math(value, start, end, '{', '}_{i}', 'x');
    case 'sum': return math(value, start, end, '\\sum_{i=1}^{n} ', '', 'a_i', true);
    case 'integral': return math(value, start, end, '\\int_{a}^{b} ', '', 'f(x)\\,dx', true);
    case 'matrix': return math(value, start, end, '\\begin{pmatrix}\n', '\n\\end{pmatrix}', 'a & b \\\\\nc & d', true);
    case 'align': return math(value, start, end, '\\begin{aligned}\n', '\n\\end{aligned}', 'a &= b \\\\\nc &= d', true);
    case 'mathtext': return math(value, start, end, '\\text{', '}', 'words');
    case 'pi': return symbol(value, start, end, '\\pi');
    case 'alpha': return symbol(value, start, end, '\\alpha');
    default: return null;
  }
}
