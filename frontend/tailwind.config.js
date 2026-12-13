/** @type {import('tailwindcss').Config} */
const animatePlugin = (() => {
  try {
    return require("tailwindcss-animate")
  } catch {
    return undefined
  }
})()

export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      screens: {
        // Height-based breakpoints (laptops with small screens, browser zoom, landscape tablets)
        short: { raw: '(max-height: 760px)' },
        tiny: { raw: '(max-height: 620px)' },
      },
      colors: {
        primary: {
          50: '#eff6ff',
          100: '#dbeafe',
          200: '#bfdbfe',
          300: '#93c5fd',
          400: '#60a5fa',
          500: '#3b82f6',
          600: '#2563eb',
          700: '#1d4ed8',
          800: '#1e40af',
          900: '#1e3a8a',
        }
      }
    },
  },
  plugins: animatePlugin ? [animatePlugin] : [],
}
