// Pure helpers behind the tag input's autocomplete. No DOM, so they run in
// the browser and in Node tests.

// Shared by the client and store: trim, strip leading '#', lowercase, and
// hyphenate inner whitespace. Returns '' for an empty tag.
export function normaliseTag(raw) {
  return raw.trim().replace(/^#+/, '').trim().toLowerCase().replace(/\s+/g, '-');
}

// Split the comma-separated input into the part that stays ("head", up to and
// including the last comma) and the fragment being typed ("query").
export function splitTagsInput(value) {
  const at = value.lastIndexOf(',');
  return at === -1
    ? { head: '', query: value }
    : { head: value.slice(0, at + 1), query: value.slice(at + 1) };
}

// Candidates for the fragment being typed, from `available` ([{ name, count }],
// already sorted by use): prefix matches first, then substring matches, keeping
// the incoming order within each group. Tags already in the input and the
// exact tag being typed are left out.
export function suggestTags(query, available, existing = [], limit = 6) {
  const wanted = normaliseTag(query);
  if (!wanted) return [];
  const taken = new Set(existing.map(normaliseTag));
  const names = available
    .map((tag) => tag.name)
    .filter((name) => name !== wanted && !taken.has(name));
  const prefix = names.filter((name) => name.startsWith(wanted));
  const inner = names.filter((name) => !name.startsWith(wanted) && name.includes(wanted));
  return [...prefix, ...inner].slice(0, limit);
}

// Replace the fragment being typed with the chosen tag, ready for the next one.
export function acceptTag(value, name) {
  const { head } = splitTagsInput(value);
  return (head ? head.trimEnd() + ' ' : '') + name + ', ';
}

// The tags typed so far in the comma-separated field, trimmed, without blanks.
export const currentTags = (input) =>
  input
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
