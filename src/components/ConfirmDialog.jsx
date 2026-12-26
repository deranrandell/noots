import { useEffect, useRef } from 'react';
import DialogActions from './DialogActions.jsx';
import DialogIntro from './DialogIntro.jsx';
import Modal from './Modal.jsx';

// Asks before an action that cannot be undone. `request` is { title, message,
// confirmLabel } or null. Cancel has focus, so pressing Enter or Escape
// straight away never deletes anything.
export default function ConfirmDialog({ request, onAnswer }) {
  const cancelRef = useRef(null);
  // Runs after Modal's showModal(), which focuses the first button (Close).
  useEffect(() => {
    if (request) cancelRef.current?.focus();
  }, [request]);
  return (
    <Modal
      open={Boolean(request)}
      onClose={() => onAnswer(false)}
      title={request?.title ?? ''}
      className="confirm-dialog"
    >
      <DialogIntro className="pb-5">{request?.message}</DialogIntro>
      <DialogActions>
        <button ref={cancelRef} type="button" onClick={() => onAnswer(false)}>
          Cancel
        </button>
        <button type="button" className="danger confirm-danger" onClick={() => onAnswer(true)}>
          {request?.confirmLabel}
        </button>
      </DialogActions>
    </Modal>
  );
}
