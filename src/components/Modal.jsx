import { useEffect, useRef } from 'react';
import { cx } from '../lib/cx.js';
import Eyebrow from './Eyebrow.jsx';
import Icon from './Icon.jsx';

// A native <dialog> shown with showModal(), so the browser handles the
// backdrop, focus trapping and Escape. `className` doubles as the dialog's id
// because the stylesheet targets each dialog by id.
export default function Modal({
  open,
  onClose,
  title,
  eyebrow,
  className = '',
  dismissible = true,
  children,
}) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  // Escape fires `cancel` before `close`; blocking it keeps a required dialog open.
  const blockCancelUnlessDismissible = (event) => {
    if (!dismissible) event.preventDefault();
  };

  return (
    <dialog
      ref={ref}
      id={className || undefined}
      className={cx(
        className,
        'm-auto max-h-[min(76vh,700px)] overflow-auto rounded-[14px] border border-noot-border bg-noot-surface p-0 text-noot-text shadow-noot backdrop:bg-black/50',
      )}
      onClose={onClose}
      onCancel={blockCancelUnlessDismissible}
      aria-label={title}
    >
      <div className="dialog-header sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-noot-border bg-noot-surface px-[22px] py-[18px] mobile:px-4 mobile:py-3">
        <div>
          {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
          <h2>{title}</h2>
        </div>
        {dismissible && (
          <button type="button" aria-label={`Close ${title}`} onClick={onClose}>
            <Icon name="x" />
          </button>
        )}
      </div>
      {children}
    </dialog>
  );
}
