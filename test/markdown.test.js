import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  renderMarkdown as md, toggleTask, extractOutline, extractTasks, extractWikiLinks,
} from '../src/lib/markdown.js';

// Expected-output builders, so tests read as Markdown -> HTML pairs.
const a = (href, text) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;
const p = (html) => `<p>${html}</p>`;
const code = (lang, body) =>
  `<div class="code-block"><div class="code-header"><span class="code-lang">${lang}</span>` +
  '<button type="button" class="copy-code">Copy</button></div>' +
  `<pre><code${lang ? ` class="language-${lang}"` : ''}>${body}</code></pre></div>`;
const task = (n, text, checked = false) =>
  `<li class="task"><input type="checkbox" data-task="${n}"${checked ? ' checked' : ''}> ${text}</li>`;

// Every task checkbox in render order, as [index, checked].
const tasksOf = (html) =>
  [...html.matchAll(/data-task="(\d+)"( checked)?/g)].map((m) => [Number(m[1]), Boolean(m[2])]);

describe('blocks', () => {
  test('empty input renders nothing', () => {
    assert.equal(md(''), '');
    assert.equal(md('\n\n  \n'), '');
  });

  test('ATX headings, levels 1-6, with inline formatting', () => {
    assert.equal(md('# One'), '<h1>One</h1>');
    assert.equal(md('###### Six'), '<h6>Six</h6>');
    assert.equal(md('## Closed ##'), '<h2>Closed</h2>');
    assert.equal(md('# Hello *world*'), '<h1>Hello <em>world</em></h1>');
  });

  test('headings never get id attributes', () => {
    assert.doesNotMatch(md('# Title\n## Sub title'), /\sid=/);
  });

  test('things that are not headings', () => {
    assert.equal(md('####### Seven'), p('####### Seven'));
    assert.equal(md('#hashtag'), p('#hashtag'));
  });

  test('paragraphs: single newlines become <br>, blank lines split', () => {
    assert.equal(md('one\ntwo'), p('one<br>two'));
    assert.equal(md('one\n\ntwo'), `${p('one')}\n${p('two')}`);
    assert.equal(md('one\r\ntwo'), p('one<br>two'));
    assert.equal(md('  padded  '), p('padded'));
  });

  test('horizontal rules', () => {
    for (const rule of ['---', '***', '___', '- - -', ' * * * ', '_____']) {
      assert.equal(md(rule), '<hr>', rule);
    }
    assert.equal(md('text\n---'), `${p('text')}\n<hr>`);
    assert.equal(md('--'), p('--'));
  });

  test('blockquotes', () => {
    assert.equal(md('> quote\n> more'), '<blockquote><p>quote<br>more</p></blockquote>');
    assert.equal(md('>no space'), '<blockquote><p>no space</p></blockquote>');
    assert.equal(
      md('> # Title\n> - item'),
      '<blockquote><h1>Title</h1>\n<ul><li>item</li></ul></blockquote>',
    );
    assert.equal(md('> a\n\n> b'), '<blockquote><p>a</p></blockquote>\n<blockquote><p>b</p></blockquote>');
  });

  test('nested blockquotes', () => {
    assert.equal(
      md('> outer\n> > inner\n> > > deepest'),
      '<blockquote><p>outer</p>\n<blockquote><p>inner</p>\n' +
        '<blockquote><p>deepest</p></blockquote></blockquote></blockquote>',
    );
  });

  test('outline follows rendered headings and source lines', () => {
    const source = [
      '# Start',
      '```md',
      '# code is not a heading',
      '```',
      '> ## Quoted **section**',
      '### End ###',
    ].join('\n');
    assert.deepEqual(extractOutline(source), [
      { level: 1, text: 'Start', line: 0 },
      { level: 2, text: 'Quoted **section**', line: 4 },
      { level: 3, text: 'End', line: 5 },
    ]);
    assert.deepEqual(extractOutline(''), []);
  });
});

describe('lists', () => {
  test('unordered lists with any bullet', () => {
    assert.equal(md('- a\n- b'), '<ul><li>a</li><li>b</li></ul>');
    assert.equal(md('* a\n+ b'), '<ul><li>a</li><li>b</li></ul>');
  });

  test('ordered lists keep their start number', () => {
    assert.equal(md('1. one\n2. two'), '<ol><li>one</li><li>two</li></ol>');
    assert.equal(md('3. three\n4. four'), '<ol start="3"><li>three</li><li>four</li></ol>');
    assert.equal(md('1) paren'), '<ol><li>paren</li></ol>');
  });

  test('nesting by indentation', () => {
    assert.equal(
      md('- a\n  - b\n    - c\n- d'),
      '<ul><li>a\n<ul><li>b\n<ul><li>c</li></ul></li></ul></li><li>d</li></ul>',
    );
    assert.equal(md('1. a\n   1. b\n2. c'), '<ol><li>a\n<ol><li>b</li></ol></li><li>c</li></ol>');
  });

  test('nested items only need to be indented past the parent marker', () => {
    assert.equal(md('1. a\n  - b'), '<ol><li>a\n<ul><li>b</li></ul></li></ol>');
    assert.equal(md('- a\n\t- b'), '<ul><li>a\n<ul><li>b</li></ul></li></ul>');
  });

  test('switching between bullets and numbers starts a new list', () => {
    assert.equal(md('- a\n1. b'), '<ul><li>a</li></ul>\n<ol><li>b</li></ol>');
  });

  test('blank lines make a list loose (items wrapped in <p>)', () => {
    assert.equal(md('- a\n\n- b'), '<ul><li><p>a</p></li><li><p>b</p></li></ul>');
    assert.equal(
      md('- a\n\n  more\n- b'),
      '<ul><li><p>a</p>\n<p>more</p></li><li><p>b</p></li></ul>',
    );
  });

  test('lists and paragraphs interrupt each other', () => {
    assert.equal(md('- a\ntext'), '<ul><li>a</li></ul>\n<p>text</p>');
    assert.equal(md('intro\n- a'), '<p>intro</p>\n<ul><li>a</li></ul>');
    // Only an ordered list starting at 1 may interrupt a paragraph.
    assert.equal(md('Year\n2026. was good'), p('Year<br>2026. was good'));
  });

  test('things that are not lists', () => {
    assert.equal(md('-not a list'), p('-not a list'));
    assert.equal(md('**bold** start'), p('<strong>bold</strong> start'));
  });

  test('list items can contain fenced code', () => {
    assert.equal(
      md('- step\n  ```sh\n  npm test\n  ```\n- next'),
      `<ul><li>step\n${code('sh', 'npm test')}</li><li>next</li></ul>`,
    );
  });
});

describe('task lists', () => {
  test('task items render numbered checkboxes', () => {
    assert.equal(
      md('- [ ] todo\n- [x] done\n- [X] also'),
      `<ul>${task(0, 'todo')}${task(1, 'done', true)}${task(2, 'also', true)}</ul>`,
    );
    assert.equal(md('1. [ ] ordered'), `<ol>${task(0, 'ordered')}</ol>`);
    assert.equal(md('- [ ] **bold** task'), `<ul>${task(0, '<strong>bold</strong> task')}</ul>`);
  });

  test('nested tasks', () => {
    assert.equal(
      md('- [ ] parent\n  - [x] child'),
      `<ul><li class="task"><input type="checkbox" data-task="0"> parent\n<ul>${task(1, 'child', true)}</ul></li></ul>`,
    );
  });

  test('things that are not tasks', () => {
    assert.equal(md('- [x]no space'), '<ul><li>[x]no space</li></ul>');
    assert.equal(md('- text [ ] later'), '<ul><li>text [ ] later</li></ul>');
    assert.equal(md('- [y] x'), '<ul><li>[y] x</li></ul>');
    assert.equal(md('[ ] not in a list'), p('[ ] not in a list'));
  });

  const numbered = [
    '- [ ] a',
    '  - [x] b',
    '- c',
    '  1. [ ] d',
    '> - [ ] e',
    '```md',
    '- [ ] not a task',
    '```',
    '- [ ] f',
  ].join('\n');

  test('task indexes count every task in source order, skipping fenced code', () => {
    const html = md(numbered);
    const labelled = [...html.matchAll(/data-task="(\d+)"(?: checked)?> (\w+)/g)].map((m) => `${m[1]}:${m[2]}`);
    assert.deepEqual(labelled, ['0:a', '1:b', '2:d', '3:e', '4:f']);
    assert.match(html, /<code class="language-md">- \[ \] not a task<\/code>/);
  });

  test('toggleTask flips the given task and round-trips', () => {
    const src = '- [ ] a\n- [x] b';
    assert.equal(toggleTask(src, 0), '- [x] a\n- [x] b');
    assert.equal(toggleTask(src, 1), '- [ ] a\n- [ ] b');
    assert.equal(toggleTask(toggleTask(src, 0), 0), src);
    assert.equal(toggleTask('- [X] upper', 0), '- [ ] upper');
  });

  test('toggleTask uses the same numbering as renderMarkdown', () => {
    const lines = numbered.split('\n');
    assert.equal(toggleTask(numbered, 2), lines.with(3, '  1. [x] d').join('\n'));
    assert.equal(toggleTask(numbered, 3), lines.with(4, '> - [x] e').join('\n'));
    assert.equal(toggleTask(numbered, 4), lines.with(8, '- [x] f').join('\n'));
    assert.deepEqual(tasksOf(md(toggleTask(numbered, 4))).at(-1), [4, true]);
  });

  test('toggleTask only touches the checkbox', () => {
    assert.equal(toggleTask('- [ ] check [ ] this', 0), '- [x] check [ ] this');
    assert.equal(toggleTask('1. [ ] a\n   * [ ] b', 1), '1. [ ] a\n   * [x] b');
    assert.equal(toggleTask('> 1) [ ] q', 0), '> 1) [x] q');
    assert.equal(toggleTask('- - [ ] inner', 0), '- - [x] inner');
  });

  test('toggleTask preserves line endings', () => {
    assert.equal(toggleTask('- [ ] a\r\n- [ ] b\r\n', 1), '- [ ] a\r\n- [x] b\r\n');
  });

  test('toggleTask returns the source unchanged for a missing index', () => {
    const src = '- [ ] a\n```\n- [ ] fenced\n```';
    for (const index of [1, 2, -1, 0.5, NaN]) assert.equal(toggleTask(src, index), src, String(index));
    assert.equal(toggleTask('plain text', 0), 'plain text');
  });
});

describe('inline formatting', () => {
  test('bold, italic and strikethrough', () => {
    assert.equal(md('**bold** and __bold__'), p('<strong>bold</strong> and <strong>bold</strong>'));
    assert.equal(md('*it* and _it_'), p('<em>it</em> and <em>it</em>'));
    assert.equal(md('~~gone~~'), p('<del>gone</del>'));
    assert.equal(md('***both***'), p('<em><strong>both</strong></em>'));
  });

  test('nested emphasis', () => {
    assert.equal(md('**bold *em* bold**'), p('<strong>bold <em>em</em> bold</strong>'));
    assert.equal(md('*em **strong** em*'), p('<em>em <strong>strong</strong> em</em>'));
    assert.equal(md('~~**gone**~~'), p('<del><strong>gone</strong></del>'));
  });

  test('emphasis edge cases stay literal', () => {
    assert.equal(md('snake_case_words and my_var_name'), p('snake_case_words and my_var_name'));
    assert.equal(md('2 * 3 * 4'), p('2 * 3 * 4'));
    assert.equal(md('a ** b ** c'), p('a ** b ** c'));
    assert.equal(md('**unclosed'), p('**unclosed'));
    assert.equal(md('\\*literal\\* \\_too\\_'), p('*literal* _too_'));
  });

  test('emphasis can span a line break', () => {
    assert.equal(md('**one\ntwo**'), p('<strong>one<br>two</strong>'));
  });

  test('inline code protects its contents', () => {
    assert.equal(md('`**x**`'), p('<code>**x**</code>'));
    assert.equal(md('`<b>&</b>`'), p('<code>&lt;b&gt;&amp;&lt;/b&gt;</code>'));
    assert.equal(md('`[l](https://e.com)` and `https://e.com`'), p('<code>[l](https://e.com)</code> and <code>https://e.com</code>'));
    assert.equal(md('`` a`b ``'), p('<code>a`b</code>'));
    assert.equal(md('`a\\`'), p('<code>a\\</code>'));
    assert.equal(md('**`code` in bold**'), p('<strong><code>code</code> in bold</strong>'));
    assert.equal(md('```a```'), p('<code>a</code>'));
    assert.equal(md('`unclosed'), p('`unclosed'));
  });

  test('links', () => {
    assert.equal(md('[site](https://example.com)'), p(a('https://example.com', 'site')));
    assert.equal(
      md('[**bold** link](https://e.com/x?a=1&b=2)'),
      p(a('https://e.com/x?a=1&amp;b=2', '<strong>bold</strong> link')),
    );
    assert.equal(md('[wiki](https://e.com/Foo_(bar))'), p(a('https://e.com/Foo_(bar)', 'wiki')));
    assert.equal(md('[t](https://e.com "Title")'), p(a('https://e.com', 't')));
    assert.equal(md('[](https://e.com)'), p(a('https://e.com', 'https://e.com')));
  });

  test('allowed link targets', () => {
    for (const url of ['/docs/a.md', '#top', 'mailto:me@example.com', 'notes/x.md', 'HTTPS://EXAMPLE.COM', 'http://e.com']) {
      assert.equal(md(`[x](${url})`), p(a(url, 'x')), url);
    }
  });

  test('bare URLs are autolinked without trailing punctuation', () => {
    assert.equal(
      md('see https://example.com/a_b_c.'),
      p(`see ${a('https://example.com/a_b_c', 'https://example.com/a_b_c')}.`),
    );
    assert.equal(md('(https://example.com)'), p(`(${a('https://example.com', 'https://example.com')})`));
    assert.equal(
      md('https://e.com/Foo_(bar)'),
      p(a('https://e.com/Foo_(bar)', 'https://e.com/Foo_(bar)')),
    );
    assert.equal(md('ftp://e.com and http:// alone'), p('ftp://e.com and http:// alone'));
  });

  const img = (src, alt) => `<img src="${src}" alt="${alt}" loading="lazy" referrerpolicy="no-referrer">`;

  test('images render as <img> with escaped, unformatted alt text', () => {
    assert.equal(md('![logo](https://e.com/logo.png)'), p(img('https://e.com/logo.png', 'logo')));
    assert.equal(md('![](https://e.com/a.png)'), p(img('https://e.com/a.png', '')));
    assert.equal(
      md('![a *b* "c"](/attachments/0a1b2c3d-0000-4000-8000-000000000000.png)'),
      p(img('/attachments/0a1b2c3d-0000-4000-8000-000000000000.png', 'a *b* &quot;c&quot;')),
    );
    assert.equal(md('![x](https://e.com/a.png "title")'), p(img('https://e.com/a.png', 'x')));
    assert.equal(md('![x](<https://e.com/a b.png>)'), p(img('https://e.com/a b.png', 'x')));
  });

  test('a link whose label is exactly one image wraps that image', () => {
    assert.equal(
      md('[![alt](https://e.com/t.png)](https://e.com)'),
      p(a('https://e.com', img('https://e.com/t.png', 'alt'))),
    );
    assert.equal(
      md('[see ![alt](https://e.com/t.png)](https://e.com)'),
      p(a('https://e.com', 'see ![alt](https://e.com/t.png)')),
    );
    assert.equal(md('[![alt](javascript:x)](https://e.com)'), p(a('https://e.com', '![alt](javascript:x)')));
  });

  test('images with unsafe sources render as text, and quotes cannot escape src', () => {
    assert.equal(md('![x](javascript:alert(1))'), p('![x](javascript:alert(1))'));
    const html = md('![x](https://e.com/"onerror="alert(1))');
    assert.equal(html, p(img('https://e.com/&quot;onerror=&quot;alert(1)', 'x')));
    assertSafe(html);
  });
});

describe('tables', () => {
  test('alignment and inline formatting in cells', () => {
    const src = [
      '| Left | Center | Right | None |',
      '| :--- | :---: | ---: | --- |',
      '| **b** | `c\\|d` | [l](https://e.com) | x |',
    ].join('\n');
    assert.equal(
      md(src),
      '<table><thead><tr>' +
        '<th style="text-align:left">Left</th><th style="text-align:center">Center</th>' +
        '<th style="text-align:right">Right</th><th>None</th>' +
        '</tr></thead><tbody><tr>' +
        '<td style="text-align:left"><strong>b</strong></td>' +
        '<td style="text-align:center"><code>c|d</code></td>' +
        `<td style="text-align:right">${a('https://e.com', 'l')}</td><td>x</td>` +
        '</tr></tbody></table>',
    );
  });

  test('outer pipes are optional', () => {
    assert.equal(
      md('a | b\n--|--\n1 | 2'),
      '<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>',
    );
  });

  test('ragged rows are padded or truncated to the header width', () => {
    assert.equal(
      md('| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |'),
      '<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody>' +
        '<tr><td>1</td><td></td></tr><tr><td>1</td><td>2</td></tr></tbody></table>',
    );
  });

  test('header-only table and table boundaries', () => {
    const headerOnly = '<table><thead><tr><th>a</th></tr></thead></table>';
    assert.equal(md('| a |\n|---|'), headerOnly);
    assert.equal(
      md('| a |\n|---|\n| 1 |\n\nafter'),
      '<table><thead><tr><th>a</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>\n<p>after</p>',
    );
    assert.equal(md('intro\n| a |\n|---|'), `${p('intro')}\n${headerOnly}`);
  });

  test('a delimiter row with the wrong column count is not a table', () => {
    assert.equal(md('| a | b |\n|---|'), p('| a | b |<br>|---|'));
  });
});

describe('fenced code', () => {
  test('backtick fence with a language', () => {
    assert.equal(
      md('```js\nconst a = 1 < 2 && "x";\n```'),
      code('js', 'const a = 1 &lt; 2 &amp;&amp; &quot;x&quot;;'),
    );
  });

  test('tilde fence and fence without a language', () => {
    assert.equal(md('~~~py\nprint(1)\n~~~'), code('py', 'print(1)'));
    assert.equal(md('```\nplain\n```'), code('', 'plain'));
    assert.equal(md('```\n```'), code('', ''));
  });

  test('contents are not formatted and whitespace is preserved', () => {
    assert.equal(
      md('```\n**x** [l](https://e.com) # h\n- [ ] t\n```'),
      code('', '**x** [l](https://e.com) # h\n- [ ] t'),
    );
    assert.equal(md('```\n  a\n\n\tb\n```'), code('', '  a\n\n\tb'));
  });

  test('closing fence must match the opening one', () => {
    assert.equal(md('````md\n```\ninner\n```\n````'), code('md', '```\ninner\n```'));
    assert.equal(md('```\n~~~\n```'), code('', '~~~'));
  });

  test('unclosed fences run to the end of the document', () => {
    assert.equal(md('```js\nlet a;\n\n# not heading'), code('js', 'let a;\n\n# not heading'));
  });

  test('language label is restricted to safe characters', () => {
    assert.equal(md('```c++ extra words\nx\n```'), code('c++', 'x'));
    assert.equal(md('```{r}\nx\n```'), code('', 'x'));
  });

  test('indented fences strip that indentation from their contents', () => {
    assert.equal(md('  ```\n  a\n    b\n  ```'), code('', 'a\n  b'));
  });

  test('blocks after a fence', () => {
    assert.equal(md('```\nx\n```\nafter'), `${code('', 'x')}\n${p('after')}`);
  });
});

// ---------- Security ----------

const ALLOWED_TAGS = new Set([
  'p', 'br', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'em', 'del', 'code', 'pre', 'a',
  'ul', 'ol', 'li', 'input', 'blockquote', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'div', 'span', 'button', 'img',
]);
const ALLOWED_ATTRS = new Set([
  'href', 'target', 'rel', 'class', 'type', 'style', 'start', 'data-task', 'checked', 'data-note',
  'src', 'alt', 'loading', 'referrerpolicy',
]);
const TAG = /<\/?([a-z][a-z0-9]*)((?:\s+[a-z-]+(?:="[^"<>]*")?)*)\s*>/g;

const unescape = (value) =>
  value.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function assertSafeHref(value) {
  const url = unescape(value);
  assert.doesNotMatch(url, /[\u0000-\u001f]/, `control character in href ${value}`);
  const scheme = /^\s*([a-z][a-z0-9+.-]*):/i.exec(url);
  if (scheme) assert.ok(['http', 'https', 'mailto'].includes(scheme[1].toLowerCase()), `bad scheme in ${value}`);
}

// Only known tags/attributes; nothing outside tags that could open one.
function assertSafe(html) {
  assert.doesNotMatch(html, /<script/i);
  // Quoted attribute values are user text (alt, etc.); a real event handler
  // would survive as an attribute *name* after blanking them, and the
  // per-attribute allow-list below checks names precisely.
  assert.doesNotMatch(html.replace(/="[^"]*"/g, '=""'), /<[^>]*\son\w+\s*=/i, 'event handler attribute');
  for (const [, name, attrs] of html.matchAll(TAG)) {
    assert.ok(ALLOWED_TAGS.has(name), `unexpected tag <${name}> in ${html}`);
    for (const [, attr, value] of attrs.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)) {
      assert.ok(ALLOWED_ATTRS.has(attr), `unexpected attribute ${attr} in ${html}`);
      if (attr === 'href' || attr === 'src') assertSafeHref(value);
    }
  }
  assert.doesNotMatch(html.replace(TAG, ''), /[<>"']/, `unescaped markup characters in ${html}`);
}

describe('security', () => {
  test('raw HTML is escaped, never passed through', () => {
    assert.equal(md('<script>alert(1)</script>'), p('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.equal(md('<img src=x onerror=alert(1)>'), p('&lt;img src=x onerror=alert(1)&gt;'));
    const contexts = [
      '# <script>alert(1)</script>',
      '- <img src=x onerror=alert(1)>',
      '> <iframe src="javascript:alert(1)">',
      '| <script> | b |\n|---|---|\n| <svg onload=alert(1)> | x |',
      '[<script>alert(1)</script>](https://e.com)',
      '`</code><script>alert(1)</script>`',
      '```\n</code></pre><script>alert(1)</script>\n```',
      '**<b onclick="x">**',
      "it's a \"quote\" & more",
    ];
    for (const src of contexts) assertSafe(md(src));
  });

  test('quotes cannot break out of link attributes', () => {
    const cases = [
      '[x](https://e.com/"onmouseover="alert(1))',
      "[x](https://e.com/'onmouseover='alert(1))",
      '[" onclick="alert(1)](https://e.com)',
      '![" onerror="alert(1)](https://e.com/a.png)',
      'https://e.com/"onmouseover="alert(1)',
      'https://e.com/"><script>alert(1)</script>',
    ];
    for (const src of cases) assertSafe(md(src));
    assert.equal(
      md('[x](https://e.com/"onmouseover="alert(1))'),
      p(a('https://e.com/&quot;onmouseover=&quot;alert(1)', 'x')),
    );
  });

  test('dangerous URL schemes render as plain text', () => {
    const urls = [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'JaVaScRiPt:alert(1)',
      ' javascript:alert(1)',
      '<javascript:alert(1)>',
      'java&#115;cript:alert(1)',
      'java&#115cript:alert(1)',
      'javascript&#58;alert(1)',
      '&#106;avascript:alert(1)',
      '&#x6A;avascript:alert(1)',
      'java&Tab;script:alert(1)',
      'javascript&colon;alert(1)',
      '\u0001javascript:alert(1)',
      'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
    ];
    for (const url of urls) {
      for (const src of [`[x](${url})`, `![x](${url})`]) {
        const html = md(src);
        assertSafe(html);
        assert.doesNotMatch(html, /<a\s/, `${src} should not become a link`);
        assert.doesNotMatch(html, /<img\s/, `${src} should not become an image`);
      }
    }
    assert.equal(md('[x](javascript:alert(1))'), p('[x](javascript:alert(1))'));
    assert.equal(md('javascript:alert(1)'), p('javascript:alert(1)'));
  });

  test('entities in link URLs are decoded before checking, then re-escaped', () => {
    assert.equal(md('[x](https://e.com/?a=1&amp;b=2)'), p(a('https://e.com/?a=1&amp;b=2', 'x')));
  });

  test('malicious fence languages are reduced to safe characters', () => {
    assert.equal(md('```js" onclick="alert(1)\nx\n```'), code('js', 'x'));
    assert.equal(md('```"><script>alert(1)</script>\nx\n```'), code('', 'x'));
    assertSafe(md('~~~js\' onclick=\'x\nx\n~~~'));
  });

  test('HTML entities in text are shown literally, not decoded', () => {
    assert.equal(md('&lt;script&gt;alert(1)&lt;/script&gt;'), p('&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;'));
    assertSafe(md('&#60;img src=x onerror=alert(1)&#62;'));
  });

  test('NUL characters cannot forge internal placeholders', () => {
    const html = md('x \u00000\u0000 `y` [a](\u00000\u0000)');
    assertSafe(html);
    assert.equal(html.match(/<code>/g).length, 1);
    assert.doesNotMatch(html, /\u0000/);
  });

  test('attribute-bearing syntax only takes trusted values', () => {
    assertSafe(md('| a |\n|:-:" onclick="x|\n| 1 |'));
    assertSafe(md('1" onclick="x. a'));
    assertSafe(md('- [x" onclick="y] task'));
  });

  // Deterministic PRNG so failures are reproducible.
  function random(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const PIECES = [
    '<script>', '</script>', '<img src=x onerror=alert(1)>', '"', "'", '<', '>', '&', '&#106;', '&colon;',
    'javascript:', 'JaVaScRiPt:', 'data:', 'mailto:', 'https://e.com/', '#x', '[', ']', '(', ')', '![',
    '`', '``', '```', '~~~', '*', '**', '_', '~~', '# ', '> ', '- ', '1. ', '[ ] ', '[x] ', '|', '---',
    ':', '\n', '\n\n', '\r\n', ' ', '  ', '\t', 'a', 'b_c', '\\', '\u0000', ' onclick="x"', '&amp;',
  ];

  test('random combinations of hostile pieces always render safely', () => {
    const next = random(42);
    for (let i = 0; i < 1500; i++) {
      const length = 1 + Math.floor(next() * 40);
      const src = Array.from({ length }, () => PIECES[Math.floor(next() * PIECES.length)]).join('');
      assertSafe(md(src));
    }
  });

  test('toggleTask agrees with renderMarkdown on random task documents', () => {
    const next = random(7);
    const pick = (list) => list[Math.floor(next() * list.length)];
    const prefixes = ['', '  ', '    ', '\t', '> ', '> > ', '>  ', ' '];
    const markers = ['- ', '* ', '+ ', '1. ', '2) ', '- - '];
    const bodies = ['[ ] a', '[x] b', '[X] c', 'text', '[ ]', '```', '~~~', '| x |', '---', '', '[y] d'];
    for (let i = 0; i < 400; i++) {
      const lines = Array.from({ length: 1 + Math.floor(next() * 12) }, () =>
        next() < 0.8 ? pick(prefixes) + pick(markers) + pick(bodies) : pick(prefixes) + pick(bodies),
      );
      const src = lines.join(next() < 0.5 ? '\n' : '\r\n');
      const before = tasksOf(md(src));
      assert.deepEqual(before.map(([n]) => n), before.map((_, n) => n), `task indexes in ${JSON.stringify(src)}`);
      for (let n = 0; n < before.length; n++) {
        const toggled = toggleTask(src, n);
        const expected = before.map(([k, checked]) => [k, k === n ? !checked : checked]);
        assert.deepEqual(tasksOf(md(toggled)), expected, `toggle ${n} of ${JSON.stringify(src)}`);
        // Toggling twice restores the source ('[X]' comes back as lowercase '[x]').
        const twice = toggleTask(toggled, n);
        assert.deepEqual(tasksOf(md(twice)), before);
        if (!src.includes('[X]')) assert.equal(twice, src);
      }
      assert.equal(toggleTask(src, before.length), src);
    }
  });
});

describe('task extraction', () => {
  test('extractTasks lists every task with its index, line, state and raw text', () => {
    assert.deepEqual(extractTasks('- [ ] buy milk\n- [x] **done** thing\n\nplain\n- not a task'), [
      { index: 0, line: 0, checked: false, text: 'buy milk' },
      { index: 1, line: 1, checked: true, text: '**done** thing' },
    ]);
    assert.deepEqual(extractTasks(''), []);
    assert.deepEqual(extractTasks('- [ ]'), [{ index: 0, line: 0, checked: false, text: '' }]);
    assert.deepEqual(extractTasks('- [ ] a\r\n- [X] b').map((t) => [t.line, t.checked]), [[0, false], [1, true]]);
  });

  test('extractTasks numbers tasks exactly like renderMarkdown and toggleTask', () => {
    const src = [
      '- [ ] a', '  - [x] b', '- c', '  1. [ ] d', '> - [ ] e', '```md', '- [ ] not a task', '```', '- [ ] f',
    ].join('\n');
    const tasks = extractTasks(src);
    assert.deepEqual(tasks.map((t) => [t.index, t.line, t.checked, t.text]), [
      [0, 0, false, 'a'], [1, 1, true, 'b'], [2, 3, false, 'd'], [3, 4, false, 'e'], [4, 8, false, 'f'],
    ]);
    assert.deepEqual(tasksOf(md(src)), tasks.map((t) => [t.index, t.checked]));
    assert.equal(extractTasks(toggleTask(src, 2))[2].checked, true);
  });

  test('extractTasks keeps only the first line of a multi-line task', () => {
    assert.deepEqual(extractTasks('- [ ] first line\n  continued').map((t) => t.text), ['first line']);
  });
});

describe('wiki links', () => {
  // data-note carries the title percent-encoded; decodeURIComponent restores it.
  const encode = (title) =>
    encodeURIComponent(title).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const wiki = (title, html = title) => `<a href="#" class="wikilink" data-note="${encode(title)}">${html}</a>`;
  const noteOf = (html) => decodeURIComponent(/data-note="([^"]*)"/.exec(html)[1]);

  test('[[Title]] renders an internal link that carries the trimmed title', () => {
    assert.equal(md('see [[Project Plan]]'), p('see ' + wiki('Project Plan')));
    assert.match(md('[[Project Plan]]'), /data-note="Project%20Plan"/);
    assert.equal(md('[[ Padded ]]'), p(wiki('Padded')));
    assert.equal(md('# [[Heading link]]'), '<h1>' + wiki('Heading link') + '</h1>');
  });

  test('[[Title|label]] shows the label, with inline formatting', () => {
    assert.equal(md('[[Project Plan|the plan]]'), p(wiki('Project Plan', 'the plan')));
    assert.equal(md('[[Plan|*soon*]]'), p(wiki('Plan', '<em>soon</em>')));
  });

  test('titles and labels are escaped, and the title survives the round trip', () => {
    const html = md('[[a "quoted" <title> (1)|<b>]]');
    assert.equal(html, p(wiki('a "quoted" <title> (1)', '&lt;b&gt;')));
    assert.equal(noteOf(html), 'a "quoted" <title> (1)');
    assertSafe(html);
    for (const src of ['[[" onclick="x]]', '[[x|" onclick="x]]', "[[it's]]", '[[100%]]', '[[a=b&c]]']) {
      assertSafe(md(src));
    }
    assert.equal(noteOf(md('[[" onclick="x]]')), '" onclick="x');
    assert.equal(noteOf(md('[[100%]]')), '100%');
  });

  test('things that are not wiki links', () => {
    assert.equal(md('`[[code]]`'), p('<code>[[code]]</code>'));
    assert.equal(md('[[x]](https://e.com)'), p(a('https://e.com', '[x]')));
    assert.equal(md('[[]]'), p('[[]]'));
    assert.equal(md('[[|label]]'), p('[[|label]]'));
    assert.equal(md('[[two\nlines]]'), p('[[two<br>lines]]'));
  });

  test('extractWikiLinks returns each linked title once, skipping code', () => {
    const src = 'see [[A]], [[A]] again, [[a]], [[B|label]] and `[[C]]`\n\n```\n[[D]]\n```\n\n> [[E]]';
    assert.deepEqual(extractWikiLinks(src), ['A', 'a', 'B', 'E']);
    assert.deepEqual(extractWikiLinks('plain'), []);
    assert.deepEqual(extractWikiLinks('| [[T]] |\n|---|\n| x |'), ['T']);
  });
});
