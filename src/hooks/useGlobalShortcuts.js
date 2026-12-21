import { useEffect } from 'react';

// App-wide keyboard shortcuts, listed for the user in ShortcutsDialog.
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
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Escape' && focusMode) {
        onExitFocusMode();
        return;
      }

      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      // Alt+T or Ctrl/Cmd+T (but not both) steps through the note list; Shift goes back.
      if (key === 't' && ((event.altKey && !mod) || (mod && !event.altKey))) {
        event.preventDefault();
        if (!event.repeat) onStepNote(event.shiftKey ? -1 : 1);
        return;
      }

      if (!mod || event.altKey) return;
      if (key === 's') {
        event.preventDefault();
        onSave();
      } else if (key === 'n') {
        event.preventDefault();
        if (!event.repeat) onNewNote();
      } else if (key === 'k' || key === 'f') {
        event.preventDefault();
        onSearch();
      } else if (key === '/') {
        event.preventDefault();
        onShortcutsHelp();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  });
}
