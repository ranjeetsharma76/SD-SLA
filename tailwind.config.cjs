/** Tailwind is compiled at build time (never the CDN in production). */
module.exports = {
  content: ['./src/index.html'],
  theme: {
    extend: {
      fontFamily: {
        display: ['Plus Jakarta Sans', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'system-ui', 'sans-serif']
      },
      colors: {
        navy: { 800: '#253858', 900: '#172B4D', 950: '#091E42' },
        brand: { 50: '#E9F2FF', 100: '#CCE0FF', 400: '#579DFF', 500: '#1D7AFC', 600: '#0C66E4', 700: '#0055CC' }
      }
    }
  }
};
