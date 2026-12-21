// Join class names, skipping falsy parts, so conditional classes read as
// `cx('base', active && 'is-active', wide ? 'w-full' : 'w-auto')` instead of
// template strings with hand-placed spaces. It does not resolve conflicts:
// when two utilities set the same property, pass one or the other, never both.
export const cx = (...parts) =>
  parts
    .filter((part) => typeof part === 'string')
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ');
