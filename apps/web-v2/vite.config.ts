import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// Served under /v2/ next to the old UI. Same /api proxy as apps/web, also for
// `vite preview`, so a production build can be tried locally.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const proxy = {
    "/api": {
      target: env.VITE_API_TARGET || "http://127.0.0.1:8765",
      changeOrigin: true,
      rewrite: (p: string) => p.replace(/^\/api/, ""),
    },
  };
  return {
    base: "/v2/",
    plugins: [react()],
    server: { port: 5174, proxy },
    preview: { port: 5174, proxy },
  };
});
