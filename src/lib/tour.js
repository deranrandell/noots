// These targets are present in both the browser and Electron clients. The
// editor targets appear after the tour opens or creates a note.
export const TOUR_STEPS = [
  {
    id: 'welcome',
    section: 'Getting started',
    title: 'Welcome to noots',
    body: 'Your notes follow your account between the browser and desktop app. Let’s look around.',
    target: null,
  },
  {
    id: 'new',
    section: 'Getting started',
    title: 'Start a note',
    body: 'Use New for a fresh page. Next, we’ll open a note to explore the editor.',
    target: '#new-note',
  },
  {
    id: 'editor',
    section: 'Writing',
    title: 'Write and save',
    body: 'Add a title above, then write here. Changes save automatically; if another client edits the note, you can choose which version to keep.',
    target: ['#body', '#preview'],
  },
  {
    id: 'formatting',
    section: 'Writing',
    title: 'Format and connect',
    body: 'Insert headings, checklists, links, images and code. LaTeX notes show math tools; [[title]] links other notes.',
    target: '.format-toolbar-wrap',
  },
  {
    id: 'views',
    section: 'Writing',
    title: 'Choose how to work',
    body: 'Choose Markdown or LaTeX, then switch between Raw, Split and Preview. Lock makes the note read-only until you unlock it.',
    target: '.view-tools',
  },
  {
    id: 'tags',
    section: 'Writing',
    title: 'Add tags',
    body: 'Separate tags with commas. They appear as collection filters in the sidebar.',
    target: '#tags-input',
  },
  {
    id: 'search',
    section: 'Finding notes',
    title: 'Find a note',
    body: 'Search your notes here; the list updates as you type.',
    target: '#search',
  },
  {
    id: 'collections',
    section: 'Finding notes',
    title: 'Narrow the list',
    body: 'Switch between All notes and Favourites, or filter by tag.',
    target: '#tag-filters',
  },
  {
    id: 'notes',
    section: 'Finding notes',
    title: 'Open or organize',
    body: 'Select a note to open it. Use its three-dot menu to pin, favourite, duplicate, archive or delete.',
    target: ['#note-list .note-more', '#note-list'],
  },
  {
    id: 'other-lists',
    section: 'Finding notes',
    title: 'Other lists',
    body: 'Archived notes stay editable; Trash holds deleted notes for seven days. Tasks gathers checklists from all notes.',
    target: '.list-views',
  },
  {
    id: 'note-actions',
    section: 'Note tools',
    title: 'More note actions',
    body: 'Favourite, archive, print, copy or focus on this note here. On smaller screens, open Note actions first.',
    target: ['.note-actions-group', '.mobile-actions-toggle'],
  },
  {
    id: 'history',
    section: 'Note tools',
    title: 'Past versions',
    body: 'History lets you restore earlier versions or keep one past seven days. Contents jumps to Markdown headings.',
    target: ['.note-actions-group button:first-of-type', '.mobile-actions-toggle'],
  },
  {
    id: 'settings',
    section: 'Your workspace',
    title: 'Make it yours',
    body: 'Settings has themes, text size, new-note defaults, spelling controls and backups.',
    target: '#settings-button',
  },
  {
    id: 'account-help',
    section: 'Your workspace',
    title: 'Help and your account',
    body: 'Use the theme button for a quick switch. Help has shortcuts and this tour; Profile shows your account and sign-out.',
    target: '.workspace-tools',
  },
  {
    id: 'done',
    section: 'Ready to go',
    title: 'Ready to explore',
    body: 'Try the sample checklist or add a tag. You can delete this note when you’re done.',
    target: null,
  },
];

export const TOUR_SAMPLE = {
  title: 'Welcome to noots',
  body: '## Your first note\n\nEdit this text. It saves automatically.\n\n- [ ] Try checking this off in Preview or Tasks.\n\nYou can delete this sample whenever you like.',
  renderType: 'markdown',
  tags: [],
};

// The first run gets one sample, even if the account already has notes.
// Later runs reuse an editable note. Matching the sample before creating it
// also avoids a duplicate when its preference has not yet reached the server.
export async function prepareTourNote({
  current,
  locked,
  sampleCreated,
  list,
  get,
  create,
  isLocked,
}) {
  if (sampleCreated && current && !current.deletedAt && !locked) {
    return { note: current, created: false, sample: false };
  }
  const notes = await list();
  if (!sampleCreated) {
    for (const summary of notes.filter((note) => note.title === TOUR_SAMPLE.title)) {
      const note = await get(summary.id);
      if (note?.body === TOUR_SAMPLE.body) return { note, created: false, sample: true };
    }
    return { note: await create(TOUR_SAMPLE), created: true, sample: true };
  }
  const existing = notes.find((note) => !note.deletedAt && !note.archivedAt && !isLocked(note.id));
  if (existing) return { note: await get(existing.id), created: false, sample: false };
  return { note: await create(TOUR_SAMPLE), created: true, sample: true };
}

const clamp = (value, low, high) => Math.max(low, Math.min(value, high));

// Keep the card visible even when its target is near an edge or very large.
export function tourCardPosition(target, viewport, card) {
  const margin = 16;
  const gap = 12;
  const width = Math.min(card.width, viewport.width - margin * 2);
  const height = Math.min(card.height, viewport.height - margin * 2);
  if (!target) return { left: (viewport.width - width) / 2, top: (viewport.height - height) / 2 };
  const left = clamp(
    target.left + target.width / 2 - width / 2,
    margin,
    viewport.width - width - margin,
  );
  const below = target.bottom + gap;
  const above = target.top - height - gap;
  if (below + height <= viewport.height - margin) return { left, top: below };
  if (above >= margin) return { left, top: above };
  const belowSpace = viewport.height - margin - below;
  const aboveSpace = target.top - gap - margin;
  if (Math.max(belowSpace, aboveSpace) >= 120) {
    return belowSpace >= aboveSpace
      ? { left, top: below, maxHeight: belowSpace }
      : { left, top: margin, maxHeight: aboveSpace };
  }
  return {
    left,
    top: clamp(
      target.top + target.height / 2 - height / 2,
      margin,
      viewport.height - height - margin,
    ),
  };
}
