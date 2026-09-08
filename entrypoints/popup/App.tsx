import { useEffect, useState } from 'react';
import { Check, CircleAlert, ScanSearch, Settings2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { screenshotBytes } from '@/utils/screenshot';
import { accountItem, type Account } from '@/utils/account';
import { analyzeActiveTab } from '@/utils/analyze-active-tab';
import { cn } from '@/utils/cn';
import { sendMessage, type PageReport } from '@/utils/messages';
import { settingsItem, validateSettings, type Settings } from '@/utils/settings';

type AnalyzeState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; report: PageReport }
  | { status: 'error'; message: string };

function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [account, setAccount] = useState<Account | null | undefined>(undefined);
  const [wallet, setWallet] = useState<{ balanceCents: number; priceCents: number } | null | undefined>(undefined);
  const [analyze, setAnalyze] = useState<AnalyzeState>({ status: 'idle' });

  useEffect(() => {
    settingsItem.getValue().then(setSettings);
    return settingsItem.watch((value) => setSettings(value));
  }, []);
  useEffect(() => {
    accountItem.getValue().then(setAccount);
    return accountItem.watch((value) => setAccount(value));
  }, []);

  const loggedIn = !!settings && !!account && account.baseUrl === settings.cloud.baseUrl;
  useEffect(() => {
    if (!loggedIn) {
      setWallet(undefined);
      return;
    }
    let cancelled = false;
    sendMessage({ type: 'billing:wallet' })
      .then((w) => {
        if (!cancelled) setWallet(w);
      })
      .catch(() => {
        if (!cancelled) setWallet(null);
      });
    return () => {
      cancelled = true;
    };
  }, [loggedIn, analyze.status]);

  if (!settings || account === undefined) {
    return <div className="p-4 text-xs text-muted-foreground">加载中…</div>;
  }

  const issues = validateSettings(settings);
  const cloudOk = !issues['cloud.baseUrl'];
  const examOk = !issues['cloud.examRoomId'];
  const readyToAnalyze = cloudOk && loggedIn && examOk;
  const fmtYuan = (cents: number): string => `¥${(cents / 100).toFixed(2)}`;

  const runAnalyze = async () => {
    setAnalyze({ status: 'loading' });
    try {
      setAnalyze({ status: 'done', report: await analyzeActiveTab() });
    } catch (error) {
      setAnalyze({
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  return (
    <div className="w-80">
      <header className="flex items-center gap-2.5 border-b px-4 py-3">
        <div className="flex size-8 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Sparkles className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-sm font-semibold leading-tight">GetTopic</h1>
          <p className="text-[11px] text-muted-foreground">
            {readyToAnalyze ? '已就绪，可分析当前页面' : '请先完成设置'}
          </p>
        </div>
        <span
          className={cn('size-2 rounded-full', readyToAnalyze ? 'bg-success' : 'bg-warning')}
          aria-hidden
        />
      </header>

      <ul className="divide-y px-4">
        <StatusRow
          ok={cloudOk}
          label="云端服务"
          value={cloudOk ? new URL(settings.cloud.baseUrl).host : '未配置'}
        />
        <StatusRow ok={loggedIn} label="账户" value={loggedIn ? account.user.email : '未登录'} />
        <StatusRow
          ok={examOk}
          label="考场"
          value={examOk ? settings.cloud.examRoomName || `#${settings.cloud.examRoomId}` : '未选择'}
        />
        <StatusRow
          ok={!!wallet && wallet.balanceCents >= wallet.priceCents}
          label="余额"
          value={wallet ? `${fmtYuan(wallet.balanceCents)} · 每题 ${fmtYuan(wallet.priceCents)}` : wallet === undefined && loggedIn ? '加载中…' : '—'}
        />
      </ul>

      <div className="space-y-2 border-t px-4 py-3">
        <Button
          className="w-full"
          onClick={runAnalyze}
          loading={analyze.status === 'loading'}
          disabled={!readyToAnalyze}
        >
          {analyze.status !== 'loading' && <ScanSearch className="size-4" />}
          {analyze.status === 'loading' ? '正在分析页面…' : '分析当前页面'}
        </Button>
        <AnalyzeResult state={analyze} />
      </div>

      <div className="border-t px-4 py-3">
        <Button
          variant="secondary"
          className="w-full"
          onClick={() => sendMessage({ type: 'settings:open' })}
        >
          <Settings2 className="size-4" /> 打开设置
        </Button>
      </div>
    </div>
  );
}

function AnalyzeResult({ state }: { state: AnalyzeState }) {
  switch (state.status) {
    case 'idle':
      return (
        <p className="text-[11px] text-muted-foreground">
          也可按 Alt+Shift+G 或点击页面右下角悬浮按钮；结果输出到页面控制台。
        </p>
      );
    case 'loading':
      return <p className="text-[11px] text-muted-foreground">采集页面并请求 AI，请稍候…</p>;
    case 'done': {
      const { analysis, screenshot } = state.report;
      return (
        <div
          className={cn(
            'rounded-md border px-3 py-2 text-[11px]',
            analysis.isQuizPage
              ? 'border-success/30 bg-success/10 text-success'
              : 'border-border bg-muted text-muted-foreground',
          )}
        >
          <p className="font-medium">
            {analysis.isQuizPage
              ? `答题页面 · 抽取到 ${analysis.questions.length} 道题`
              : '非答题页面'}
          </p>
          <p className="mt-0.5 opacity-80">{analysis.reason}</p>
          <p className="mt-0.5 opacity-80">
            {screenshot
              ? `已截图 ${screenshot.width}×${screenshot.height}，${(screenshotBytes(screenshot.dataUrl) / 1024).toFixed(0)} KB`
              : '截图失败'}
            ；详情见页面控制台（F12 → Console）。
          </p>
        </div>
      );
    }
    case 'error':
      return (
        <div className="flex items-start gap-1.5 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-[11px] text-destructive">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span className="break-all">{state.message}</span>
        </div>
      );
  }
}

function StatusRow({ ok, label, value }: { ok: boolean; label: string; value: string }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <span
        className={cn(
          'flex size-5 shrink-0 items-center justify-center rounded-full',
          ok ? 'bg-success/15 text-success' : 'bg-warning/15 text-warning',
        )}
      >
        {ok ? <Check className="size-3" /> : <CircleAlert className="size-3" />}
      </span>
      <span className="w-16 shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 truncate text-right text-xs font-medium" title={value}>
        {value}
      </span>
    </li>
  );
}

export default App;
