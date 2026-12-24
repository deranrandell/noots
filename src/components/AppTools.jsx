import Icon from './Icon.jsx';

export default function AppTools({
  onTheme,
  onSettings,
  onProfile,
  profileOpen,
  onShortcuts,
  theme,
}) {
  return (
    <div
      className="workspace-tools flex shrink-0 flex-col gap-1.5 pb-4 mobile:pb-0"
      role="group"
      aria-label="App tools"
    >
      <div className="tool-row grid gap-1.5">
        <button
          id="theme-toggle"
          type="button"
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-label="Toggle theme"
          onClick={onTheme}
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
        <button
          id="settings-button"
          type="button"
          title="Settings"
          aria-label="Settings"
          onClick={onSettings}
        >
          <Icon name="settings" />
        </button>
        <button
          type="button"
          title="Keyboard shortcuts"
          aria-label="Keyboard shortcuts"
          onClick={onShortcuts}
        >
          <Icon name="keyboard" />
        </button>
        <button
          id="profile-button"
          type="button"
          title="Profile"
          aria-label="Profile"
          aria-haspopup="true"
          aria-expanded={profileOpen}
          aria-controls={profileOpen ? 'profile-menu' : undefined}
          onClick={onProfile}
        >
          <Icon name="user-round" />
        </button>
      </div>
    </div>
  );
}
