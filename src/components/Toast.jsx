import { cx } from '../lib/cx.js';

// The message from useToast, with its optional action button (e.g. "Undo").
export default function Toast({ toast, onDismiss }) {
  if (!toast) return null;

  const runAction = () => {
    toast.action.onClick();
    onDismiss();
  };

  return (
    <div className={cx('toast', toast.error && 'error')} role="status">
      {toast.message}
      {toast.action && (
        <button type="button" onClick={runAction}>
          {toast.action.label}
        </button>
      )}
    </div>
  );
}
