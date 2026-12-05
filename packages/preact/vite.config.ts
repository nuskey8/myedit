import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: ["src/index.ts"],
    format: ["esm"],
    dts: true,
    clean: true,
    sourcemap: true,
    copy: [
      { from: "../../README.md", to: "." },
      { from: "../../LICENSE", to: "." },
    ],
    deps: {
      neverBundle: ["preact", "preact/hooks", "@myedit/core"],
    },
  },
});
