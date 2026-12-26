import AppTools from './AppTools.jsx';
import BrandMark from './BrandMark.jsx';
import Eyebrow from './Eyebrow.jsx';
import Icon from './Icon.jsx';

// The welcome panel the workspace shows when no note is open.
export default function EmptyState({
  onCreate,
  onTheme,
  onSettings,
  onProfile,
  profileOpen,
  onHelp,
  theme,
}) {
  return (
    <div
      id="empty"
      className="empty m-auto grid w-full place-content-center p-9 text-center leading-[1.6] text-noot-muted"
    >
      <BrandMark className="empty-brand-mark" />
      <Eyebrow>YOUR SPACE FOR THOUGHT</Eyebrow>
      <h2>Make room to think.</h2>
      <p>Catch an idea, make a plan, or simply start writing.</p>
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
        onHelp={onHelp}
        theme={theme}
      />
    </div>
  );
}
