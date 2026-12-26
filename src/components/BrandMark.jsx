import { cx } from '../lib/cx.js';

// A small folded page with a handwritten n. The colours follow the chosen palette.
export default function BrandMark({ className = '' }) {
  return (
    <svg
      className={cx('brand-mark', className)}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <path
        d="M10 3.5h15l8 8V30a6.5 6.5 0 0 1-6.5 6.5h-16A6.5 6.5 0 0 1 4 30V10a6.5 6.5 0 0 1 6-6.5Z"
        fill="var(--accent-strong)"
      />
      <path d="M25 3.5V9a2.5 2.5 0 0 0 2.5 2.5H33" fill="var(--accent-wash)" />
      <path
        d="M25 3.5V9a2.5 2.5 0 0 0 2.5 2.5H33"
        stroke="var(--accent-strong)"
        strokeWidth="1.2"
      />
      <path
        d="M12.5 27V16m0 5.2c1.8-3.7 3.7-5.5 6.5-5.5 3.2 0 4.4 2.1 4.4 5.3v6"
        stroke="var(--on-accent)"
        strokeWidth="2.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="28.2" cy="27" r="1.6" fill="var(--on-accent)" />
    </svg>
  );
}
