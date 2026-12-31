import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const api = process.env.PIGGYBENKI_API ?? "http://localhost:8080";

export default defineConfig({
  plugins: [react(), tailwind()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { port: Number(process.env.WEB_PORT ?? 5173), strictPort: true, proxy: { "/api": api } },
  // Fonts stay files, because the content policy does not allow them inside the stylesheet.
  build: { chunkSizeWarningLimit: 700, assetsInlineLimit: 0 },
});
