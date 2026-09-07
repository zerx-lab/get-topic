import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

// See https://wxt.dev/api/config.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: 'GetTopic',
    description: '识别答题页面并通过 AI 抽取题目，提交到 GetTopic 云端考场',
    permissions: ['storage'],
    host_permissions: ['<all_urls>'],
    commands: {
      'analyze-page': {
        suggested_key: { default: 'Alt+Shift+G' },
        description: '检测当前页面并抽取题目',
      },
    },
  },
});
