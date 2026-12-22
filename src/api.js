let csrfToken = '';
export const setCsrfToken = (value) => {
  csrfToken = value || '';
};
export const currentAccount = () => request('/api/auth/me');
export const authConfig = () => request('/api/auth/config');
export const signIn = (email, password) =>
  request('/api/auth/login', { method: 'POST', body: { email, password } });
export const signUp = (email, password) =>
  request('/api/auth/register', { method: 'POST', body: { email, password } });
export const signOut = () => request('/api/auth/logout', { method: 'POST' });

export const noteUrl = (id) => `/api/notes/${encodeURIComponent(id)}`;

export async function request(path, { method = 'GET', body, headers = {} } = {}) {
  const response = await fetch(path, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(!['GET', 'HEAD'].includes(method) && csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const error = new Error(data.error || `Request failed (${response.status})`);
    error.status = response.status;
    error.data = data;
    if (response.status === 401 && !path.startsWith('/api/auth/'))
      window.dispatchEvent(new Event('noot:auth-expired'));
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

export async function requestOrNull(path) {
  try {
    return await request(path);
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

// `params` is a URLSearchParams, see noteListParams in lib/note-list.js.
export const listNotes = (params) => request(`/api/notes${params.size ? `?${params}` : ''}`);
export const getNote = (id) => request(noteUrl(id));
export const getNoteOrNull = (id) => requestOrNull(noteUrl(id));
export const createNote = (body) => request('/api/notes', { method: 'POST', body });
export const findNoteByTitle = (title) =>
  requestOrNull(`/api/notes/lookup?title=${encodeURIComponent(title)}`);

export const updateNote = (id, body, revision) =>
  request(noteUrl(id), {
    method: 'PUT',
    body,
    headers: revision ? { 'If-Match': `"${revision}"` } : {},
  });

const postNoteAction = (id, action) => request(`${noteUrl(id)}/${action}`, { method: 'POST' });
export const recoverNote = (id) => postNoteAction(id, 'recover');
export const archiveNote = (id) => postNoteAction(id, 'archive');
export const unarchiveNote = (id) => postNoteAction(id, 'unarchive');
export const trashNote = (id) => request(noteUrl(id), { method: 'DELETE' });
export const purgeNote = (id) => request(`${noteUrl(id)}/forever`, { method: 'DELETE' });
export const getBacklinks = (id) => request(`${noteUrl(id)}/backlinks`);

const revisionUrl = (noteId, revisionId) =>
  `${noteUrl(noteId)}/history/${encodeURIComponent(revisionId)}`;
export const getNoteHistory = (id) => request(`${noteUrl(id)}/history`);
export const restoreNoteVersion = (id, revisionId) =>
  request(`${noteUrl(id)}/restore`, { method: 'POST', body: { revisionId } });
export const keepNoteVersion = (id, revisionId, name) =>
  request(`${revisionUrl(id, revisionId)}/keep`, { method: 'POST', body: { name } });
export const unkeepNoteVersion = (id, revisionId) =>
  request(`${revisionUrl(id, revisionId)}/keep`, { method: 'DELETE' });

export const getPreferences = () => request('/api/preferences');
export const updateUserPreferences = (patch) =>
  request('/api/preferences', { method: 'PATCH', body: patch });
export const updateNotePreferences = (id, patch) =>
  request(`${noteUrl(id)}/preferences`, { method: 'PATCH', body: patch });
export const importPreferences = (preferences) =>
  request('/api/preferences/import', { method: 'POST', body: preferences });

export const listTags = () => request('/api/tags');
export const listTitles = () => request('/api/titles');
export const listTasks = () => request('/api/tasks');
export const emptyTrash = () => request('/api/trash', { method: 'DELETE' });

export const importBackup = (data) => request('/api/import', { method: 'POST', body: data });
// The backup as { blob, filename }, ready to hand to the browser as a download.
export async function downloadBackup() {
  const response = await fetch('/api/export');
  if (!response.ok) throw new Error('Could not export notes');
  const disposition = response.headers.get('Content-Disposition') || '';
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] || 'noot-backup.json';
  return { blob: await response.blob(), filename };
}

export async function uploadImage(file) {
  const response = await fetch('/api/attachments', {
    method: 'POST',
    headers: { 'Content-Type': file.type, 'X-CSRF-Token': csrfToken },
    body: file,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || `Could not upload ${file.name}`);
  }
  return response.json();
}
