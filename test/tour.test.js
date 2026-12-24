import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareTourNote, TOUR_SAMPLE, TOUR_STEPS, tourCardPosition } from '../src/lib/tour.js';

test('replay reuses the open editable note without creating another', async () => {
  const current = { id: 'open-note', title: 'Mine' };
  const result = await prepareTourNote({
    current,
    locked: false,
    sampleCreated: true,
    list: () => {
      throw new Error('should not list notes');
    },
  });
  assert.deepEqual(result, { note: current, created: false, sample: false });
});

test('replay opens an existing unlocked note before creating a sample', async () => {
  const opened = [];
  const result = await prepareTourNote({
    current: null,
    locked: false,
    sampleCreated: true,
    list: async () => [
      { id: 'locked' },
      { id: 'archived', archivedAt: 'yesterday' },
      { id: 'available' },
    ],
    isLocked: (id) => id === 'locked',
    get: async (id) => {
      opened.push(id);
      return { id, body: 'Existing note' };
    },
    create: () => {
      throw new Error('should not create a sample');
    },
  });
  assert.deepEqual(opened, ['available']);
  assert.deepEqual(result, {
    note: { id: 'available', body: 'Existing note' },
    created: false,
    sample: false,
  });
});

test('first tour creates one Markdown sample even with an existing note', async () => {
  const input = [];
  const result = await prepareTourNote({
    current: { id: 'mine', body: 'Existing note' },
    locked: false,
    sampleCreated: false,
    list: async () => [{ id: 'mine', title: 'Mine' }],
    isLocked: () => false,
    create: async (note) => {
      input.push(note);
      return { ...note, id: 'sample' };
    },
  });
  assert.deepEqual(input, [TOUR_SAMPLE]);
  assert.deepEqual(
    { created: result.created, sample: result.sample },
    { created: true, sample: true },
  );
  assert.equal(result.note.renderType, 'markdown');
  assert.match(result.note.body, /- \[ \]/);
  assert.ok(TOUR_STEPS.some((step) => step.id === 'editor' && step.target));
});

test('a retry recognizes an already-created unedited sample', async () => {
  const sample = { ...TOUR_SAMPLE, id: 'sample' };
  const result = await prepareTourNote({
    sampleCreated: false,
    list: async () => [{ id: 'sample', title: TOUR_SAMPLE.title }],
    get: async () => sample,
    create: () => {
      throw new Error('should not create a second sample');
    },
  });
  assert.deepEqual(result, { note: sample, created: false, sample: true });
});

test('tour card stays on screen and moves above a target near the bottom', () => {
  const viewport = { width: 360, height: 640 };
  const card = { width: 340, height: 180 };
  const bottom = tourCardPosition(
    { left: 310, top: 590, width: 34, height: 34, bottom: 624 },
    viewport,
    card,
  );
  assert.deepEqual(bottom, { left: 16, top: 398 });
  const center = tourCardPosition(null, viewport, card);
  assert.deepEqual(center, { left: 16, top: 230 });
  const middle = tourCardPosition(
    { left: 14, top: 194, width: 750, height: 46, bottom: 240 },
    { width: 780, height: 437 },
    { width: 360, height: 245 },
  );
  assert.deepEqual(middle, { left: 209, top: 252, maxHeight: 169 });
});

test('feature steps have unique names and target selectors', () => {
  assert.equal(new Set(TOUR_STEPS.map((step) => step.id)).size, TOUR_STEPS.length);
  assert.ok(TOUR_STEPS.every((step) => step.section && step.title && step.body));
  assert.ok(TOUR_STEPS.slice(1, -1).every((step) => step.target));
});
