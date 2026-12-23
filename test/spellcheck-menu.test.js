import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editorContextMenuTemplate } from '../electron/spellcheck-menu.js';

test('editable text offers spelling suggestions and keeps edit actions', () => {
  const calls = [];
  const webContents = {
    replaceMisspelling: (word) => calls.push(['replace', word]),
    session: { addWordToSpellCheckerDictionary: (word) => calls.push(['add', word]) },
  };
  const menu = editorContextMenuTemplate({
    isEditable: true,
    spellcheckEnabled: true,
    misspelledWord: 'teh',
    dictionarySuggestions: ['the', 'tech'],
    editFlags: { canUndo: true, canCopy: true, canPaste: true, canSelectAll: true },
  }, webContents);

  assert.deepEqual(menu.slice(0, 2).map(({ label }) => label), ['the', 'tech']);
  menu[0].click();
  menu.find(({ label }) => label === 'Add to dictionary').click();
  assert.deepEqual(calls, [['replace', 'the'], ['add', 'teh']]);
  assert.equal(menu.find(({ role }) => role === 'undo').enabled, true);
  assert.equal(menu.find(({ role }) => role === 'cut').enabled, false);
  assert.equal(menu.find(({ role }) => role === 'paste').enabled, true);
});

test('the spelling menu stays in editable fields and handles missing suggestions', () => {
  const webContents = { session: { addWordToSpellCheckerDictionary: () => {} } };
  assert.deepEqual(editorContextMenuTemplate({ isEditable: false, misspelledWord: 'teh' }, webContents), []);
  const menu = editorContextMenuTemplate({
    isEditable: true,
    spellcheckEnabled: true,
    misspelledWord: 'zzzz',
    dictionarySuggestions: [],
  }, webContents);
  assert.equal(menu[0].label, 'No suggestions');
  assert.equal(menu[0].enabled, false);
  assert.equal(menu[1].label, 'Add to dictionary');
});

test('disabling spellcheck leaves edit actions but removes spelling suggestions', () => {
  const menu = editorContextMenuTemplate({
    isEditable: true,
    spellcheckEnabled: false,
    misspelledWord: 'teh',
    dictionarySuggestions: ['the'],
  }, {});
  assert.equal(menu.some(({ label }) => label === 'the' || label === 'Add to dictionary'), false);
  assert.ok(menu.some(({ role }) => role === 'paste'));
});
