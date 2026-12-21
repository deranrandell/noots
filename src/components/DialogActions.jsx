// The row of buttons pinned to the foot of a dialog (Cancel, Save, …).
export default function DialogActions({ children }) {
  return (
    <div className="dialog-actions flex justify-end gap-2 border-t border-noot-border px-[22px] pt-3.5 pb-5">
      {children}
    </div>
  );
}
