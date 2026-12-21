import { cx } from '../lib/cx.js';

const BORDER_BY_TONE = {
  accent: 'border-noot-accent',
  danger: 'border-noot-danger',
};

// A notice above the note title: a message on the left, its buttons (the
// children) on the right. `name` is the legacy class the stylesheet and print
// rules still target, and `role` is "status" or "alert" depending on urgency.
export default function Banner({ name, role, tone, message, children }) {
  return (
    <div
      className={cx(
        name,
        'mb-[18px] flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 rounded-[10px] border',
        BORDER_BY_TONE[tone],
        'bg-noot-soft px-3.5 py-3 text-[.82rem] leading-[1.5]',
      )}
      role={role}
    >
      <span>{message}</span>
      <div className="banner-actions flex gap-1.5">{children}</div>
    </div>
  );
}
