import DialogIntro from './DialogIntro.jsx';
import Modal from './Modal.jsx';

const shortcuts = [
  ['New note', 'Ctrl / Cmd + N'],
  ['Save now', 'Ctrl / Cmd + S'],
  ['Search notes', 'Ctrl / Cmd + K or F'],
  ['Next note', 'Ctrl / Cmd + T'],
  ['Previous note', 'Ctrl / Cmd + Shift + T'],
  ['Show shortcuts', 'Ctrl / Cmd + /'],
  ['Bold in Markdown', 'Ctrl / Cmd + B'],
  ['Italic in Markdown', 'Ctrl / Cmd + I'],
];

export default function ShortcutsDialog({ open, onClose }) {
  return (
    <Modal open={open} onClose={onClose} title="Keyboard shortcuts" className="shortcuts-dialog">
      <div className="shortcut-list px-[22px] pt-3 pb-1">
        {shortcuts.map(([name, keys]) => (
          <div key={name}>
            <span>{name}</span>
            <kbd>{keys}</kbd>
          </div>
        ))}
      </div>
      <DialogIntro>On a Mac, use Command in place of Ctrl.</DialogIntro>
    </Modal>
  );
}
