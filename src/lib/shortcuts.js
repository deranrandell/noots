// App-wide keyboard shortcuts: which key press runs which command, and how
// each is written for this client. Kept free of the DOM so it can be tested.
//
// Browsers keep Ctrl/Cmd+N and Ctrl/Cmd+T for new windows and tabs, so the
// browser gets Alt+N and Alt+T as well. Ctrl/Cmd+F is the browser's find in
// a page; only the desktop app, which has no find bar, uses it for search.

// { mac, electron } for a navigator object.
export function clientKind(nav) {
  const platform = nav?.userAgentData?.platform || nav?.platform || '';
  return {
    mac: /mac|iphone|ipad/i.test(platform),
    electron: /\bElectron\//.test(nav?.userAgent || ''),
  };
}

// The command for a keydown event, or null: 'new', 'save', 'search', 'next',
// 'previous' or 'help'.
export function matchShortcut(event, client) {
  const mod = event.ctrlKey || event.metaKey;
  if (event.altKey && !mod) {
    // Option on a Mac changes event.key (Option+T types "†"), so match the physical key.
    if (event.code === 'KeyN') return 'new';
    if (event.code === 'KeyT') return event.shiftKey ? 'previous' : 'next';
    return null;
  }
  // Ctrl+Alt is AltGr on many keyboards, which types characters.
  if (!mod || event.altKey) return null;
  const key = (event.key || '').toLowerCase();
  if (key === 't') return event.shiftKey ? 'previous' : 'next';
  if (key === 'n') return 'new';
  if (key === 's') return 'save';
  if (key === 'k' || (key === 'f' && client.electron)) return 'search';
  if (key === '/') return 'help';
  return null;
}

// "Ctrl+Shift+T" elsewhere, "⇧⌘T" on a Mac (Apple's modifier order).
function keys(client, { mod, alt, shift, key }) {
  if (client.mac) return [alt && '⌥', shift && '⇧', mod && '⌘', key].filter(Boolean).join('');
  return [mod && 'Ctrl', alt && 'Alt', shift && 'Shift', key].filter(Boolean).join('+');
}

const ROWS = [
  ['New note', { desktop: { mod: true, key: 'N' }, browser: { alt: true, key: 'N' } }],
  ['Save now', { mod: true, key: 'S' }],
  ['Search notes', { mod: true, key: 'K' }, { mod: true, key: 'F' }],
  ['Next note', { desktop: { mod: true, key: 'T' }, browser: { alt: true, key: 'T' } }],
  [
    'Previous note',
    {
      desktop: { mod: true, shift: true, key: 'T' },
      browser: { alt: true, shift: true, key: 'T' },
    },
  ],
  ['Show shortcuts', { mod: true, key: '/' }],
  ['Bold in Markdown', { mod: true, key: 'B' }],
  ['Italic in Markdown', { mod: true, key: 'I' }],
];

// [name, keys] pairs for the shortcuts dialog, showing what works in this client.
export function shortcutRows(client) {
  return ROWS.map(([name, combo, desktopOnly]) => {
    const chosen = combo.key ? combo : client.electron ? combo.desktop : combo.browser;
    const text = keys(client, chosen);
    return [
      name,
      desktopOnly && client.electron ? `${text} or ${keys(client, desktopOnly)}` : text,
    ];
  });
}

// The hint inside the search box.
export const searchHint = (client) => (client.mac ? '⌘K' : 'Ctrl K');
