import { useEffect, useRef, useState } from 'react';
import { acceptTag, currentTags, splitTagsInput, suggestTags } from '../lib/tags.js';

export default function TagInput({ noteId, revision, value, available, readOnly, onChange }) {
  const [text, setText] = useState(() => value.join(', '));
  const [focused, setFocused] = useState(false);
  const [suggestionIndex, setSuggestionIndex] = useState(0);
  const inputRef = useRef(null);
  const latestValue = useRef(value);
  latestValue.current = value;

  // Preserve spacing while typing, then refresh the field when the saved note changes.
  useEffect(() => {
    setText(latestValue.current.join(', '));
  }, [noteId, revision]);

  const { head, query } = splitTagsInput(text);
  const suggestions = focused && !readOnly ? suggestTags(query, available, head.split(',')) : [];

  const chooseTag = (name) => {
    const next = acceptTag(text, name);
    setText(next);
    onChange(currentTags(next));
    setFocused(false);
    inputRef.current?.focus();
  };

  const handleKeyDown = (event) => {
    if (!suggestions.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setSuggestionIndex(
        (index) =>
          (index + (event.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length,
      );
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      chooseTag(suggestions[suggestionIndex]);
    } else if (event.key === 'Escape') {
      setFocused(false);
    }
  };

  return (
    <div className="tags-field relative min-w-0 flex-1">
      <input
        id="tags-input"
        className="min-h-[35px] w-full rounded-lg border border-noot-border bg-noot-soft px-2.5 py-[7px] text-[.78rem] text-noot-text outline-none placeholder:text-noot-muted focus:border-noot-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-noot-accent"
        ref={inputRef}
        value={text}
        readOnly={readOnly}
        placeholder="Add tags, separated by commas"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        role="combobox"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-expanded={suggestions.length > 0}
        aria-controls="tag-suggestions"
        aria-activedescendant={suggestions.length ? `tag-option-${suggestionIndex}` : undefined}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(event) => {
          setText(event.target.value);
          setSuggestionIndex(0);
          onChange(currentTags(event.target.value));
        }}
        onKeyDown={handleKeyDown}
      />
      <div
        id="tag-suggestions"
        className="absolute top-[calc(100%+4px)] left-0 z-5 flex max-w-full flex-wrap gap-1 rounded-[9px] border border-noot-border bg-noot-surface p-1.5 shadow-noot"
        role="listbox"
        aria-label="Tag suggestions"
        hidden={!suggestions.length}
      >
        {suggestions.map((name, index) => (
          <button
            id={`tag-option-${index}`}
            key={name}
            type="button"
            role="option"
            className={`min-h-[27px] rounded-full border px-[9px] py-[3px] text-[.73rem] font-semibold hover:border-noot-accent hover:bg-noot-accent-wash hover:text-noot-accent-strong ${index === suggestionIndex ? 'active border-noot-accent bg-noot-accent-wash text-noot-accent-strong' : 'border-transparent bg-noot-soft text-noot-muted'}`}
            aria-selected={index === suggestionIndex}
            onPointerDown={(event) => {
              event.preventDefault();
              chooseTag(name);
            }}
          >
            #{name}
          </button>
        ))}
      </div>
    </div>
  );
}
