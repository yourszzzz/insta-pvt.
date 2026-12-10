import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        ink: "#000000",
        panel: "#111113",
        line: "#252528",
        rose: "#d9a09a",
        muted: "#909096",
      },
      fontFamily: { sans: ["-apple-system", "BlinkMacSystemFont", "Segoe UI", "sans-serif"] },
      boxShadow: { glow: "0 0 32px rgb(217 160 154 / 0.13)" },
    },
  },
  plugins: [],
};

export default config;
