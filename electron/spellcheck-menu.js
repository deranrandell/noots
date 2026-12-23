// Electron sends suggestions and edit capabilities with each context-menu
// event. Keep the menu limited to editable fields; the hosted page never gets
// access to Electron or Node APIs.
export function editorContextMenuTemplate(params, webContents) {
  if (!params.isEditable) return [];

  const template = [];
  if (params.misspelledWord && params.spellcheckEnabled) {
    const suggestions = (params.dictionarySuggestions || []).slice(0, 5);
    for (const word of suggestions) {
      template.push({ label: word, click: () => webContents.replaceMisspelling(word) });
    }
    if (!suggestions.length) template.push({ label: 'No suggestions', enabled: false });
    template.push({
      label: 'Add to dictionary',
      click: () => webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord),
    });
    template.push({ type: 'separator' });
  }

  const flags = params.editFlags || {};
  for (const [role, flag] of [
    ['undo', 'canUndo'], ['redo', 'canRedo'], ['cut', 'canCut'],
    ['copy', 'canCopy'], ['paste', 'canPaste'], ['selectAll', 'canSelectAll'],
  ]) {
    template.push({ role, enabled: Boolean(flags[flag]) });
    if (role === 'redo' || role === 'paste') template.push({ type: 'separator' });
  }
  return template;
}
