// Screens live in the URL (#/history), so the phone's back button moves between them.
export const viewFromHash = () => decodeURIComponent(location.hash.replace(/^#\/?/, '')) || 'home';
export function navigate(v: string) {
  if (v === viewFromHash()) return;
  if (history.state?.prev === v) history.back(); // an in-app "back" goes back, instead of stacking a new entry
  else history.pushState({ prev: viewFromHash() }, '', v === 'home' ? '/' : '#/' + encodeURIComponent(v));
  dispatchEvent(new Event('zv:nav'));
}
let install: any = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); install = e; });
export const canInstall = () => !!install;
export async function promptInstall() { await install?.prompt(); install = null; }
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches;
export function registerWorker() { if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {}); }
