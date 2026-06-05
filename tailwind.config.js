/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './app/**/*.{js,jsx,ts,tsx}',
    './components/**/*.{js,jsx,ts,tsx}',
    './context/**/*.{js,jsx,ts,tsx}',
  ],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        background: '#0F0F0F',
        surface: '#161618',
        'surface-elevated': '#1B1B1E',
        border: '#242427',
        accent: '#3B82F6',
        'accent-hover': '#2563eb',
        muted: '#7A7A7E',
        gold: '#E8B54D',
      },
    },
  },
  plugins: [],
}
