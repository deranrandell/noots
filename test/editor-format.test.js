import { test } from 'node:test';
import assert from 'node:assert/strict';
import katex from 'katex';
import { formatEditor } from '../src/lib/editor-format.js';
import { renderLatex } from '../src/lib/latex.js';
import { renderMarkdown } from '../src/lib/markdown.js';

test('new Markdown tools insert syntax that the preview renders', () => {
  assert.match(renderMarkdown(formatEditor('Title', 0, 0, 'heading2').text), /<h2/);
  assert.match(renderMarkdown(formatEditor('word', 0, 4, 'strike').text), /<del>word<\/del>/);
  assert.match(renderMarkdown(formatEditor('Target', 0, 6, 'wikilink').text), /class="wikilink"/);
  assert.equal(formatEditor('word', 0, 4, 'bolditalic').text, '***word***');
});

test('LaTeX tools create renderable math and preserve an existing math context', () => {
  const render = (text) => renderLatex(text, katex.renderToString);
  for (const kind of ['fraction', 'sqrt', 'power', 'subscript', 'sum', 'integral',
    'matrix', 'align', 'mathtext', 'pi', 'alpha']) {
    const result = formatEditor('', 0, 0, kind);
    assert.match(render(result.text), /class="katex(?:-display)?"/, kind);
    assert.doesNotMatch(render(result.text), /class="katex-error"/, kind);
  }
  assert.equal(formatEditor('$x$', 1, 2, 'fraction').text, '$\\frac{x}{b}$');
  assert.equal(formatEditor('x', 0, 1, 'fraction').text, '$\\frac{x}{b}$');
});
