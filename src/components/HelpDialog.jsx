import { useEffect, useRef } from 'react';
import { clientKind, shortcutRows } from '../lib/shortcuts.js';
import DialogIntro from './DialogIntro.jsx';
import Icon from './Icon.jsx';
import Modal from './Modal.jsx';

export default function HelpDialog({ open, view, onViewChange, onTour, onClose }) {
  const client = clientKind(navigator);
  const showingShortcuts = view === 'shortcuts';
  const firstActionRef = useRef(null);
  useEffect(() => {
    if (open) firstActionRef.current?.focus({ preventScroll: true });
  }, [open, view]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={showingShortcuts ? 'Keyboard shortcuts' : 'Help'}
      eyebrow={showingShortcuts ? 'HELP' : 'GET STARTED'}
      className="help-dialog"
    >
      {showingShortcuts ? (
        <>
          <button
            ref={firstActionRef}
            type="button"
            className="help-back"
            onClick={() => onViewChange('home')}
          >
            ← Back to Help
          </button>
          <div className="shortcut-list px-[22px] pt-3 pb-1">
            {shortcutRows(client).map(([name, keys]) => (
              <div key={name}>
                <span>{name}</span>
                <kbd>{keys}</kbd>
              </div>
            ))}
          </div>
          {!client.electron && (
            <DialogIntro>
              Browsers keep {client.mac ? '⌘N and ⌘T' : 'Ctrl+N and Ctrl+T'} for new windows and
              tabs, so here new and next note use {client.mac ? 'Option' : 'Alt'}. The desktop app
              also accepts {client.mac ? '⌘' : 'Ctrl'}.
            </DialogIntro>
          )}
        </>
      ) : (
        <div className="help-options">
          <button
            ref={firstActionRef}
            type="button"
            className="help-option"
            onClick={() => onViewChange('shortcuts')}
          >
            <Icon name="keyboard" />
            <span>
              <strong>Keyboard shortcuts</strong>
              <small>See the keys for common actions.</small>
            </span>
          </button>
          <button type="button" className="help-option" onClick={onTour}>
            <Icon name="sparkles" />
            <span>
              <strong>Tour</strong>
              <small>Walk through the app step by step.</small>
            </span>
          </button>
        </div>
      )}
    </Modal>
  );
}
