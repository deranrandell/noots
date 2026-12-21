import Modal from './Modal.jsx';

// Asks for the name of a version to keep, or a new name for one that is
// already kept. Open while `revision` is set; HistoryDialog holds the name so
// it can fill in the current one before the dialog shows.
export default function KeepVersionDialog({ revision, name, onNameChange, onSave, onCancel }) {
  const submit = (event) => {
    event.preventDefault();
    onSave();
  };
  return (
    <Modal
      open={Boolean(revision)}
      onClose={onCancel}
      title={revision?.kept ? 'Rename kept version' : 'Keep this version'}
      className="keep-dialog"
    >
      <form onSubmit={submit}>
        <label className="keep-dialog-body grid gap-2 px-[22px] pt-5 pb-2 text-[.84rem]">
          Name
          <input
            autoFocus
            required
            value={name}
            onChange={(event) => onNameChange(event.target.value)}
          />
        </label>
        <div className="keep-dialog-actions flex justify-end gap-2 px-[22px] pt-4 pb-[22px]">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
