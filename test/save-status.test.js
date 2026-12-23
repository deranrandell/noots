import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRetryable, retryDelay, saveLabel } from '../src/lib/save-status.js';
import { dateLabel } from '../src/lib/format.js';

const updatedAt = '2026-12-22T10:00:00.000Z';
const note = { updatedAt };
const draft = { deletedAt: null };
const now = 1_000_000;

test('a saved note shows when it was saved; unsaved edits show Saving…', () => {
  assert.equal(
    saveLabel({ draft, note, dirty: false, saving: false, now }),
    `Saved ${dateLabel(updatedAt)}`,
  );
  assert.equal(saveLabel({ draft, note, dirty: true, saving: false, now }), 'Saving…');
  assert.equal(saveLabel({ draft, note, dirty: false, saving: true, now }), 'Saving…');
});

test('a failed save never shows Saving…, and says when it will try again', () => {
  const failure = { retryAt: now + 7_200 };
  assert.equal(
    saveLabel({ draft, note, dirty: true, saving: false, failure, now }),
    'Not saved · retrying in 8s',
  );
  assert.equal(
    saveLabel({ draft, note, dirty: true, saving: false, failure: { retryAt: now - 5 }, now }),
    'Not saved · retrying…',
  );
  assert.equal(
    saveLabel({ draft, note, dirty: true, saving: false, failure: { retryAt: null }, now }),
    'Not saved',
    'an error that retrying cannot fix waits for the next edit',
  );
  assert.equal(
    saveLabel({
      draft,
      note,
      dirty: true,
      saving: false,
      failure: { retryAt: null, offline: true },
      now,
    }),
    'Not saved · offline',
  );
  assert.equal(
    saveLabel({ draft, note, dirty: true, saving: true, failure, now }),
    'Saving…',
    'a retry in progress',
  );
});

test('a trashed note shows when it was deleted', () => {
  const deletedAt = '2026-12-21T09:00:00.000Z';
  assert.equal(
    saveLabel({
      draft: { deletedAt },
      note,
      dirty: false,
      saving: false,
      failure: { retryAt: null },
      now,
    }),
    `Deleted ${dateLabel(deletedAt)}`,
  );
});

test('retries back off from 2 seconds to at most 30', () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6, 50].map(retryDelay),
    [2000, 4000, 8000, 16000, 30000, 30000, 30000],
  );
  assert.equal(retryDelay(0), 2000);
});

test('network failures, server errors and rate limits are retried; rejected edits are not', () => {
  const failed = (status) =>
    Object.assign(new Error('failed'), status === undefined ? {} : { status });
  assert.equal(isRetryable(new TypeError('Failed to fetch')), true);
  for (const status of [408, 429, 500, 502, 503])
    assert.equal(isRetryable(failed(status)), true, `HTTP ${status}`);
  for (const status of [400, 401, 403, 404, 409, 413, 428])
    assert.equal(isRetryable(failed(status)), false, `HTTP ${status}`);
  assert.equal(
    isRetryable(failed()),
    false,
    'an error without a status came from the app, not the network',
  );
});
