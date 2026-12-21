import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteStats } from '../src/lib/note-stats.js';

test('an empty note shows zero counts and no reading time', () => {
  assert.equal(noteStats(''), '0 words · 0 characters');
  assert.equal(noteStats('   \n'), '0 words · 4 characters');
});

test('one word and one character are singular', () => {
  assert.equal(noteStats('x'), '1 word · 1 character · 1 min read');
});

test('characters are counted by code point, so an emoji counts once', () => {
  assert.equal(noteStats('hi 👍'), '2 words · 4 characters · 1 min read');
});

test('reading time rounds up at 220 words a minute', () => {
  const words = (count) => Array.from({ length: count }, () => 'w').join(' ');
  assert.match(noteStats(words(220)), /^220 words · \d+ characters · 1 min read$/);
  assert.match(noteStats(words(221)), /· 2 min read$/);
});
