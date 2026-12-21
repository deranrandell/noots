import { plural } from '../lib/format.js';

// A collapsed list of the notes that link to this one.
export default function BacklinksPanel({ backlinks, onOpenNote }) {
  return (
    <details className="outline-panel mb-3 shrink-0 rounded-lg border border-noot-border bg-noot-soft px-2.5 py-[7px]">
      <summary>Linked from {plural(backlinks.length, 'note')}</summary>
      <nav id="backlinks-list" aria-label="Notes that link here">
        {backlinks.map((link) => (
          <button key={link.id} type="button" onClick={() => onOpenNote(link.id)}>
            {link.title || 'Untitled'}
          </button>
        ))}
      </nav>
    </details>
  );
}
