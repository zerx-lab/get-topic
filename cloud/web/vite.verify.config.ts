import { mergeConfig } from "vite";

import base from "./vite.config";

export default mergeConfig(base, {
  server: {
    port: 5174,
    proxy: {
      "/api/": { target: "http://localhost:8081", changeOrigin: true },
      "/uploads/": { target: "http://localhost:8081", changeOrigin: true },
    },
  },
});
