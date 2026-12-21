import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { normaliseTag, splitTagsInput, suggestTags, acceptTag } from '../src/lib/tags.js';
import { normaliseTags } from '../store.js';

describe('tag autocomplete helpers', () => {
  test('normaliseTag agrees with the store for one tag', () => {
    for (const raw of ['  #Work ', 'Side   Project', '##', 'TODO', '# spaced', '', '   ']) {
      assert.deepEqual([normaliseTag(raw)].filter(Boolean), normaliseTags([raw]), JSON.stringify(raw));
    }
  });

  test('splitTagsInput separates the fragment being typed from the rest', () => {
    assert.deepEqual(splitTagsInput(''), { head: '', query: '' });
    assert.deepEqual(splitTagsInput('wor'), { head: '', query: 'wor' });
    assert.deepEqual(splitTagsInput('work, pro'), { head: 'work,', query: ' pro' });
    assert.deepEqual(splitTagsInput('work, side,'), { head: 'work, side,', query: '' });
  });

  const available = [
    { name: 'work', count: 5 },
    { name: 'workshop', count: 2 },
    { name: 'homework', count: 2 },
    { name: 'ideas', count: 1 },
    { name: 'network', count: 1 },
  ];

  test('suggestTags ranks prefix matches before substring matches, keeping count order', () => {
    assert.deepEqual(suggestTags('wor', available), ['work', 'workshop', 'homework', 'network']);
    assert.deepEqual(suggestTags(' Wor ', available), ['work', 'workshop', 'homework', 'network']);
    assert.deepEqual(suggestTags('#ide', available), ['ideas']);
    assert.deepEqual(suggestTags('o', available), ['work', 'workshop', 'homework', 'network']);
    assert.deepEqual(suggestTags('zzz', available), []);
  });

  test('suggestTags skips blank input, tags already entered and the exact tag', () => {
    assert.deepEqual(suggestTags('', available), []);
    assert.deepEqual(suggestTags('  ', available), []);
    assert.deepEqual(suggestTags('#', available), []);
    assert.deepEqual(suggestTags('work', available), ['workshop', 'homework', 'network']);
    assert.deepEqual(suggestTags('wor', available, ['Work', ' #workshop ']), ['homework', 'network']);
  });

  test('suggestTags honours the limit', () => {
    assert.deepEqual(suggestTags('wor', available, [], 2), ['work', 'workshop']);
    assert.equal(suggestTags('wor', available, [], 0).length, 0);
  });

  test('acceptTag replaces the fragment being typed and primes the next one', () => {
    assert.equal(acceptTag('wor', 'work'), 'work, ');
    assert.equal(acceptTag('ideas, wor', 'work'), 'ideas, work, ');
    assert.equal(acceptTag('ideas,wor', 'work'), 'ideas, work, ');
    assert.equal(acceptTag('ideas, ', 'work'), 'ideas, work, ');
    assert.equal(acceptTag('', 'work'), 'work, ');
  });
});
