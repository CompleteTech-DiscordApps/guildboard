import { defineConfig } from "vite";

export default defineConfig({
  envPrefix: "GUILDBOARD_PUBLIC_",
  esbuild: { jsx: "automatic" },
  server: { host: "127.0.0.1", allowedHosts: ["localhost"], fs: { strict: true } },
  build: { outDir: "../../engineering-build/activity", emptyOutDir: true, sourcemap: false },
});
