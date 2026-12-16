/** Tailwind is compiled at build time (never the CDN in production). */
module.exports = {
  content: ['./src/index.html', './src/modules/**/*.js'],
  theme: {
    extend: {
      fontFamily: {
        display: ['Plus Jakarta Sans', 'system-ui', 'sans-serif'],
        sans: ['Inter', 'system-ui', 'sans-serif']
      },
      colors: {
        navy: { 800: '#1E293B', 900: '#0F172A', 950: '#090E1A' },
        brand: {
          50: '#F0FDFA',
          100: '#CCFBF1',
          200: '#99F6E4',
          400: '#2DD4BF',
          500: '#14B8A6',
          600: '#0D9488',
          700: '#0F766E',
          800: '#115E59'
        }
      }
    }
  }
};
