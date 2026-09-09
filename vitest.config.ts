import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

// WxtVitest 提供 fake-browser（storage/runtime）与 `@/` 别名，让 utils 里依赖
// `storage.defineItem` 的模块可以在 Node 下被导入；它不套用 wxt.config 的 vite 钩子，
// 所以 `define` 需在此重复声明。
export default defineConfig({
  plugins: [WxtVitest()],
  define: { __CLOUD_BASE_URL__: JSON.stringify('http://localhost:8080') },
  test: {
    dir: 'utils',
  },
});
