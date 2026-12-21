import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { plural } from '../src/lib/format.js';
import { noteListParams } from '../src/lib/note-list.js';
import { currentTags } from '../src/lib/tags.js';

describe('plural', () => {
  test('uses the singular for exactly one', () => {
    assert.equal(plural(1, 'note'), '1 note');
  });

  test('adds an s for zero and for many', () => {
    assert.equal(plural(0, 'note'), '0 notes');
    assert.equal(plural(12, 'task'), '12 tasks');
  });

  test('takes an explicit plural form', () => {
    assert.equal(plural(1, 'image is', 'images are'), '1 image is');
    assert.equal(plural(2, 'image is', 'images are'), '2 images are');
  });
});

describe('noteListParams', () => {
  const params = (filters) => noteListParams(filters).toString();

  test('is empty for the plain list', () => {
    assert.equal(params({ query: '', view: 'all', selectedTags: [] }), '');
  });

  test('trims the search text and drops it when blank', () => {
    assert.equal(params({ query: '  milk ', view: 'all', selectedTags: [] }), 'q=milk');
    assert.equal(params({ query: '   ', view: 'all', selectedTags: [] }), '');
  });

  test('sends one flag for the trash, archive and favourites views', () => {
    assert.equal(params({ query: '', view: 'trash', selectedTags: [] }), 'trash=1');
    assert.equal(params({ query: '', view: 'archived', selectedTags: [] }), 'archived=1');
    assert.equal(params({ query: 'x', view: 'favorites', selectedTags: [] }), 'q=x&favorites=1');
  });

  test('sends every selected tag, but only in the main list', () => {
    assert.equal(params({ query: '', view: 'all', selectedTags: ['a', 'b'] }), 'tag=a&tag=b');
    assert.equal(params({ query: '', view: 'trash', selectedTags: ['a'] }), 'trash=1');
  });
});

describe('currentTags', () => {
  test('splits the tags field on commas and drops blanks', () => {
    assert.deepEqual(currentTags(' work, side project ,, '), ['work', 'side project']);
    assert.deepEqual(currentTags(''), []);
  });
});
