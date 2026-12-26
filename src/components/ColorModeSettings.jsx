import {
  chosenColors,
  COLOR_KEYS,
  COLOR_PRESETS,
  presetFor,
  themeTokens,
} from '../lib/preferences.js';
import BrandMark from './BrandMark.jsx';

const colorLabel = { accent: 'Accent', bg: 'Page', text: 'Ink' };

// Each preview uses the same derived surfaces as the workspace, so selecting
// a palette gives an honest preview of its sidebar, page, ink and accent.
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
    <div className="color-mode">
      <div className="color-mode-heading">
        <h4>{mode === 'light' ? 'Light palettes' : 'Dark palettes'}</h4>
        <span>{mode === 'light' ? 'For daylight' : 'After hours'}</span>
      </div>
      <div className="preset-gallery" role="group" aria-label={`${mode} colour palettes`}>
        {presets.map((preset) => {
          const tokens = themeTokens(mode, { [mode]: preset });
          return (
            <button
              key={preset.name}
              type="button"
              className="preset-card"
              aria-label={`${preset.name}: ${preset.description}${preset === presets[0] ? ', default' : ''}`}
              aria-pressed={selectedPreset === preset.name}
              onClick={() => applyPreset(preset)}
              style={{
                '--preview-bg': tokens['--bg'],
                '--preview-sidebar': tokens['--sidebar'],
                '--preview-surface': tokens['--surface'],
                '--preview-text': tokens['--text'],
                '--preview-muted': tokens['--muted'],
                '--preview-accent': tokens['--accent'],
              }}
            >
              <span className="preset-scene" aria-hidden="true">
                <span className="preset-scene-rail">
                  <BrandMark className="preset-scene-logo" />
                  <span className="preset-scene-rail-line" />
                  <span className="preset-scene-rail-line short" />
                  <span className="preset-scene-rail-active" />
                  <span className="preset-scene-rail-line" />
                </span>
                <span className="preset-scene-page">
                  <span className="preset-scene-eyebrow">YOUR NOTES</span>
                  <span className="preset-scene-title">
                    A quieter place
                    <br />
                    to think.
                  </span>
                  <span className="preset-scene-rule" />
                  <span className="preset-scene-copy" />
                  <span className="preset-scene-copy short" />
                </span>
              </span>
              <span className="preset-card-info">
                <span className="preset-card-name">{preset.name}</span>
                <span className="preset-card-state" aria-hidden="true">
                  ✓
                </span>
              </span>
              <span className="preset-card-description">{preset.description}</span>
            </button>
          );
        })}
      </div>
      <details className="color-custom" open={!selectedPreset}>
        <summary>Fine tune colours{!selectedPreset ? ' · Custom' : ''}</summary>
        <div className="color-custom-fields">
          {COLOR_KEYS.map((key) => (
            <label key={key}>
              {colorLabel[key]}
              <input
                type="color"
                value={chosenColors(mode, colors)[key]}
                onChange={(event) => setColor(key, event.target.value)}
              />
            </label>
          ))}
        </div>
        <button type="button" className="reset-colors" onClick={resetColors}>
          Restore Atelier
        </button>
      </details>
    </div>
  );
}
