import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const hosted = mode === "hosted";
  return {
    base: hosted ? "/app/" : "/",
    plugins: [react()],

    // The production owner workspace loads its built shell and assets from the
    // same-origin `/app/` paths. Stable names are versioned by the immutable
    // S3 release prefix and keep the owner-auth shell lock-step with the build.
    build: hosted ? {
      rollupOptions: {
        output: {
          entryFileNames: "assets/index.mjs",
          chunkFileNames: "assets/[name].mjs",
          assetFileNames: "assets/[name][extname]",
        },
      },
    } : undefined,

    // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
    //
    // 1. prevent vite from obscuring rust errors
    clearScreen: false,
    // 2. tauri expects a fixed port, fail if that port is not available
    server: {
      port: 1420,
      strictPort: true,
      host: host || false,
      hmr: host
        ? {
            protocol: "ws",
            host,
            port: 1421,
          }
        : undefined,
      watch: {
        // 3. tell vite to ignore watching `src-tauri`
        ignored: ["**/src-tauri/**"],
      },
    },
  };
});
