/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        paytm: {
          blue: '#00baf2',
          darkBlue: '#002e6e',
          lightBlue: '#eefbfe',
          accent: '#002970',
        }
      }
    },
  },
  plugins: [],
}
