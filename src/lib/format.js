export const shortDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined,
    { month: 'short', day: 'numeric', year: 'numeric' });
};

export const dateLabel = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString(undefined,
    { dateStyle: 'medium', timeStyle: 'short' });
};

export const imageFiles = (files) => [...(files || [])].filter((file) =>
  ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.type));

// "1 note", "3 notes". Pass the plural form when it is not just singular + "s".
export const plural = (count, singular, pluralForm = `${singular}s`) =>
  `${count} ${count === 1 ? singular : pluralForm}`;
