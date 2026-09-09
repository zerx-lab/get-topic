import { browser } from 'wxt/browser';
import type { PageAnalysis, PageNavigation } from '@/utils/analysis';
import { diffAnswers, readAnswers } from '@/utils/live/answers';
import { buildApplyPlan } from '@/utils/live/apply-answer';
import { clientLabel } from '@/utils/live/client-label';
import { applyActions, createDomAdapter, createDomResolver } from '@/utils/live/dom';
import { pageFingerprint } from '@/utils/live/fingerprint';
import { planNavigate } from '@/utils/live/navigate';
import { AnswerQueue, RemoteAnswerTracker } from '@/utils/live/queue';
import { stampRefs } from '@/utils/live/refs';
import type { LiveSessionRef } from '@/utils/live/storage';
import type { LiveQuestion } from '@/utils/live/types';
import {
  respondWith,
  sendMessage,
  type AnalyzeResult,
  type LiveAnswerDto,
  type LiveNavDto,
  type LiveSyncResult,
  type MessageResponse,
  type PageReport,
  type TabMessage,
} from '@/utils/messages';
import { serializePage } from '@/utils/page-snapshot';
import { screenshotBytes, type Screenshot } from '@/utils/screenshot';
import { applyTemplatesDetailed } from '@/utils/template/apply';
import { learnTemplates } from '@/utils/template/learn';
import { skeletonSignature } from '@/utils/template/skeleton';
import type { StoredTemplate } from '@/utils/template/types';

/** 把分析结果打印到页面控制台，便于开发期核对抽取质量。 */
function logAnalysis(analysis: PageAnalysis): void {
  console.group('[GetTopic] 页面分析');
  console.log(analysis.isQuizPage ? '判定：答题页面' : '判定：非答题页面', '—', analysis.reason);
  if (analysis.title) console.log('试卷：', analysis.title);
  if (analysis.questions.length > 0) {
    console.log(`题目数：${analysis.questions.length}`);
    console.table(
      analysis.questions.map((q) => ({
        题号: q.index,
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

type BadgeStatus = 'idle' | 'running' | 'done' | 'error' | 'paused';

const BADGE_CSS = `
:host { all: initial; }
.stack {
  position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
  display: flex; flex-direction: column; align-items: flex-end; gap: 8px;
  touch-action: none;
}
.stack.dragging { transition: none; }
.stack.dragging .badge { cursor: grabbing; }
/* 折叠态：横向双灯胶囊（左连接、右同步）；hover / 进行中 / 出错时展开成两行文字。 */
.pill {
  display: flex; flex-direction: row; align-items: stretch;
  padding: 4px; border-radius: 999px;
  background: #fff; border: 1px solid #e5e6eb;
  box-shadow: 0 2px 8px rgba(0,0,0,.08);
  transition: box-shadow .15s, border-color .15s;
}
.pill:hover { box-shadow: 0 6px 20px rgba(0,0,0,.16); }
.pill:hover, .pill[data-expanded] { flex-direction: column; border-radius: 14px; }
.pill[data-alert] { border-color: #c9363e; }
.badge {
  display: inline-flex; align-items: center; gap: 0;
  padding: 6px; border-radius: 999px; border: 0; background: transparent;
  font: 500 12px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  color: #1f2329; max-width: 320px; cursor: grab;
}
.badge:hover { background: rgba(0,0,0,.05); }
.badge[data-status="running"] { cursor: progress; }
.pill:hover .badge, .pill[data-expanded] .badge { gap: 8px; padding: 6px 10px 6px 6px; }
.dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: #9aa3af; }
[data-status="running"] .dot { background: #1677ff; animation: pulse 1s ease-in-out infinite; }
[data-status="done"] .dot { background: #3fa266; }
[data-status="error"] .dot { background: #c9363e; }
[data-status="paused"] .dot { background: #e6a23c; }
.text, .hint { display: none; white-space: nowrap; }
.pill:hover .text, .pill[data-expanded] .text,
.pill:hover .hint, .pill[data-expanded] .hint { display: inline; }
.text { overflow: hidden; text-overflow: ellipsis; }
.hint { color: #646a73; font-weight: 400; }
@keyframes pulse { 0%,100% { opacity: 1; transform: scale(1);} 50% { opacity: .4; transform: scale(.7);} }
.panel {
  max-width: 320px; max-height: 260px; overflow: auto;
  padding: 10px 12px; border-radius: 12px;
  font: 400 12px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  color: #1f2329; background: #fff; border: 1px solid #e5e6eb;
  box-shadow: 0 4px 16px rgba(0,0,0,.12);
}
.panel-row { padding: 2px 0; white-space: pre-wrap; word-break: break-word; }
.panel-row + .panel-row { border-top: 1px dashed #e5e6eb; }
@media (prefers-color-scheme: dark) {
  .pill { background: #181b21; border-color: #303640; box-shadow: 0 4px 16px rgba(0,0,0,.5); }
  .pill[data-alert] { border-color: #c9363e; }
  .badge { color: #e7eaf0; }
  .badge:hover { background: rgba(255,255,255,.08); }
  .hint { color: #9aa3af; }
  .panel { color: #e7eaf0; background: #181b21; border-color: #303640; box-shadow: 0 4px 16px rgba(0,0,0,.5); }
  .panel-row + .panel-row { border-top-color: #303640; }
}
`;

/** 状态离开 running/error 后，展开态再停留多久自动折叠。 */
const BADGE_COLLAPSE_DELAY_MS = 2500;

const BADGE_POS_KEY = 'gettopic:badge:pos';
const DRAG_THRESHOLD_PX = 4;

/** 悬浮按钮组可拖拽定位；位置存 localStorage（按 origin 隔离），刷新/切页保留。拖拽超过阈值后抑制本次 click，避免误触发按钮动作。 */
function installDrag(stack: HTMLElement): void {
  const clamp = (left: number, top: number) => {
    const rect = stack.getBoundingClientRect();
    const maxLeft = Math.max(0, window.innerWidth - rect.width);
    const maxTop = Math.max(0, window.innerHeight - rect.height);
    return { left: Math.min(Math.max(left, 0), maxLeft), top: Math.min(Math.max(top, 0), maxTop) };
  };
  const applyPosition = (left: number, top: number) => {
    stack.style.left = `${left}px`;
    stack.style.top = `${top}px`;
    stack.style.right = 'auto';
    stack.style.bottom = 'auto';
  };
  try {
    const saved = localStorage.getItem(BADGE_POS_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as { left: number; top: number };
      if (typeof parsed.left === 'number' && typeof parsed.top === 'number') {
        const { left, top } = clamp(parsed.left, parsed.top);
        applyPosition(left, top);
      }
    }
  } catch {
    // 位置存储损坏时忽略，回退到 CSS 默认右下角。
  }

  let dragging = false;
  let moved = false;
  let startX = 0;
  let startY = 0;
  let startLeft = 0;
  let startTop = 0;

  const onPointerMove = (event: PointerEvent) => {
    if (!dragging) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (!moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
      moved = true;
      stack.classList.add('dragging');
    }
    if (!moved) return;
    const { left, top } = clamp(startLeft + dx, startTop + dy);
    applyPosition(left, top);
  };
  const onPointerUp = (event: PointerEvent) => {
    if (!dragging) return;
    dragging = false;
    stack.classList.remove('dragging');
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    if (moved) {
      const rect = stack.getBoundingClientRect();
      try {
        localStorage.setItem(BADGE_POS_KEY, JSON.stringify({ left: rect.left, top: rect.top }));
      } catch {
        // 存储写入失败（隐私模式/配额）不影响本次拖拽结果。
      }
      // 拖拽刚结束的这次 click 是拖拽手势的一部分，需要吞掉，避免误触发按钮动作。
      const suppressClick = (clickEvent: MouseEvent) => {
        clickEvent.stopPropagation();
        clickEvent.preventDefault();
      };
      window.addEventListener('click', suppressClick, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', suppressClick, { capture: true }), 0);
    }
    event.preventDefault();
  };
  stack.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    dragging = true;
    moved = false;
    startX = event.clientX;
    startY = event.clientY;
    const rect = stack.getBoundingClientRect();
    startLeft = rect.left;
    startTop = rect.top;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  });
  window.addEventListener('resize', () => {
    const rect = stack.getBoundingClientRect();
    if (stack.style.left) {
      const { left, top } = clamp(rect.left, rect.top);
      applyPosition(left, top);
    }
  });
}

/** 页面右下角双灯胶囊（左：远程协助状态；右：检测/上传）+ 远程答案面板，Shadow DOM 隔离样式。稳态只显示两颗色灯；hover / 进行中 / 出错时展开为两行文字。 */
function mountBadge(handlers: { onDetect: () => void; onAssist: () => void }) {
  const host = document.createElement('gettopic-badge');
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = BADGE_CSS;
  const pill = document.createElement('div');
  pill.className = 'pill';

  // 任一按钮处于 running/error 即保持展开；离开后延迟折叠，让「已同步 · N 题」之类结果被看到。
  const holds = new Set<object>();
  const errors = new Set<object>();
  let collapseTimer: number | undefined;
  const render = () => {
    pill.toggleAttribute('data-alert', errors.size > 0);
    if (holds.size > 0) {
      clearTimeout(collapseTimer);
      collapseTimer = undefined;
      pill.setAttribute('data-expanded', '');
    } else if (collapseTimer === undefined) {
      collapseTimer = window.setTimeout(() => {
        collapseTimer = undefined;
        pill.removeAttribute('data-expanded');
      }, BADGE_COLLAPSE_DELAY_MS);
    }
  };

  const makeButton = (onClick: () => void) => {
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
    const set = (status: BadgeStatus, label: string, extra = '', title = '') => {
      button.dataset.status = status;
      text.textContent = label;
      hint.textContent = extra;
      // 折叠态只剩色灯，把完整文案放进 title 兜底。
      button.title = title || (extra ? `${label} ${extra}` : label);
      if (status === 'running' || status === 'error') holds.add(button);
      else holds.delete(button);
      if (status === 'error') errors.add(button);
      else errors.delete(button);
      render();
    };
    return { button, set };
  };
  const assist = makeButton(handlers.onAssist);
  const detect = makeButton(handlers.onDetect);
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.hidden = true;
  pill.append(assist.button, detect.button);
  const stack = document.createElement('div');
  stack.className = 'stack';
  stack.append(panel, pill);
  root.append(style, stack);
  document.documentElement.appendChild(host);
  installDrag(stack);

  return {
    /** 检测/上传按钮。 */
    set: detect.set,
    /** 远程协助状态按钮。 */
    setAssist: assist.set,
    /** 截图期间隐藏，避免按钮进入画面。 */
    setHidden(hidden: boolean) {
      host.style.display = hidden ? 'none' : '';
    },
    /** 远程协助面板：assisting 且有远程答案时显示「第N题：答案（备注）」列表。 */
    setPanel(visible: boolean, rows: { index: number; text: string }[]) {
      panel.hidden = !visible || rows.length === 0;
      panel.replaceChildren(
        ...rows.map((row) => {
          const div = document.createElement('div');
          div.className = 'panel-row';
          div.textContent = `第${row.index}题：${row.text}`;
          return div;
        }),
      );
    },
    /** 某 DOM 节点是否落在插件自身 UI 内；供变更监听排除自身、避免误判为页面切题。 */
    contains(node: Node) {
      return host.contains(node);
    },
    remove() {
      host.remove();
    },
  };
}

/** 等页面结构静默：连续 quietMs 内没有（插件自身以外的）DOM 变动即返回，最多等 maxMs；SPA 切题过渡未结束时不抽取。 */
function waitForDomSettle(ignore: (node: Node) => boolean, quietMs = 200, maxMs = 1500): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  const observer = new MutationObserver((mutations) => {
    if (!mutations.some((m) => !ignore(m.target))) return;
    clearTimeout(quiet);
    quiet = setTimeout(finish, quietMs);
  });
  const finish = (): void => {
    observer.disconnect();
    clearTimeout(quiet);
    clearTimeout(max);
    resolve();
  };
  let quiet = setTimeout(finish, quietMs);
  const max = setTimeout(finish, maxMs);
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'hidden'],
  });
  return promise;
}

/** 截图期间隐藏悬浮按钮 → 等一帧让浏览器重绘（后台标签页 rAF 不触发，改为短暂等待）→ 由 background 截图。失败不阻断抽题。 */
async function captureScreenshot(badge: { setHidden(hidden: boolean): void }): Promise<Screenshot | null> {
  badge.setHidden(true);
  try {
    const repainted = Promise.withResolvers<void>();
    if (document.visibilityState === 'visible') {
      requestAnimationFrame(() => requestAnimationFrame(() => repainted.resolve()));
    }
    setTimeout(repainted.resolve, 120);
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

/** 一次分析被更新的分析（点击按钮 / 切题）取代；不是失败，不更新 badge。 */
class RunSuperseded extends Error {
  constructor() {
    super('分析已被新的采集取代');
  }
}

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_idle',
  main(ctx) {
    let inFlight: Promise<PageReport> | null = null;
    /** 当前分析的序号；被 force 取代的旧分析在每个 await 后据此自弃，结果不再落地。 */
    let runSeq = 0;
    let activeRequestId: string | null = null;

    // ---- 实时答题会话状态 ----
    let liveSession: LiveSessionRef | null = null;
    let assisting = false;
    let currentReportId = '0';
    let currentQuestions: LiveQuestion[] = [];
    let currentNavigation: PageNavigation = { next: null, prev: null, jumps: [] };
    const lastAnswerSnapshot = new Map<string, string>();
    let lastAnalyzedFingerprint: string | null = null;
    let latestRemoteAnswers: LiveAnswerDto[] = [];
    let applying = false;
    let syncTimer: number | undefined;
    let switchWatchersInstalled = false;
    let mutationObserver: MutationObserver | null = null;
    let reanalyzeTimer: number | undefined;
    let userAnswerTimer: number | undefined;
    const answerQueue = new AnswerQueue();
    const remoteTracker = new RemoteAnswerTracker();
    let lastNavSeq = 0n;
    let pendingNavAck: bigint | null = null;
    const warnedKinds = new Set<string>();

    function warnOnce(kind: string, error: unknown): void {
      if (warnedKinds.has(kind)) return;
      warnedKinds.add(kind);
      console.warn(`[GetTopic] 实时会话${kind}：`, error instanceof Error ? error.message : error);
    }

    // 远程协助的有效状态 = 云端已选中本会话 && 本地未暂停；同步失败时视为未选中（云端状态未知，保守停掉）。
    let cloudAssisting = false;
    let assistPaused = false;
    let syncError: string | null = null;

    const badge = mountBadge({
      // 点击 = 用户要立刻重新采集：放弃进行中的分析（可能已是上一题的）。
      onDetect: () => {
        void run({ force: true }).catch(() => {});
      },
      // 未连接：主动连接云端；已连接且云端选中：本地暂停/恢复；其余只展示状态。
      onAssist: () => {
        if (!liveSession) {
          void connect();
          return;
        }
        if (!cloudAssisting) return;
        assistPaused = !assistPaused;
        updateAssisting();
      },
    });
    const setBadge = badge.set;
    setBadge('idle', '未同步', '· 点击同步');
    let connecting = false;

    function renderAssist(): void {
      if (connecting) {
        badge.setAssist('running', '连接中…', '');
      } else if (syncError) {
        badge.setAssist('error', '连接失败', syncError);
      } else if (!liveSession) {
        badge.setAssist('idle', '未连接', '· 点击连接');
      } else if (!cloudAssisting) {
        badge.setAssist('done', '已连接', '· 云端未选择');
      } else if (assistPaused) {
        badge.setAssist('paused', '已连接 · 已暂停', '· 点击恢复');
      } else {
        badge.setAssist('running', '已连接 · 自动同步', '· 点击暂停');
      }
    }
    renderAssist();

    /** 向云端开一个新连接并开始心跳；失败只记一次 warn，按钮回到「未连接」可再点。 */
    async function connect(): Promise<boolean> {
      if (liveSession || connecting) return liveSession !== null;
      connecting = true;
      syncError = null;
      renderAssist();
      try {
        const opened = await sendMessage({
          type: 'cloud:live-open',
          clientLabel: clientLabel(navigator.userAgent),
          pageUrl: location.href,
          pageTitle: document.title,
        });
        liveSession = opened;
        startSync();
        void tick();
        return true;
      } catch (error) {
        warnOnce('开启失败', error);
        syncError = error instanceof Error ? error.message : String(error);
        return false;
      } finally {
        connecting = false;
        renderAssist();
      }
    }

    function renderPanel(): void {
      const rows = latestRemoteAnswers.map((remote, i) => {
        const question = currentQuestions.find((q) => q.questionId === remote.questionId);
        const index = question?.index ?? i + 1;
        const text = remote.note ? `${remote.answer}（${remote.note}）` : remote.answer || '（已清空）';
        return { index, text };
      });
      badge.setPanel(assisting, rows);
    }

    /** 合并一批新观测到的作答差异：入队待上报，并推进本地快照，避免下次重复上报同一变化。 */
    function applyLiveDiff(diff: Map<string, string>): void {
      if (diff.size === 0) return;
      answerQueue.record(diff);
      for (const [id, value] of diff) lastAnswerSnapshot.set(id, value);
    }

    // ---- 同步循环 ----

    function stopSync(): void {
      clearInterval(syncTimer);
      syncTimer = undefined;
    }

    function startSync(): void {
      stopSync();
      syncTimer = window.setInterval(() => {
        void tick();
      }, assisting ? 1500 : 3000);
    }

    function updateAssisting(): void {
      renderAssist();
      setAssisting(cloudAssisting && !assistPaused);
    }

    function setAssisting(next: boolean): void {
      if (next === assisting) return;
      assisting = next;
      if (syncTimer !== undefined) startSync();
      if (next) {
        installSwitchWatchers();
        if (currentReportId === '0') void run().catch(() => {});
      } else {
        uninstallSwitchWatchers();
        remoteTracker.reset();
        latestRemoteAnswers = [];
        renderPanel();
      }
    }

    /** 把远程答案应用到页面：click/setValue 期间置 applying，避免 MutationObserver 把自己造成的变化误判为切题。 */
    function applyRemoteAnswers(answers: LiveAnswerDto[]): void {
      const resolveRef = createDomResolver(document);
      const adapter = createDomAdapter(document);
      applying = true;
      const touched: LiveQuestion[] = [];
      for (const remote of answers) {
        const question = currentQuestions.find((q) => q.questionId === remote.questionId);
        if (!question) continue;
        applyActions(buildApplyPlan(question, remote.answer, resolveRef), adapter);
        touched.push(question);
      }
      // 派发的 input/change/click 可能触发框架异步重渲染；晚一拍再放开，减少误判窗口。
      setTimeout(() => {
        applying = false;
      }, 0);
      // 应用后立即把新的 user_answer 读回，进入下次同步的增量（不等 300ms 防抖）。
      if (touched.length > 0) applyLiveDiff(diffAnswers(lastAnswerSnapshot, readAnswers(touched, resolveRef)));
    }

    /** 执行一次导航命令：按 kind 找到目标元素点击；找不到也照样记为已执行并 ack（避免云端卡住），只是提示一下。 */
    function executeNav(nav: LiveNavDto): void {
      const seq = BigInt(nav.seq);
      if (seq <= lastNavSeq) return;
      const ref = planNavigate(nav, currentNavigation);
      const clicked = ref ? createDomAdapter(document).click(ref) : false;
      if (!clicked) {
        console.warn(`[GetTopic] 导航命令未执行：找不到对应元素（kind=${nav.kind}, index=${nav.index}）`);
      }
      lastNavSeq = seq;
      pendingNavAck = seq;
    }

    async function tick(): Promise<void> {
      const session = liveSession;
      if (!session) return;
      const pending = answerQueue.drain();
      const navAckSeq = pendingNavAck ?? lastNavSeq;
      let result: LiveSyncResult;
      try {
        result = await sendMessage({
          type: 'cloud:live-sync',
          sessionToken: session.sessionToken,
          pageUrl: location.href,
          pageTitle: document.title,
          reportId: currentReportId,
          answers: pending,
          navAckSeq: navAckSeq.toString(),
        });
      } catch (error) {
        warnOnce('同步失败', error);
        syncError = error instanceof Error ? error.message : String(error);
        cloudAssisting = false;
        updateAssisting();
        return;
      }
      syncError = null;
      if (result.notFound) {
        // 云端删除了这个连接（background 已忘掉本 tab 的会话）：停止心跳，回到「未连接」。不自动重连——
        // 连接只由用户手动触发（点同步/连接按钮、popup、快捷键），否则后台删掉的连接会立刻复活。
        liveSession = null;
        currentQuestions = [];
        currentReportId = '0';
        stopSync();
        cloudAssisting = false;
        assistPaused = false;
        updateAssisting();
        return;
      }
      answerQueue.markSent(pending);
      pendingNavAck = null;
      if (!result.assisting) assistPaused = false; // 云端停掉后，下次再选中从“恢复”状态开始
      cloudAssisting = result.assisting;
      updateAssisting();
      if (assisting) {
        latestRemoteAnswers = result.answers;
        const fresh = remoteTracker.filterNew(result.answers);
        if (fresh.length > 0) applyRemoteAnswers(fresh);
        if (result.nav) executeNav(result.nav);
        renderPanel();
      } else {
        latestRemoteAnswers = [];
      }
    }

    // ---- 题目切换检测（仅 assisting 时安装） ----

    /** 检测到切题：先把云端指针清零（不再显示旧题），再放弃旧分析、立刻重采。 */
    function maybeReanalyze(): void {
      if (applying) {
        scheduleReanalyze();
        return;
      }
      const fingerprint = pageFingerprint(serializePage(document).html);
      if (fingerprint === lastAnalyzedFingerprint) return;
      currentReportId = '0';
      currentQuestions = [];
      lastAnswerSnapshot.clear();
      remoteTracker.reset();
      latestRemoteAnswers = [];
      renderPanel();
      void tick();
      void run({ force: true })
        .catch(() => {})
        .then(() => {
          if (!assisting) return;
          const after = pageFingerprint(serializePage(document).html);
          if (after !== lastAnalyzedFingerprint) scheduleReanalyze();
        });
    }

    function scheduleReanalyze(): void {
      clearTimeout(reanalyzeTimer);
      reanalyzeTimer = window.setTimeout(() => {
        reanalyzeTimer = undefined;
        maybeReanalyze();
      }, 500);
    }

    function handleMutations(mutations: MutationRecord[]): void {
      if (applying) return;
      const relevant = mutations.some((m) => !badge.contains(m.target));
      if (relevant) scheduleReanalyze();
    }

    function installSwitchWatchers(): void {
      if (switchWatchersInstalled) return;
      switchWatchersInstalled = true;
      window.addEventListener('hashchange', scheduleReanalyze);
      window.addEventListener('popstate', scheduleReanalyze);
      mutationObserver = new MutationObserver(handleMutations);
      mutationObserver.observe(document.body, { subtree: true, childList: true, characterData: true });
    }

    function uninstallSwitchWatchers(): void {
      if (!switchWatchersInstalled) return;
      switchWatchersInstalled = false;
      window.removeEventListener('hashchange', scheduleReanalyze);
      window.removeEventListener('popstate', scheduleReanalyze);
      mutationObserver?.disconnect();
      mutationObserver = null;
      clearTimeout(reanalyzeTimer);
      reanalyzeTimer = undefined;
    }

    // ---- 用户作答观测（与 assisting 无关，始终生效；应用远程答案会触发同一批监听器） ----

    function scheduleReadAnswers(): void {
      if (currentQuestions.length === 0) return;
      clearTimeout(userAnswerTimer);
      userAnswerTimer = window.setTimeout(() => {
        userAnswerTimer = undefined;
        applyLiveDiff(diffAnswers(lastAnswerSnapshot, readAnswers(currentQuestions, createDomResolver(document))));
      }, 300);
    }
    document.addEventListener('change', scheduleReadAnswers, true);
    document.addEventListener('input', scheduleReadAnswers, true);
    document.addEventListener('click', scheduleReadAnswers, true);

    // ---- 检测主流程 ----

    // 同一时间只跑一次；按钮/快捷键/popup 重复触发默认共用同一请求，`force` 则放弃旧解析重新采集。
    // 先用本站已学习的页面模板在本地抽题（命中 → SubmitPage，不送 HTML 不调 AI），
    // 未命中 → 云端 AnalyzePage；AI 成功后从 DOM 归纳模板上传。入库与扣费两条路径相同。
    const run = (options: { force?: boolean } = {}): Promise<PageReport> => {
      if (inFlight && !options.force) return inFlight;
      if (inFlight && activeRequestId) {
        void sendMessage({ type: 'cloud:cancel', requestId: activeRequestId }).catch(() => {});
      }
      const seq = ++runSeq;
      const requestId = `${Date.now()}-${seq}`;
      activeRequestId = requestId;
      const ensureCurrent = (): void => {
        if (seq !== runSeq) throw new RunSuperseded();
      };
      const promise = (async () => {
        setBadge('running', '同步中…', '· 正在截图');
        await waitForDomSettle((n) => badge.contains(n));
        ensureCurrent();
        const screenshot = await captureScreenshot(badge);
        ensureCurrent();
        stampRefs(document);
        const snapshot = serializePage(document); // 指纹与 AI 路径都要
        lastAnalyzedFingerprint = pageFingerprint(snapshot.html);
        const host = location.hostname;
        let templates: StoredTemplate[] = [];
        try {
          templates = await sendMessage({ type: 'templates:list', host });
        } catch (error) {
          console.warn('[GetTopic] 模板拉取失败：', error instanceof Error ? error.message : error);
        }
        ensureCurrent();
        const detailed = applyTemplatesDetailed(document, templates);
        const extraction = detailed.extraction;
        console.log('[GetTopic] 模板匹配', {
          模板数: templates.length,
          候选: detailed.containers.length,
          签名命中: detailed.matches.filter((m) => m?.via === 'signature').length,
          结构命中: detailed.matches.filter((m) => m?.via === 'structure').length,
          未命中签名: detailed.containers.filter((_, i) => detailed.matches[i] === null).map((c) => skeletonSignature(c)),
        });
        if (!extraction.ok && extraction.reason === 'invalid') {
          void sendMessage({ type: 'templates:report-failure', templateId: extraction.templateId }).catch(() => {});
        }
        // 先连上实时会话，让本次解析产生的报告直接成为会话当前页；连接失败不阻断解析。
        if (!liveSession) await connect();
        ensureCurrent();
        let result: AnalyzeResult;
        let viaTemplate = false;
        if (extraction.ok) {
          setBadge('running', '同步中…', '· 正在分析');
          result = await sendMessage({
            type: 'cloud:submit',
            url: snapshot.url,
            title: snapshot.title,
            analysis: extraction.analysis,
            screenshot,
            sessionToken: liveSession?.sessionToken,
            templateId: extraction.templateId,
            requestId,
          });
          viaTemplate = true;
        } else {
          console.log(
            `[GetTopic] 已采集页面：${snapshot.html.length} 字符${snapshot.truncated ? '（已截断）' : ''}，正在请求云端解析…`,
          );
          setBadge('running', '同步中…', '· 正在分析');
          result = await sendMessage({
            type: 'cloud:analyze',
            snapshot,
            screenshot,
            sessionToken: liveSession?.sessionToken,
            requestId,
          });
        }
        ensureCurrent();
        const { analysis } = result;
        if (!viaTemplate && result.reportId !== '0') {
          for (const tpl of learnTemplates(document, analysis)) {
            const body = JSON.stringify(tpl);
            if (templates.some((t) => t.signature === tpl.signature && JSON.stringify(t.body) === body)) continue;
            void sendMessage({ type: 'templates:save', host, signature: tpl.signature, body })
              .then((r) => console.log('[GetTopic] 已上传页面模板', r))
              .catch((error: unknown) =>
                console.warn('[GetTopic] 模板上传失败：', error instanceof Error ? error.message : error),
              );
          }
        }
        currentNavigation = analysis.navigation;
        console.log('[GetTopic] 抽取方式', viaTemplate ? '模板' : 'AI');
        logAnalysis(analysis);
        logScreenshot(screenshot);
        const report: PageReport = { url: snapshot.url, title: snapshot.title, analysis, screenshot };

        if (result.reportId !== '0') {
          console.log('[GetTopic] 已同步云端', {
            reportId: result.reportId,
            questionIds: result.questionIds,
            chargedCents: result.chargedCents,
            balanceCents: result.balanceCents,
          });
          currentReportId = result.reportId;
          currentQuestions = analysis.questions.map((q, i) => ({
            questionId: result.questionIds[i] ?? '',
            index: q.index,
            type: q.type,
            ref: q.ref,
            options: q.options.map((o) => ({ label: o.label, ref: o.ref })),
          }));
          lastAnswerSnapshot.clear();
          remoteTracker.reset();
          latestRemoteAnswers = [];
          renderPanel();
          const fmt = (cents: number): string => (cents / 100).toFixed(2);
          setBadge(
            'done',
            `已同步 · ${analysis.questions.length} 题`,
            `· 本次 ¥${fmt(result.chargedCents)} · 余额 ¥${fmt(result.balanceCents)}`,
          );
        } else {
          currentReportId = '0';
          currentQuestions = [];
          lastAnswerSnapshot.clear();
          setBadge('idle', analysis.isQuizPage ? '未同步' : '未同步 · 非答题页面', '· 点击同步');
        }
        return report;
      })()
        .catch((error: unknown) => {
          // 被取代的分析：background 侧的 AbortError 会先于 ensureCurrent 抛出，同样静默。
          if (error instanceof RunSuperseded || seq !== runSeq) throw new RunSuperseded();
          const message = error instanceof Error ? error.message : String(error);
          console.error('[GetTopic] 检测失败：', message);
          setBadge('error', '同步失败', message);
          throw error;
        })
        .finally(() => {
          if (seq === runSeq) {
            inFlight = null;
            activeRequestId = null;
          }
        });
      inFlight = promise;
      return promise;
    };

    // 同一标签页刷新/同源跳转复用 background 记着的会话（新标签页、扩展重载后没有）：只续心跳，不新建连接。
    void sendMessage({ type: 'cloud:live-restore' })
      .then((restored) => {
        if (!restored || liveSession || connecting || ctx.isInvalid) return;
        liveSession = restored;
        renderAssist();
        startSync();
        void tick();
      })
      .catch((error: unknown) => warnOnce('恢复失败', error));

    ctx.onInvalidated(() => {
      stopSync();
      uninstallSwitchWatchers();
      document.removeEventListener('change', scheduleReadAnswers, true);
      document.removeEventListener('input', scheduleReadAnswers, true);
      document.removeEventListener('click', scheduleReadAnswers, true);
      badge.remove();
    });
    window.addEventListener('pagehide', stopSync);
    window.addEventListener('pageshow', () => {
      if (liveSession) startSync();
    });

    browser.runtime.onMessage.addListener(
      (message: TabMessage, _sender, sendResponse: (r: MessageResponse<unknown>) => void) => {
        if (message.type !== 'page:analyze') return;
        return respondWith(run(), sendResponse);
      },
    );
  },
});
