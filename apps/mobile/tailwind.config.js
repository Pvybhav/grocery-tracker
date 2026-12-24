/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./app/**/*.{js,jsx,ts,tsx}', './src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#eff7eb',
          100: '#deeed5',
          500: '#5b8c46',
          600: '#477537',
          900: '#1e3520',
        },
      },
    },
  },
  plugins: [],
};
