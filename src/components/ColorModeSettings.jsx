import { chosenColors, COLOR_KEYS, COLOR_PRESETS, presetFor } from '../lib/preferences.js';

const colorLabel = (key) => (key === 'bg' ? 'Background' : key[0].toUpperCase() + key.slice(1));

// The colour editor for one theme ("light" or "dark"). `colors` holds the
// overrides for both themes; every edit passes the whole updated object to
// `onChange` so the dialog can preview it before it is saved.
export default function ColorModeSettings({ mode, colors, onChange }) {
  const presets = COLOR_PRESETS[mode];

  const applyPreset = (event) => {
    const preset = presets.find((item) => item.name === event.target.value);
    if (!preset) return;
    onChange({
      ...colors,
      [mode]: Object.fromEntries(COLOR_KEYS.map((key) => [key, preset[key]])),
    });
  };
  const setColor = (key, value) =>
    onChange({ ...colors, [mode]: { ...colors[mode], [key]: value } });
  const resetColors = () => {
    const next = { ...colors };
    delete next[mode];
    onChange(next);
  };

  return (
    <div className="color-mode rounded-[9px] border border-noot-border bg-noot-soft p-3">
      <h4>{mode}</h4>
      <label className="preset-row pb-2">
        Preset
        <select value={presetFor(mode, colors)} onChange={applyPreset}>
          <option value="">Custom</option>
          {presets.map((preset) => (
            <option key={preset.name}>{preset.name}</option>
          ))}
        </select>
      </label>
      {COLOR_KEYS.map((key) => (
        <label key={key}>
          {colorLabel(key)}
          <input
            type="color"
            value={chosenColors(mode, colors)[key]}
            onChange={(event) => setColor(key, event.target.value)}
          />
        </label>
      ))}
      <button type="button" className="reset-colors" onClick={resetColors}>
        Reset colours
      </button>
    </div>
  );
}
