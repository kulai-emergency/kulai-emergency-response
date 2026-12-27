import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// base "./" keeps every path relative, so the built site works from any folder or GitHub Pages sub-path.
export default defineConfig({
  base: "./",
  plugins: [react()],
  build: { outDir: "dist", chunkSizeWarningLimit: 1500 },
});
