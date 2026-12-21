import Modal from './Modal.jsx';

const BASE_INDENT = 10;
const INDENT_PER_LEVEL = 14;

// The "Contents" dialog: the note's headings, indented by level. `onSelect`
// gets the entry and its position so the caller can jump to it in either the
// textarea (by line) or the preview (by heading order).
export default function OutlineDialog({ open, outline, onClose, onSelect }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Outline"
      eyebrow="THIS NOTE"
      className="outline-dialog"
    >
      <nav id="outline-list" className="outline-list" aria-label="Document outline">
        {outline.map((entry, index) => (
          <button
            key={`${entry.line}-${index}`}
            type="button"
            style={{ paddingLeft: BASE_INDENT + (entry.level - 1) * INDENT_PER_LEVEL }}
            onClick={() => onSelect(entry, index)}
          >
            {entry.text || 'Untitled heading'}
          </button>
        ))}
      </nav>
    </Modal>
  );
}
