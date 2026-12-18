/** Zonal Edge palette. Old class names (indigo, emerald, slate...) map onto it. */
const violet = { 50: '#F3F0FF', 100: '#E6E0FF', 200: '#D5CCFF', 300: '#BBAAFF', 400: '#A996FF', 500: '#7C5CFF', 600: '#6D4AFF', 700: '#5A38E0', 800: '#3B3168', 900: '#241C4A', 950: '#151029' }
const bull = { 50: '#E6FBF5', 100: '#C4F6E7', 200: '#94EFD3', 300: '#5FE8C1', 400: '#2BD9A8', 500: '#17B98D', 600: '#0E7C5E', 700: '#0B6650', 800: '#0D3F38', 900: '#0D2C2A', 950: '#091C1B' }
const bear = { 50: '#FFF0F3', 100: '#FFDCE3', 200: '#FFC0CB', 300: '#FF9DB0', 400: '#FF7D93', 500: '#FF6680', 600: '#C93A55', 700: '#A22C44', 800: '#5C1F33', 900: '#351726', 950: '#220E18' }
const warn = { 50: '#FFF6EA', 100: '#FFE9CC', 200: '#FFD7A3', 300: '#FFC27A', 400: '#FFAE52', 500: '#F29A36', 600: '#A85F10', 700: '#86490A', 800: '#553110', 900: '#33240F', 950: '#1F1609' }
const liq = { 50: '#EEF6FF', 100: '#D9EBFF', 200: '#BADBFF', 300: '#95C8FF', 400: '#6DB3FF', 500: '#4C8DFF', 600: '#3A62F0', 700: '#2C4CC2', 800: '#1E3478', 900: '#14234F', 950: '#0D1733' }
const ink = { 50: '#F7F6FC', 100: '#EEECF8', 200: '#DAD6EA', 300: '#C6C1DD', 400: '#A9A4C4', 500: '#8F89AE', 600: '#6F6892', 700: '#332D4F', 800: '#1B172C', 900: '#100E1B', 950: '#08070F' }

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: ["class"],
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', '"Segoe UI"', 'system-ui', 'sans-serif'],
      },
      colors: {
        indigo: violet,
        violet,
        purple: violet,
        emerald: bull,
        green: bull,
        rose: bear,
        red: bear,
        pink: bear,
        amber: warn,
        yellow: warn,
        orange: warn,
        sky: liq,
        blue: liq,
        cyan: liq,
        slate: ink,
        zinc: ink,
        gray: ink,
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive) / <alpha-value>)",
          foreground: "hsl(var(--destructive-foreground) / <alpha-value>)",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        sidebar: {
          DEFAULT: "hsl(var(--sidebar-background))",
          foreground: "hsl(var(--sidebar-foreground))",
          primary: "hsl(var(--sidebar-primary))",
          "primary-foreground": "hsl(var(--sidebar-primary-foreground))",
          accent: "hsl(var(--sidebar-accent))",
          "accent-foreground": "hsl(var(--sidebar-accent-foreground))",
          border: "hsl(var(--sidebar-border))",
          ring: "hsl(var(--sidebar-ring))",
        },
      },
      borderRadius: {
        xl: "calc(var(--radius) + 4px)",
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
        xs: "calc(var(--radius) - 6px)",
      },
      boxShadow: {
        xs: "0 1px 2px 0 rgb(0 0 0 / 0.05)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "caret-blink": {
          "0%,70%,100%": { opacity: "1" },
          "20%,50%": { opacity: "0" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "caret-blink": "caret-blink 1.25s ease-out infinite",
      },
    },
  },
  plugins: [require("tailwindcss-animate")],
}