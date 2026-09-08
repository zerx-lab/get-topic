import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

// WxtVitest 提供 fake-browser（storage/runtime）与 `@/` 别名，让 utils 里依赖
// `storage.defineItem` 的模块可以在 Node 下被导入。
export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    dir: 'utils',
  },
});
