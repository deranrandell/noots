export function serverOrigin(value, { allowLocalHttp = false } = {}) {
  const url = new URL(value);
  const localHttp = allowLocalHttp && url.protocol === 'http:'
    && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((!localHttp && url.protocol !== 'https:') || url.username || url.password
    || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Set electron/server-url.json to the HTTPS origin of your noot server (local HTTP is for unpackaged development only)');
  }
  return url.origin;
}

export function windowOptions() {
  return {
    width: 1280, height: 800, minWidth: 720, minHeight: 500, show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: true },
  };
}

export function externalUrl(value, origin) {
  try {
    const url = new URL(value);
    return url.origin !== origin && ['https:', 'http:', 'mailto:'].includes(url.protocol);
  } catch { return false; }
}

export function allowedNavigation(value, origin) {
  try { return new URL(value).origin === origin; }
  catch { return false; }
}
