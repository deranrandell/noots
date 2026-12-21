import { useEffect, useRef, useState } from 'react';
import { downloadBackup, getNoteOrNull, importBackup } from '../api.js';
import { saveBlobAs } from '../lib/download.js';
import { plural } from '../lib/format.js';
import { applyThemeColors, getSetting, loadColors, setSetting } from '../lib/preferences.js';
import ColorModeSettings from './ColorModeSettings.jsx';
import DialogActions from './DialogActions.jsx';
import Modal from './Modal.jsx';
import SettingsSection from './SettingsSection.jsx';

export default function SettingsDialog({
  open,
  onClose,
  onLogout,
  account,
  theme,
  onDataChanged,
  currentId,
  flush,
  onError,
  onToast,
}) {
  const [colors, setColors] = useState({});
  const [renderType, setRenderType] = useState('markdown');
  const [busy, setBusy] = useState(false);
  const importRef = useRef(null);
  useEffect(() => {
    if (open) {
      setColors(loadColors());
      setRenderType(
        getSetting('noot-default-render-type', 'markdown') === 'latex' ? 'latex' : 'markdown',
      );
    }
  }, [open]);
  const cancel = () => {
    applyThemeColors(theme, loadColors());
    onClose();
  };
  const previewColors = (next) => {
    setColors(next);
    applyThemeColors(theme, next);
  };
  const save = () => {
    setSetting('noot-colors', JSON.stringify(colors));
    setSetting('noot-default-render-type', renderType);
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
          title="Appearance"
          hint="Choose a preset or adjust the colours for each theme."
        >
          <div className="color-modes grid grid-cols-2 gap-3 mobile:grid-cols-1">
            {['light', 'dark'].map((mode) => (
              <ColorModeSettings key={mode} mode={mode} colors={colors} onChange={previewColors} />
            ))}
          </div>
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
