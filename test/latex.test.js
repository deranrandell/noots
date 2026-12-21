import { test } from 'node:test';
import assert from 'node:assert/strict';
import katex from 'katex';
import { renderLatex } from '../src/lib/latex.js';

const render = (source) => renderLatex(source, katex.renderToString);

test('LaTeX preview renders inline and display equations beside prose', () => {
  const html = render('Area is $\\pi r^2$.\n\n$$\\int_0^1 x^2\\,dx$$');
  assert.match(html, /^Area is /);
  assert.match(html, /katex-mathml/);
  assert.match(html, /katex-display/);
  assert.match(html, /<br><br>/);
  assert.match(render('\\(x+1\\) and \\[y^2\\]'), /katex-display/);
});

test('LaTeX preview renders standalone math and equation environments without dollar delimiters', () => {
  const html = render('A calculation:\n\\frac{a}{b}\n\nx^2 + y^2 = z^2');
  assert.match(html, /A calculation:/);
  assert.equal((html.match(/class="katex-display"/g) || []).length, 2);
  const aligned = render('\\begin{align}a&=b+c\\\\d&=e\\end{align}');
  assert.match(aligned, /class="katex-display"/);
  assert.doesNotMatch(aligned, /class="katex-error"/);
  assert.equal(render('The answer is clear.'), 'The answer is clear.');
});

test('LaTeX preview escapes prose and leaves incomplete or escaped delimiters literal', () => {
  const html = render('<script>alert(1)</script> \\$5 and $unfinished');
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /\\\$5/);
  assert.match(html, /\$unfinished/);
  assert.doesNotMatch(html, /class="katex/);
});

test('LaTeX images only trust local attachments', () => {
  const name = '0a1b2c3d-0000-4000-8000-000000000001.png';
  assert.match(render(`$$\\includegraphics[height=10em]{/attachments/${name}}$$`), /<img[^>]+src="\/attachments\//);
  assert.doesNotMatch(render('$$\\includegraphics[height=10em]{https://example.com/a.png}$$'), /<img/);
  assert.doesNotMatch(render('$\\href{javascript:alert(1)}{click}$'), /href="javascript:/);
});
