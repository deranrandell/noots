const STYLES = [
  ['table', 'border-collapse:collapse;margin:1em 0'],
  ['th, td', 'padding:6px 10px;border:1px solid #c8c8c8'],
  ['th', 'background:#f0f0f0;font-weight:600'],
  ['pre', 'margin:1em 0;padding:12px 14px;border:1px solid #d8d8d8;border-radius:6px;background:#f5f5f5;white-space:pre-wrap'],
  [':not(pre) > code', 'padding:.1em .3em;border-radius:3px;background:#f0f0f0'],
  ['blockquote', 'margin:1em 0;padding-left:1em;border-left:3px solid #9a9a9a;color:#555'],
  ['img', 'max-width:100%;height:auto'],
];
const imageLabel = (alt, missing = false) => `[${missing ? 'Missing image' : 'Image'}${alt ? `: ${alt}` : ''}]`;
const dataUrl = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

export async function copyFormattedNote(draft, preview) {
  if (typeof ClipboardItem !== 'function' || !navigator.clipboard?.write) {
    throw new Error('This browser cannot copy formatted text');
  }
  const article = preview.cloneNode(true);
  if (draft.renderType === 'latex') for (const math of article.querySelectorAll('.katex')) {
    const image = math.querySelector('img');
    const semantic = math.querySelector('math');
    if (image) math.replaceWith(image.cloneNode(true));
    else if (semantic) math.replaceWith(semantic.cloneNode(true));
  }
  for (const block of article.querySelectorAll('.code-block')) block.replaceWith(block.querySelector('pre') ?? '');
  for (const box of article.querySelectorAll('li.task > input[type="checkbox"]')) box.replaceWith(box.checked ? '☑' : '☐');
  for (const link of article.querySelectorAll('a.wikilink')) link.replaceWith(link.textContent);
  for (const link of article.querySelectorAll('a')) { link.removeAttribute('target'); link.removeAttribute('rel'); }
  for (const img of article.querySelectorAll('img')) {
    const url = new URL(img.getAttribute('src'), location.href);
    const alt = img.getAttribute('alt') || '';
    if (url.origin === location.origin && url.pathname.startsWith('/attachments/')) {
      img.src = url.href;
      img.removeAttribute('loading');
      img.removeAttribute('referrerpolicy');
    } else if (img.closest('a')) img.replaceWith(imageLabel(alt));
    else { const link = document.createElement('a'); link.href = url.href; link.textContent = imageLabel(alt); img.replaceWith(link); }
  }
  for (const [selector, css] of STYLES) for (const element of article.querySelectorAll(selector)) {
    element.setAttribute('style', `${css};${element.getAttribute('style') || ''}`);
  }
  for (const element of article.querySelectorAll('[class]')) if (element.tagName !== 'CODE') element.removeAttribute('class');
  const heading = document.createElement('h1'); heading.textContent = draft.title || 'Untitled'; article.prepend(heading);
  let missing = 0;
  const html = Promise.all([...article.querySelectorAll('img')].map(async (img) => {
    try {
      const response = await fetch(img.src);
      if (!response.ok || !(response.headers.get('Content-Type') || '').startsWith('image/')) throw new Error('Not an image');
      img.src = await dataUrl(await response.blob());
    } catch {
      missing++;
      const mark = document.createElement('strong'); mark.textContent = imageLabel(img.getAttribute('alt') || '', true);
      img.replaceWith(mark);
    }
  })).then(() => new Blob([`<!doctype html><meta charset="utf-8">${article.innerHTML}`], { type: 'text/html' }));
  const plain = `# ${draft.title || 'Untitled'}\n\n${draft.body.replace(
    /!\[([^\]]*)\]\(\s*\/attachments\/[^)\s]+(?:\s+"[^"]*")?\s*\)/g, (_, alt) => imageLabel(alt))}`;
  await navigator.clipboard.write([new ClipboardItem({
    'text/html': html,
    'text/plain': Promise.resolve(new Blob([plain], { type: 'text/plain' })),
  })]);
  return missing;
}
