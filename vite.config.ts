import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "@tailwindcss/vite";
export default defineConfig({
  plugins: [react(), tailwind()],
  build: {
    rollupOptions: {
      input: {
        dashboard: "index.html",
        popup: "popup.html",
        sidepanel: "sidepanel.html",
        options: "options.html",
        background: "src/background/index.ts",
      },
      output: { entryFileNames: "[name].js" },
    },
  },
});
