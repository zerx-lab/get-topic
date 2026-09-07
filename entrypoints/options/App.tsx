import { useEffect, useState, type ReactNode } from 'react';
import {
  BotMessageSquare,
  Check,
  CircleAlert,
  Cloud,
  Eye,
  EyeOff,
  KeyRound,
  PlugZap,
  RotateCcw,
  Save,
  Sparkles,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useSettings } from '@/hooks/use-settings';
import {
  AI_API_FORMATS,
  AI_PROVIDERS,
  type AiApiFormat,
  type AiConfig,
  type AiTestResult,
} from '@/utils/ai';
import { cn } from '@/utils/cn';
import { sendMessage } from '@/utils/messages';
import {
  normalizeSettings,
  type Settings,
  type SettingsField,
  type SettingsIssues,
} from '@/utils/settings';

/** 切换格式时，仅当地址/模型仍是旧格式默认值才替换为新格式默认值，保留用户自定义。 */
function switchFormat(prev: Settings, format: AiApiFormat): Settings {
  const from = AI_PROVIDERS[prev.ai.format];
  const to = AI_PROVIDERS[format];
  const { baseUrl, model } = prev.ai;
  const keepBaseUrl = baseUrl && baseUrl !== from.defaultBaseUrl;
  const keepModel =
    model && !(from.modelSuggestions.includes(model) && !to.modelSuggestions.includes(model));
  return {
    ...prev,
    ai: {
      ...prev.ai,
      format,
      baseUrl: keepBaseUrl ? baseUrl : to.defaultBaseUrl,
      model: keepModel ? model : to.defaultModel,
    },
  };
}

type TestState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ok'; result: AiTestResult }
  | { status: 'error'; message: string };

type ExamTestState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ok'; name: string }
  | { status: 'error'; message: string };

function App() {
  const { loaded, draft, issues, visibleIssues, dirty, saving, touch, update, save, reset } =
      useSettings();
  const [savedFlash, setSavedFlash] = useState(false);

  useEffect(() => {
    if (!savedFlash) return;
    const timer = setTimeout(() => setSavedFlash(false), 2000);
    return () => clearTimeout(timer);
  }, [savedFlash]);

  const issueCount = Object.keys(issues).length;
  const ready = loaded && issueCount === 0;

  if (!loaded) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
        正在加载设置…
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-24">
      <header className="sticky top-0 z-10 border-b bg-background/80 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
              <Sparkles className="size-5" />
            </div>
            <div>
              <h1 className="text-lg font-semibold leading-tight">GetTopic</h1>
              <p className="text-xs text-muted-foreground">插件设置</p>
            </div>
          </div>
          <StatusPill ready={ready} issueCount={issueCount} />
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-6 px-6 py-8">
        <CloudSection
          draft={draft}
          issues={visibleIssues}
          touch={touch}
          update={update}
          canTest={!issues['cloud.baseUrl'] && !issues['cloud.examRoomId']}
        />
        <AiSection
          draft={draft}
          issues={visibleIssues}
          touch={touch}
          update={update}
          canTest={
            !issues['ai.baseUrl'] &&
            !issues['ai.apiKey'] &&
            !issues['ai.model'] &&
            !issues['ai.maxTokens']
          }
        />
      </main>

      <footer className="fixed inset-x-0 bottom-0 z-10 border-t bg-card/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-4 px-6 py-3">
          <p className="text-xs text-muted-foreground">
            {savedFlash ? (
              <span className="inline-flex items-center gap-1 text-success">
                <Check className="size-3.5" /> 已保存
              </span>
            ) : dirty ? (
              <span className="inline-flex items-center gap-1 text-warning">
                <CircleAlert className="size-3.5" /> 有未保存的修改
              </span>
            ) : (
              '设置保存在本地浏览器中，不会上传到云端'
            )}
          </p>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={reset} disabled={!dirty || saving}>
              <RotateCcw className="size-4" /> 撤销
            </Button>
            <Button
              onClick={async () => {
                await save();
                setSavedFlash(true);
              }}
              loading={saving}
              disabled={!dirty}
            >
              {!saving && <Save className="size-4" />} 保存
            </Button>
          </div>
        </div>
      </footer>
    </div>
  );
}

function StatusPill({ ready, issueCount }: { ready: boolean; issueCount: number }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium',
        ready
          ? 'border-success/30 bg-success/10 text-success'
          : 'border-warning/30 bg-warning/10 text-warning',
      )}
    >
      <span className={cn('size-1.5 rounded-full', ready ? 'bg-success' : 'bg-warning')} />
      {ready ? '配置完整' : `${issueCount} 项待完善`}
    </span>
  );
}

interface SectionProps {
  draft: Settings;
  /** 仅包含应展示的校验信息。 */
  issues: SettingsIssues;
  touch: (field: SettingsField) => void;
  update: (patch: (prev: Settings) => Settings) => void;
}

function CloudSection({
  draft,
  issues,
  touch,
  update,
  canTest,
}: SectionProps & { canTest: boolean }) {
  const [test, setTest] = useState<ExamTestState>({ status: 'idle' });

  const runTest = async () => {
    setTest({ status: 'loading' });
    try {
      const result = await sendMessage({
        type: 'cloud:check',
        cloud: normalizeSettings(draft).cloud,
      });
      setTest({ status: 'ok', name: result.name });
    } catch (error) {
      setTest({
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  return (
    <Card
      icon={<Cloud className="size-4" />}
      title="云端服务"
      description="题目提交的目标服务与所属考场；考场需先在云端后台创建。"
    >
      <Field
        htmlFor="cloud-url"
        label="服务地址"
        required
        hint="GetTopic 云端根地址，例如 https://gettopic.example.com"
        error={issues['cloud.baseUrl']}
      >
        <Input
          id="cloud-url"
          type="url"
          placeholder="https://gettopic.example.com"
          value={draft.cloud.baseUrl}
          invalid={!!issues['cloud.baseUrl']}
          onBlur={() => touch('cloud.baseUrl')}
          onChange={(e) => {
            update((p) => ({ ...p, cloud: { ...p.cloud, baseUrl: e.target.value } }));
            setTest({ status: 'idle' });
          }}
        />
      </Field>
      <Field
        htmlFor="exam-room"
        label="考场标识"
        required
        hint="每道题都会归入该考场；未填写时插件不可用。"
        error={issues['cloud.examRoomId']}
      >
        <Input
          id="exam-room"
          placeholder="在云端后台创建考场后获得"
          value={draft.cloud.examRoomId}
          invalid={!!issues['cloud.examRoomId']}
          onBlur={() => touch('cloud.examRoomId')}
          onChange={(e) => {
            update((p) => ({ ...p, cloud: { ...p.cloud, examRoomId: e.target.value } }));
            setTest({ status: 'idle' });
          }}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted px-4 py-3">
        <Button
          variant="secondary"
          size="sm"
          onClick={runTest}
          loading={test.status === 'loading'}
          disabled={!canTest}
        >
          {test.status !== 'loading' && <PlugZap className="size-4" />} 测试考场
        </Button>
        <ExamTestResult state={test} />
      </div>
    </Card>
  );
}

function ExamTestResult({ state }: { state: ExamTestState }) {
  let body: ReactNode;
  switch (state.status) {
    case 'idle':
      body = <span className="text-muted-foreground">校验考场是否存在且已启用。</span>;
      break;
    case 'loading':
      body = <span className="text-muted-foreground">正在请求…</span>;
      break;
    case 'ok':
      body = (
        <span className="inline-flex items-center gap-1.5 text-success">
          <Check className="size-4" />
          考场可用 · {state.name}
        </span>
      );
      break;
    case 'error':
      body = (
        <span className="inline-flex items-start gap-1.5 text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <span className="break-all">{state.message}</span>
        </span>
      );
      break;
  }
  return <p className="min-w-0 flex-1 text-xs">{body}</p>;
}

function AiSection({
  draft,
  issues,
  touch,
  update,
  canTest,
}: SectionProps & { canTest: boolean }) {
  const provider = AI_PROVIDERS[draft.ai.format];
  const [showKey, setShowKey] = useState(false);
  const [test, setTest] = useState<TestState>({ status: 'idle' });

  const setAi = (patch: Partial<AiConfig>) =>
    update((p) => ({ ...p, ai: { ...p.ai, ...patch } }));

  const runTest = async () => {
    setTest({ status: 'loading' });
    try {
      const result = await sendMessage({
        type: 'ai:test',
        config: normalizeSettings(draft).ai,
      });
      setTest({ status: 'ok', result });
    } catch (error) {
      setTest({
        status: 'error',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };

  return (
    <Card
      icon={<BotMessageSquare className="size-4" />}
      title="AI 模型"
      description="用于从页面中抽取题目。密钥只保存在本地，由插件后台直接调用。"
    >
      <div className="space-y-2">
        <p className="text-sm font-medium">API 格式</p>
        <div role="radiogroup" className="grid gap-3 sm:grid-cols-3">
          {AI_API_FORMATS.map((format) => {
            const p = AI_PROVIDERS[format];
            const active = format === draft.ai.format;
            return (
              <button
                key={format}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  update((prev) => switchFormat(prev, format));
                  setTest({ status: 'idle' });
                }}
                className={cn(
                  'flex flex-col items-start gap-1 rounded-lg border p-3 text-left transition-colors',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active
                    ? 'border-primary bg-primary/5 ring-1 ring-primary'
                    : 'border-border hover:border-primary/40 hover:bg-accent/60',
                )}
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="text-sm font-medium">{p.label}</span>
                  {active && <Check className="size-4 text-primary" />}
                </span>
                <span className="text-xs leading-snug text-muted-foreground">
                  {p.description}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          htmlFor="ai-url"
          label="API 地址"
          required
          hint={`默认 ${provider.defaultBaseUrl}`}
          error={issues['ai.baseUrl']}
        >
          <Input
            id="ai-url"
            type="url"
            placeholder={provider.defaultBaseUrl}
            value={draft.ai.baseUrl}
            invalid={!!issues['ai.baseUrl']}
            onBlur={() => touch('ai.baseUrl')}
            onChange={(e) => setAi({ baseUrl: e.target.value })}
          />
        </Field>
        <Field
          htmlFor="ai-model"
          label="模型"
          required
          hint="可直接输入任意模型名"
          error={issues['ai.model']}
        >
          <Input
            id="ai-model"
            list="model-suggestions"
            placeholder={provider.defaultModel}
            value={draft.ai.model}
            invalid={!!issues['ai.model']}
            onBlur={() => touch('ai.model')}
            onChange={(e) => setAi({ model: e.target.value })}
          />
          <datalist id="model-suggestions">
            {provider.modelSuggestions.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </Field>
      </div>

      <div className="grid gap-5 sm:grid-cols-[1fr_140px]">
        <Field htmlFor="ai-key" label="API Key" required error={issues['ai.apiKey']}>
          <div className="relative">
            <KeyRound className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="ai-key"
              type={showKey ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              className="pr-10 pl-9 font-mono"
              placeholder="sk-…"
              value={draft.ai.apiKey}
              invalid={!!issues['ai.apiKey']}
              onBlur={() => touch('ai.apiKey')}
              onChange={(e) => setAi({ apiKey: e.target.value })}
            />
            <button
              type="button"
              aria-label={showKey ? '隐藏密钥' : '显示密钥'}
              onClick={() => setShowKey((v) => !v)}
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              {showKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
        </Field>
        <Field htmlFor="ai-max-tokens" label="最大输出 Token" error={issues['ai.maxTokens']}>
          <Input
            id="ai-max-tokens"
            type="number"
            min={1}
            step={256}
            value={draft.ai.maxTokens}
            invalid={!!issues['ai.maxTokens']}
            onBlur={() => touch('ai.maxTokens')}
            onChange={(e) => setAi({ maxTokens: e.target.valueAsNumber })}
          />
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted px-4 py-3">
        <Button
          variant="secondary"
          size="sm"
          onClick={runTest}
          loading={test.status === 'loading'}
          disabled={!canTest}
        >
          {test.status !== 'loading' && <PlugZap className="size-4" />} 测试连接
        </Button>
        <TestResult state={test} />
      </div>
    </Card>
  );
}

function TestResult({ state }: { state: TestState }) {
  let body: ReactNode;
  switch (state.status) {
    case 'idle':
      body = <span className="text-muted-foreground">发送一条最小请求验证地址、密钥与模型。</span>;
      break;
    case 'loading':
      body = <span className="text-muted-foreground">正在请求…</span>;
      break;
    case 'ok':
      body = (
        <span className="inline-flex items-center gap-1.5 text-success">
          <Check className="size-4" />
          连接成功 · {state.result.model || '未知模型'} · {state.result.latencyMs} ms
          {state.result.usage &&
            ` · ${state.result.usage.inputTokens + state.result.usage.outputTokens} tokens`}
        </span>
      );
      break;
    case 'error':
      body = (
        <span className="inline-flex items-start gap-1.5 text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" />
          <span className="break-all">{state.message}</span>
        </span>
      );
      break;
  }
  return <p className="min-w-0 flex-1 text-xs">{body}</p>;
}

export default App;
