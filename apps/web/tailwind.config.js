export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: { extend: {
    colors: { acc: { DEFAULT: '#0e8f7e', deep: '#0a6d60', glow: '#2fd1b9' }, ink: '#0c0d0e', paper: '#f7f7f5', night: '#000000', panel: '#121515' },
    fontFamily: { sans: ['"Avenir Next"', '"Segoe UI"', 'system-ui', 'sans-serif'] },
    boxShadow: { lift: '0 14px 28px -14px rgb(0 0 0 / .55)' },
  } },
};
