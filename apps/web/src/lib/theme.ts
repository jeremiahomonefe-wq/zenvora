export type Theme = 'system' | 'light' | 'dark';
export const getTheme = () => (localStorage.getItem('zv_theme') as Theme) || 'system';
const media = matchMedia('(prefers-color-scheme: dark)');
export function applyTheme(t: Theme = getTheme()) {
  localStorage.setItem('zv_theme', t);
  document.documentElement.classList.toggle('dark', t === 'dark' || (t === 'system' && media.matches));
}
media.addEventListener('change', () => applyTheme());
