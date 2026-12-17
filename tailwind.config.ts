import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "var(--background)",
        foreground: "var(--foreground)",
        // Donetella charcoal (logo colour #373435 = 700), warm-neutral so it reads apart from slate.
        brand: {
          50: "#f7f6f6",
          100: "#eeeded",
          200: "#dddbdb",
          300: "#c2bfc0",
          400: "#9a9697",
          500: "#6e6a6b",
          600: "#454243",
          700: "#373435",
          800: "#2a2829",
          900: "#1f1d1e",
          950: "#141313",
        },
      },
    },
  },
  plugins: [],
};
export default config;
