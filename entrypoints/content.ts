import { browser } from 'wxt/browser';
import type { PageAnalysis } from '@/utils/agent';
import {
  respondWith,
  sendMessage,
  type MessageResponse,
  type PageReport,
  type TabMessage,
} from '@/utils/messages';
import { serializePage } from '@/utils/page-snapshot';
import { screenshotBytes, type Screenshot } from '@/utils/screenshot';

/** 把分析结果打印到页面控制台，便于开发期核对抽取质量。 */
function logAnalysis(analysis: PageAnalysis): void {
  console.group('[GetTopic] 页面分析');
  console.log(analysis.isQuizPage ? '判定：答题页面' : '判定：非答题页面', '—', analysis.reason);
  if (analysis.title) console.log('试卷：', analysis.title);
  if (analysis.questions.length > 0) {
    console.log(`题目数：${analysis.questions.length}`);
    console.table(
      analysis.questions.map((q) => ({
        题号: q.index ?? '',
        类型: q.type,
        分值: q.score ?? '',
        题干: q.stem,
        选项: q.options.map((o) => `${o.label}. ${o.text}`).join(' | '),
        其他: Object.entries(q.extra)
          .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join('、') : String(v)}`)
          .join(' | '),
        答案: q.answer ?? '',
      })),
    );
  }
  console.log('原始结果：', analysis);
  console.groupEnd();
}

type BadgeStatus = 'idle' | 'running' | 'done' | 'error';

const BADGE_CSS = `
:host { all: initial; }
.badge {
  position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
  display: inline-flex; align-items: center; gap: 8px;
  padding: 8px 12px 8px 10px; border-radius: 999px;
  font: 500 12px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  color: #1f2329; background: #fff; border: 1px solid #e5e6eb;
  box-shadow: 0 4px 16px rgba(0,0,0,.12); cursor: pointer; user-select: none;
  transition: transform .15s, box-shadow .15s; max-width: 320px;
}
.badge:hover { transform: translateY(-1px); box-shadow: 0 6px 20px rgba(0,0,0,.16); }
.badge[data-status="running"] { cursor: progress; }
.dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: #9aa3af; }
[data-status="running"] .dot { background: #1677ff; animation: pulse 1s ease-in-out infinite; }
[data-status="done"] .dot { background: #3fa266; }
[data-status="error"] .dot { background: #c9363e; }
.text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hint { color: #646a73; font-weight: 400; }
@keyframes pulse { 0%,100% { opacity: 1; transform: scale(1);} 50% { opacity: .4; transform: scale(.7);} }
@media (prefers-color-scheme: dark) {
  .badge { color: #e7eaf0; background: #181b21; border-color: #303640; box-shadow: 0 4px 16px rgba(0,0,0,.5); }
  .hint { color: #9aa3af; }
}
`;

/** 页面右下角悬浮状态按钮，Shadow DOM 隔离样式。 */
function mountBadge(onClick: () => void) {
  const host = document.createElement('gettopic-badge');
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = BADGE_CSS;
  const button = document.createElement('button');
  button.className = 'badge';
  button.type = 'button';
  const dot = document.createElement('span');
  dot.className = 'dot';
  const text = document.createElement('span');
  text.className = 'text';
  const hint = document.createElement('span');
  hint.className = 'hint';
  button.append(dot, text, hint);
  button.addEventListener('click', onClick);
  root.append(style, button);
  document.documentElement.appendChild(host);

  return {
    set(status: BadgeStatus, label: string, extra = '', title = '') {
      button.dataset.status = status;
      text.textContent = label;
      hint.textContent = extra;
      button.title = title;
    },
    /** 截图期间隐藏，避免按钮进入画面。 */
    setHidden(hidden: boolean) {
      host.style.display = hidden ? 'none' : '';
    },
    remove() {
      host.remove();
    },
  };
}

/** 隐藏悬浮按钮 → 等一帧让浏览器重绘 → 由 background 截取可视区域。失败不阻断抽题。 */
async function captureScreenshot(badge: { setHidden(hidden: boolean): void }): Promise<Screenshot | null> {
  badge.setHidden(true);
  try {
    const repainted = Promise.withResolvers<void>();
    requestAnimationFrame(() => requestAnimationFrame(() => repainted.resolve()));
    await repainted.promise;
    const dataUrl = await sendMessage({ type: 'tab:capture' });
    return {
      dataUrl,
      mimeType: 'image/jpeg',
      width: Math.round(window.innerWidth * window.devicePixelRatio),
      height: Math.round(window.innerHeight * window.devicePixelRatio),
      capturedAt: new Date().toISOString(),
    };
  } catch (error) {
    console.warn('[GetTopic] 截图失败：', error instanceof Error ? error.message : error);
    return null;
  } finally {
    badge.setHidden(false);
  }
}

function logScreenshot(screenshot: Screenshot | null): void {
  if (!screenshot) {
    console.log('[GetTopic] 截图：无');
    return;
  }
  const kb = (screenshotBytes(screenshot.dataUrl) / 1024).toFixed(1);
  console.log(`[GetTopic] 截图：${screenshot.width}×${screenshot.height}，${kb} KB`);
  // 用 CSS 背景在控制台内联预览缩略图。
  const previewWidth = 320;
  const previewHeight = Math.round((previewWidth * screenshot.height) / screenshot.width);
  console.log(
    '%c ',
    `font-size:1px;padding:${previewHeight / 2}px ${previewWidth / 2}px;background:url(${screenshot.dataUrl}) no-repeat;background-size:contain;`,
  );
}

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  main(ctx) {
    let inFlight: Promise<PageReport> | null = null;

    const badge = mountBadge(() => {
      void run().catch(() => {});
    });
    badge.set('idle', 'GetTopic', '未检测 · 点击检测', '点击检测当前页面是否为答题页面（也可用快捷键）');
    ctx.onInvalidated(() => badge.remove());

    // 同一时间只跑一次；按钮/快捷键/popup 重复触发共用同一请求。
    const run = (): Promise<PageReport> => {
      if (inFlight) return inFlight;
      inFlight = (async () => {
        badge.set('running', '检测中…', '', '正在截图并采集页面');
        const screenshot = await captureScreenshot(badge);
        badge.set('running', '检测中…', '', '正在请求 AI');
        const snapshot = serializePage(document);
        console.log(
          `[GetTopic] 已采集页面：${snapshot.html.length} 字符${snapshot.truncated ? '（已截断）' : ''}，正在请求 AI…`,
        );
        const analysis = await sendMessage({ type: 'agent:analyze', snapshot });
        logAnalysis(analysis);
        logScreenshot(screenshot);
        const report: PageReport = { url: snapshot.url, title: snapshot.title, analysis, screenshot };

        if (analysis.isQuizPage && analysis.questions.length > 0) {
          badge.set('running', '提交中…', '', '正在提交到云端考场');
          try {
            const { reportId, questionIds } = await sendMessage({ type: 'cloud:submit', report });
            console.log('[GetTopic] 已提交云端', { reportId, questionIds });
            badge.set(
              'done',
              `答题页面 · ${analysis.questions.length} 题 · 已提交`,
              '· 点击重新检测',
              `${analysis.reason}\n题目详情与截图见控制台`,
            );
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            console.warn('[GetTopic] 未提交：', message);
            badge.set(
              'done',
              `答题页面 · ${analysis.questions.length} 题`,
              '· 点击重新检测',
              `${analysis.reason}\n未提交：${message}\n题目详情与截图见控制台`,
            );
          }
        } else {
          badge.set(
            'done',
            analysis.isQuizPage ? `答题页面 · ${analysis.questions.length} 题` : '非答题页面',
            '· 点击重新检测',
            `${analysis.reason}\n题目详情与截图见控制台`,
          );
        }
        return report;
      })()
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          console.error('[GetTopic] 检测失败：', message);
          badge.set('error', '检测失败', '· 点击重试', message);
          throw error;
        })
        .finally(() => {
          inFlight = null;
        });
      return inFlight;
    };

    browser.runtime.onMessage.addListener(
      (message: TabMessage, _sender, sendResponse: (r: MessageResponse<unknown>) => void) => {
        if (message.type !== 'page:analyze') return;
        return respondWith(run(), sendResponse);
      },
    );
  },
});
