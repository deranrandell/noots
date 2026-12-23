import { clientKind, shortcutRows } from '../lib/shortcuts.js';
import DialogIntro from './DialogIntro.jsx';
import Modal from './Modal.jsx';

export default function ShortcutsDialog({ open, onClose }) {
  const client = clientKind(navigator);
  return (
    <Modal open={open} onClose={onClose} title="Keyboard shortcuts" className="shortcuts-dialog">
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
          Browsers keep {client.mac ? '⌘N and ⌘T' : 'Ctrl+N and Ctrl+T'} for new windows and tabs,
          so here new and next note use {client.mac ? 'Option' : 'Alt'}. The desktop app also
          accepts {client.mac ? '⌘' : 'Ctrl'}.
        </DialogIntro>
      )}
    </Modal>
  );
}
