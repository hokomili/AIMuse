// This small entry owns usable HTML before React or its recovery boundary can load.
const fallback = document.getElementById('editor-startup');
const title = fallback?.querySelector<HTMLElement>('#editor-startup-title');
const detail = fallback?.querySelector<HTMLElement>('#editor-startup-detail');
const reload = fallback?.querySelector<HTMLAnchorElement>('a');
let current = true;
const retire = () => { current = false; };
window.addEventListener('pagehide', retire, { once: true });

void import('./main').catch(() => {
  if (!current || !fallback?.isConnected || document.getElementById('editor-startup') !== fallback || !title || !detail) return;
  title.textContent = 'The editor could not start';
  detail.textContent = 'Reload editor to try again. Playback and agent work may still be running.';
  if (document.hasFocus() && (document.activeElement === document.body || fallback.contains(document.activeElement))) reload?.focus();
}).finally(() => { window.removeEventListener('pagehide', retire); });

export {};
