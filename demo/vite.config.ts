import preact from "@preact/preset-vite";
import { defineConfig } from "vite-plus";

export default defineConfig({
  base: "./",
  plugins: [preact()],
  server: {
    port: 5173,
  },
});
