import { chosenColors, COLOR_KEYS, COLOR_PRESETS, presetFor } from '../lib/preferences.js';

const colorLabel = (key) => (key === 'bg' ? 'Background' : key[0].toUpperCase() + key.slice(1));

// The colour editor for one theme ("light" or "dark"). `colors` holds the
// overrides for both themes; every edit passes the whole updated object to
// `onChange` so the dialog can preview it before it is saved.
export default function ColorModeSettings({ mode, colors, onChange }) {
  const presets = COLOR_PRESETS[mode];
  const selectedPreset = presetFor(mode, colors);

  const applyPreset = (preset) => {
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
        <select
          value={selectedPreset}
          onChange={(event) => {
            const preset = presets.find((item) => item.name === event.target.value);
            if (preset) applyPreset(preset);
          }}
        >
          <option value="">Custom</option>
          {presets.map((preset) => (
            <option key={preset.name}>{preset.name}</option>
          ))}
        </select>
      </label>
      <div className="preset-swatches" role="group" aria-label={`${mode} color presets`}>
        {presets.map((preset) => (
          <button
            key={preset.name}
            type="button"
            className="preset-swatch"
            title={preset.name}
            aria-label={`Use ${preset.name} colors for ${mode} theme`}
            aria-pressed={selectedPreset === preset.name}
            style={{
              '--swatch-bg': preset.bg,
              '--swatch-text': preset.text,
              '--swatch-accent': preset.accent,
            }}
            onClick={() => applyPreset(preset)}
          >
            <span className="preset-swatch-accent" aria-hidden="true" />
            <span aria-hidden="true">Aa</span>
          </button>
        ))}
      </div>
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
