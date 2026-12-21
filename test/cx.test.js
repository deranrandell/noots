import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cx } from '../src/lib/cx.js';

test('cx joins class names with single spaces', () => {
  assert.equal(cx('a', 'b c', 'd'), 'a b c d');
});

test('cx skips false, null, undefined and empty strings', () => {
  assert.equal(cx('a', false, null, undefined, '', 'b'), 'a b');
  const active = false;
  assert.equal(cx(active && 'a'), '');
});

test('cx trims each part so callers need no leading spaces', () => {
  assert.equal(cx(' a ', '  b'), 'a b');
});
