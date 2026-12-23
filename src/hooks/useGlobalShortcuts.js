import { useEffect } from 'react';
import { clientKind, matchShortcut } from '../lib/shortcuts.js';

// App-wide keyboard shortcuts. lib/shortcuts.js decides which key runs which
// command; ShortcutsDialog lists them for the user.
//
// The effect has no dependency array on purpose. Subscribing again after every
// render keeps this listener after the document-level keydown listeners that
// child components add, so `event.defaultPrevented` reflects what they did,
// and it means the handlers passed in never go stale.
export function useGlobalShortcuts({
  focusMode,
  onExitFocusMode,
  onStepNote,
  onSave,
  onNewNote,
  onSearch,
  onShortcutsHelp,
}) {
  useEffect(() => {
    const client = clientKind(navigator);
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Escape' && focusMode) {
        onExitFocusMode();
        return;
      }
      const command = matchShortcut(event, client);
      if (!command) return;
      event.preventDefault();
      // Holding a key down repeats it; only saving and searching may repeat harmlessly.
      if (event.repeat && ['next', 'previous', 'new'].includes(command)) return;
      if (command === 'next') onStepNote(1);
      else if (command === 'previous') onStepNote(-1);
      else if (command === 'new') onNewNote();
      else if (command === 'save') onSave();
      else if (command === 'search') onSearch();
      else if (command === 'help') onShortcutsHelp();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });
}
