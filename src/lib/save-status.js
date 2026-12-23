import { dateLabel } from './format.js';

// What the line beside a note's tags says about saving. `failure` describes
// the last failed save of the current edits: `retryAt` is when the next
// automatic try is due (null when none is scheduled), `offline` that the
// browser has no connection.
export function saveLabel({ draft, note, dirty, saving, failure, now = Date.now() }) {
  if (draft.deletedAt) return `Deleted ${dateLabel(draft.deletedAt)}`;
  if (saving) return 'Saving…';
  if (failure && dirty) {
    if (failure.offline) return 'Not saved · offline';
    if (failure.retryAt == null) return 'Not saved';
    const seconds = Math.ceil((failure.retryAt - now) / 1000);
    return seconds > 0 ? `Not saved · retrying in ${seconds}s` : 'Not saved · retrying…';
  }
  if (dirty) return 'Saving…';
  return `Saved ${dateLabel(note.updatedAt)}`;
}

// Milliseconds before automatic try `attempt` (1 for the first retry): 2s, 4s, 8s, 16s, then 30s.
export const retryDelay = (attempt) => Math.min(30_000, 2000 * 2 ** (Math.max(1, attempt) - 1));

// Whether trying the same save again later could succeed. fetch rejects with
// a TypeError when it cannot reach the server; the server's own refusals
// (too large, invalid, signed out, conflict) need the user instead.
export function isRetryable(error) {
  if (error instanceof TypeError) return true;
  const status = error?.status;
  return status === 408 || status === 429 || (typeof status === 'number' && status >= 500);
}
