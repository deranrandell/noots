export const PAGE_FORMAT_OPTIONS = [
  { value: 'default', label: 'Default' },
  { value: 'a4', label: 'A4' },
  { value: 'a4-landscape', label: 'A4 landscape' },
  { value: 'letter', label: 'US Letter' },
  { value: 'a5', label: 'A5' },
];

export const PAGE_FORMATS = PAGE_FORMAT_OPTIONS.map((option) => option.value);

export const pageFormatOrDefault = (value) => (PAGE_FORMATS.includes(value) ? value : 'default');
