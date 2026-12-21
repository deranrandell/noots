// One titled block in the settings dialog: heading, a muted hint, then the controls.
export default function SettingsSection({ title, hint, children }) {
  return (
    <section className="settings-section border-b border-noot-border py-5 last:border-0 last:pb-0">
      <h3>{title}</h3>
      <p className="settings-hint mb-3 text-[.8rem] leading-[1.5] text-noot-muted">{hint}</p>
      {children}
    </section>
  );
}
