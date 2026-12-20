/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        // Same blue as the website dashboard
        primary: {
          50: '#eff6ff', 100: '#dbeafe', 200: '#bfdbfe', 300: '#93c5fd', 400: '#60a5fa',
          500: '#3b82f6', 600: '#2563eb', 700: '#1d4ed8', 800: '#1e40af', 900: '#1e3a8a'
        },
        // NavGurukul brand pink (app icon)
        brand: { 50: '#fff1f6', 100: '#ffe0ec', 500: '#ec0f63', 600: '#d40a57' }
      }
    }
  },
  plugins: []
};
