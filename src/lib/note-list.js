// Query parameters for GET /api/notes from the sidebar's filters. The trash,
// archive and favourites views are separate lists, each asked for by its own
// flag; tags only narrow the main list.
const FLAGGED_VIEWS = ['trash', 'archived', 'favorites'];

export function noteListParams({ query, view, selectedTags }) {
  const params = new URLSearchParams();
  if (query.trim()) params.set('q', query.trim());
  if (FLAGGED_VIEWS.includes(view)) params.set(view, '1');
  else for (const tag of selectedTags) params.append('tag', tag);
  return params;
}
