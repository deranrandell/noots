// The small uppercase label above a heading ("THIS NOTE", "YOUR WORKSPACE").
export default function Eyebrow({ children }) {
  return (
    <p className="eyebrow mb-2 text-[.68rem] font-bold tracking-[.12em] text-noot-accent uppercase">
      {children}
    </p>
  );
}
