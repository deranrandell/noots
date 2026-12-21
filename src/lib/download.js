// Save a blob as a file by clicking a temporary link, the only way to name a
// download the page made itself. The object URL is revoked a moment later
// because revoking it straight away can cancel the download.
export function saveBlobAs(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
