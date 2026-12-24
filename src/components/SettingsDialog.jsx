import { useEffect, useRef, useState } from 'react';
import { downloadBackup, getNoteOrNull, importBackup } from '../api.js';
import { saveBlobAs } from '../lib/download.js';
import { plural } from '../lib/format.js';
import { DEFAULT_TEXT_SIZE, TEXT_SIZES, resolveTheme } from '../lib/appearance.js';
import {
  applyTextSize,
  applyThemeColors,
  getSetting,
  loadColors,
  setSetting,
} from '../lib/preferences.js';
import ColorModeSettings from './ColorModeSettings.jsx';
import DialogActions from './DialogActions.jsx';
import Modal from './Modal.jsx';
import SettingsSection from './SettingsSection.jsx';

const TEXT_SIZE_NAMES = { 100: 'Small', 112: 'Default', 125: 'Large', 140: 'Larger' };
const savedTextSize = () => getSetting('noot-text-size', String(DEFAULT_TEXT_SIZE));

export default function SettingsDialog({
  open,
  onClose,
  onLogout,
  account,
  theme,
  themeSetting,
  systemDark,
  onThemeSetting,
  onDataChanged,
  currentId,
  flush,
  onError,
  onToast,
}) {
  const [colors, setColors] = useState({});
  const [renderType, setRenderType] = useState('markdown');
  const [themeChoice, setThemeChoice] = useState('system');
  const [textSize, setTextSize] = useState(String(DEFAULT_TEXT_SIZE));
  const [spellCheckEnabled, setSpellCheckEnabled] = useState(true);
  const [autoCorrectEnabled, setAutoCorrectEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const importRef = useRef(null);
  useEffect(() => {
    if (open) {
      setColors(loadColors());
      setRenderType(
        getSetting('noot-default-render-type', 'markdown') === 'latex' ? 'latex' : 'markdown',
      );
      setThemeChoice(themeSetting);
      setTextSize(savedTextSize());
      setSpellCheckEnabled(getSetting('noot-spellcheck', 'true') !== 'false');
      setAutoCorrectEnabled(getSetting('noot-autocorrect', 'true') !== 'false');
    }
  }, [open, themeSetting]);
  // Theme, colours and text size are previewed as they change, and put back on Cancel.
  const cancel = () => {
    applyThemeColors(theme, loadColors());
    applyTextSize(savedTextSize());
    onClose();
  };
  const previewColors = (next) => {
    setColors(next);
    applyThemeColors(resolveTheme(themeChoice, systemDark), next);
  };
  const previewTheme = (next) => {
    setThemeChoice(next);
    applyThemeColors(resolveTheme(next, systemDark), colors);
  };
  const previewTextSize = (next) => {
    setTextSize(next);
    applyTextSize(next);
  };
  const save = () => {
    setSetting('noot-colors', JSON.stringify(colors));
    setSetting('noot-default-render-type', renderType);
    setSetting('noot-text-size', textSize);
    setSetting('noot-spellcheck', spellCheckEnabled);
    setSetting('noot-autocorrect', autoCorrectEnabled);
    onThemeSetting(themeChoice);
    onClose();
  };
  const reloadNotes = async () => onDataChanged(currentId ? await getNoteOrNull(currentId) : null);
  const exportNotes = async () => {
    try {
      await flush();
      const { blob, filename } = await downloadBackup();
      saveBlobAs(blob, filename);
      onToast('Backup downloaded');
    } catch (error) {
      onError(error);
    }
  };
  const importNotes = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const data = JSON.parse(await file.text());
      if (!data || !Array.isArray(data.notes)) throw new Error('Choose a noot JSON backup.');
      await flush();
      const result = await importBackup(data);
      await reloadNotes();
      onToast(`Imported ${plural(result.imported, 'note')}`);
    } catch (error) {
      onError(error);
    } finally {
      setBusy(false);
      if (importRef.current) importRef.current.value = '';
    }
  };
  const logout = async () => {
    setBusy(true);
    try {
      await flush();
      await onLogout();
    } catch (error) {
      onError(error);
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={cancel}
      title="Settings"
      eyebrow="YOUR WORKSPACE"
      className="settings-dialog"
    >
      <div className="settings-body px-[22px] pt-1 pb-[22px]">
        <SettingsSection
          title="Appearance"
          hint="Choose a light and dark palette for your workspace, then fine tune any colour to make it yours."
        >
          <div className="appearance-fields mb-3 grid gap-2">
            <label className="default-render-field flex items-center justify-between gap-3 text-[.82rem]">
              Theme{' '}
              <select value={themeChoice} onChange={(event) => previewTheme(event.target.value)}>
                <option value="system">Match system</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>
            <label className="default-render-field flex items-center justify-between gap-3 text-[.82rem]">
              Text size{' '}
              <select value={textSize} onChange={(event) => previewTextSize(event.target.value)}>
                {TEXT_SIZES.map((size) => (
                  <option key={size} value={String(size)}>
                    {TEXT_SIZE_NAMES[size]} ({size}%)
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="color-modes grid grid-cols-2 gap-3 mobile:grid-cols-1">
            {['light', 'dark'].map((mode) => (
              <ColorModeSettings key={mode} mode={mode} colors={colors} onChange={previewColors} />
            ))}
          </div>
        </SettingsSection>
        <SettingsSection title="Account" hint="Your notes and images are stored on the server.">
          <p>{account.email}</p>
          <button type="button" disabled={busy} onClick={logout}>
            Sign out
          </button>
        </SettingsSection>
        <SettingsSection
          title="New notes"
          hint="Choose how new notes are rendered. You can change each note later."
        >
          <label className="default-render-field flex items-center justify-between gap-3 text-[.82rem]">
            Render new notes as{' '}
            <select value={renderType} onChange={(event) => setRenderType(event.target.value)}>
              <option value="markdown">Markdown</option>
              <option value="latex">LaTeX</option>
            </select>
          </label>
        </SettingsSection>
        <SettingsSection
          title="Writing"
          hint="Use your device's spelling tools while editing notes."
        >
          <div className="grid gap-2 text-[.82rem]">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="size-4 accent-noot-accent"
                checked={spellCheckEnabled}
                onChange={(event) => setSpellCheckEnabled(event.target.checked)}
              />
              Spellcheck
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                className="size-4 accent-noot-accent"
                checked={autoCorrectEnabled}
                onChange={(event) => setAutoCorrectEnabled(event.target.checked)}
              />
              Autocorrect
            </label>
          </div>
          <small className="settings-note">
            Autocorrect applies to titles and Markdown where your device supports it.
          </small>
        </SettingsSection>
        <SettingsSection title="Backup" hint="Download or restore a JSON backup, including images.">
          <div className="settings-actions flex flex-wrap gap-2">
            <button type="button" onClick={exportNotes}>
              Export notes
            </button>
            <button type="button" onClick={() => importRef.current?.click()}>
              Import notes
            </button>
            <input
              ref={importRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(event) => importNotes(event.target.files?.[0])}
            />
          </div>
        </SettingsSection>
      </div>
      <DialogActions>
        <button type="button" onClick={cancel}>
          Cancel
        </button>
        <button type="button" className="primary" disabled={busy} onClick={save}>
          Save settings
        </button>
      </DialogActions>
    </Modal>
  );
}
