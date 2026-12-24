import AppTools from './AppTools.jsx';
import Eyebrow from './Eyebrow.jsx';
import Icon from './Icon.jsx';

// The welcome panel the workspace shows when no note is open.
export default function EmptyState({
  onCreate,
  onTheme,
  onSettings,
  onProfile,
  profileOpen,
  onShortcuts,
  theme,
}) {
  return (
    <div
      id="empty"
      className="empty m-auto grid w-full place-content-center p-9 text-center leading-[1.6] text-noot-muted"
    >
      <div className="empty-mark mx-auto mb-5 grid size-[58px] place-items-center rounded-[18px] bg-noot-accent-wash text-[1.9rem] text-noot-accent-strong">
        n.
      </div>
      <Eyebrow>YOUR PRIVATE SPACE</Eyebrow>
      <h2>Notes, at your pace.</h2>
      <p>Capture a thought, plan a project, or work through an idea.</p>
      <button type="button" className="primary" onClick={onCreate}>
        <Icon name="plus" />
        Create a note
      </button>
      <small>Saved to your account, on every device you sign in to.</small>
      <AppTools
        onTheme={onTheme}
        onSettings={onSettings}
        onProfile={onProfile}
        profileOpen={profileOpen}
        onShortcuts={onShortcuts}
        theme={theme}
      />
    </div>
  );
}
