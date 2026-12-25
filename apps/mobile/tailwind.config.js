/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./app/**/*.{js,jsx,ts,tsx}', './src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eff8f5',
          100: '#d9f0e7',
          200: '#b4e2d2',
          300: '#83ceb5',
          400: '#52b597',
          500: '#2b9478',
          600: '#207a64',
          700: '#1a6252',
          800: '#174e43',
          900: '#143f37',
        },
      },
    },
  },
  plugins: [],
};
