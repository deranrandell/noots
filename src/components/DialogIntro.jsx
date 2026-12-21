import { cx } from '../lib/cx.js';

// The padded, muted strip under a dialog's header. Usually one line of
// explanation; `as` and `className` let a dialog lay out more in it (the
// tasks dialog puts a count and a toggle side by side).
export default function DialogIntro({ as = 'p', className, children }) {
  const Tag = as;
  return (
    <Tag
      className={cx(
        'dialog-intro px-[22px] pt-4 text-[.8rem] leading-[1.5] text-noot-muted',
        className,
      )}
    >
      {children}
    </Tag>
  );
}
