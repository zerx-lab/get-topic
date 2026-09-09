import base from "./vite.config";

export default {
  ...base,
  server: {
    port: 5199,
    strictPort: true,
    proxy: {
      "/api/": { target: "http://localhost:18080", changeOrigin: true },
      "/uploads/": { target: "http://localhost:18080", changeOrigin: true },
    },
  },
};
