import { browser } from 'wxt/browser';
import type { PageAnalysis } from '@/utils/agent';
import { respondWith, sendMessage, type MessageResponse, type TabMessage } from '@/utils/messages';
import { serializePage } from '@/utils/page-snapshot';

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
        答案: q.answer ?? '',
      })),
    );
  }
  console.log('原始结果：', analysis);
  console.groupEnd();
}

async function analyzeCurrentPage(): Promise<PageAnalysis> {
  const snapshot = serializePage(document);
  console.log(
    `[GetTopic] 已采集页面：${snapshot.html.length} 字符${snapshot.truncated ? '（已截断）' : ''}，正在请求 AI…`,
  );
  const analysis = await sendMessage({ type: 'agent:analyze', snapshot });
  logAnalysis(analysis);
  return analysis;
}

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  main() {
    browser.runtime.onMessage.addListener(
      (message: TabMessage, _sender, sendResponse: (r: MessageResponse<unknown>) => void) => {
        if (message.type !== 'page:analyze') return;
        return respondWith(analyzeCurrentPage(), sendResponse);
      },
    );
  },
});
