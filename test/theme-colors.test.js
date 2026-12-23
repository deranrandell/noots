import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLOR_PRESETS, themeTokens } from '../src/lib/preferences.js';

function luminance(hex) {
  const channels = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
    .map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrast(a, b) {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (lighter + 0.05) / (darker + 0.05);
}

for (const [mode, presets] of Object.entries(COLOR_PRESETS)) {
  test(`${mode} color presets keep text and controls readable`, () => {
    assert.equal(new Set(presets.map(({ name }) => name)).size, presets.length);
    for (const preset of presets) {
      const tokens = themeTokens(mode, { [mode]: preset });
      const check = (foreground, background, minimum, purpose) =>
        assert.ok(contrast(tokens[foreground], tokens[background]) >= minimum,
          `${preset.name}: ${purpose} contrast is too low`);
      check('--text', '--surface', 7, 'body text');
      check('--muted', '--surface', 4.5, 'muted text');
      check('--accent-strong', '--accent-wash', 4.5, 'accent text');
      check('--on-accent', '--accent-strong', 4.5, 'filled buttons');
      // Eyebrows, the archived mark and focus rings use the plain accent.
      for (const background of ['--bg', '--sidebar', '--surface'])
        check('--accent', background, 4.5, `accent text on ${background}`);
    }
  });
}
