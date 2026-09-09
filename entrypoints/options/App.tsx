import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Check,
  CircleAlert,
  Cloud,
  CreditCard,
  DoorOpen,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Ticket,
  UserRound,
  Wallet,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { useSettings } from '@/hooks/use-settings';
import { accountItem, type Account } from '@/utils/account';
import { cn } from '@/utils/cn';
import { sendMessage } from '@/utils/messages';
import {
  isHttpUrl,
  normalizeSettings,
  type Settings,
  type SettingsField,
  type SettingsIssues,
} from '@/utils/settings';

const fmtYuan = (cents: number): string => `¥${(cents / 100).toFixed(2)}`;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 订阅已登录账户；`undefined` = 尚未读取。 */
function useAccount(): Account | null | undefined {
  const [account, setAccount] = useState<Account | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    accountItem.getValue().then((value) => {
      if (!cancelled) setAccount(value);
    });
    const unwatch = accountItem.watch((value) => setAccount(value));
    return () => {
      cancelled = true;
      unwatch();
    };
  }, []);
  return account;
}

function App() {
  const { loaded, saved, draft, issues, visibleIssues, dirty, saving, touch, update, save, reset } =
    useSettings();
  const [savedFlash, setSavedFlash] = useState(false);
  const account = useAccount();

  useEffect(() => {
    if (!savedFlash) return;
    const timer = setTimeout(() => setSavedFlash(false), 2000);
    return () => clearTimeout(timer);
  }, [savedFlash]);

  const issueCount = Object.keys(issues).length;
  const ready = loaded && issueCount === 0 && !!account;

  if (!loaded || !saved || account === undefined) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">
        正在加载设置…
      </div>
    );
  }

  // 账户与考场操作都走已保存的云端地址（background 也按它校验），草稿未保存时先阻断。
  const savedBaseUrl = saved.cloud.baseUrl;
  const baseUrlDirty = normalizeSettings(draft).cloud.baseUrl !== savedBaseUrl;
  const loggedIn = account !== null && account.baseUrl === savedBaseUrl;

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
          <StatusPill ready={ready} issueCount={issueCount + (account ? 0 : 1)} />
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-6 px-6 py-8">
        <CloudSection draft={draft} issues={visibleIssues} touch={touch} update={update} />
        <AccountSection
          account={account}
          baseUrl={savedBaseUrl}
          baseUrlValid={isHttpUrl(savedBaseUrl)}
          baseUrlDirty={baseUrlDirty}
        />
        <RoomSection draft={draft} issues={visibleIssues} touch={touch} update={update} loggedIn={loggedIn} />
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
              '设置与登录状态保存在本地浏览器中'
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

function CloudSection({ draft, issues, touch, update }: SectionProps) {
  return (
    <Card
      icon={<Cloud className="size-4" />}
      title="云端服务"
      description="页面解析、题目存储与实时答题都由云端完成；保存地址后再登录账户。"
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
          onChange={(e) => update((p) => ({ ...p, cloud: { ...p.cloud, baseUrl: e.target.value } }))}
        />
      </Field>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// 账户
// ---------------------------------------------------------------------------

type Feedback = { kind: 'ok' | 'error'; text: string } | null;

function FeedbackLine({ feedback }: { feedback: Feedback }) {
  if (!feedback) return null;
  return feedback.kind === 'ok' ? (
    <p className="inline-flex items-center gap-1.5 text-xs text-success">
      <Check className="size-4" /> {feedback.text}
    </p>
  ) : (
    <p className="inline-flex items-start gap-1.5 text-xs text-destructive">
      <CircleAlert className="mt-0.5 size-4 shrink-0" />
      <span className="break-all">{feedback.text}</span>
    </p>
  );
}

function AccountSection({
  account,
  baseUrl,
  baseUrlValid,
  baseUrlDirty,
}: {
  account: Account | null;
  baseUrl: string;
  baseUrlValid: boolean;
  baseUrlDirty: boolean;
}) {
  const blocker = !baseUrlValid ? '请先填写并保存云端地址' : baseUrlDirty ? '云端地址已修改，请先保存' : null;

  if (account && account.baseUrl !== baseUrl && baseUrlValid) {
    return (
      <Card icon={<UserRound className="size-4" />} title="账户" description="云端地址已变更，请重新登录。">
        <div className="flex items-center justify-between gap-3 rounded-lg bg-muted px-4 py-3 text-sm">
          <span className="text-muted-foreground">
            当前登录：{account.user.email}（{account.baseUrl}）
          </span>
          <Button variant="secondary" size="sm" onClick={() => void sendMessage({ type: 'auth:logout' })}>
            <LogOut className="size-4" /> 退出登录
          </Button>
        </div>
      </Card>
    );
  }

  return account ? (
    <LoggedInAccount account={account} blocker={blocker} />
  ) : (
    <AuthForms baseUrl={baseUrl} blocker={blocker} />
  );
}

function LoggedInAccount({ account, blocker }: { account: Account; blocker: string | null }) {
  const [wallet, setWallet] = useState<{ balanceCents: number; priceCents: number } | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const refreshWallet = useCallback(async () => {
    try {
      setWallet(await sendMessage({ type: 'billing:wallet' }));
      setWalletError(null);
    } catch (error) {
      setWallet(null);
      setWalletError(errorText(error));
    }
  }, []);

  useEffect(() => {
    void refreshWallet();
  }, [refreshWallet, account.accessToken]);

  const redeem = async () => {
    setRedeeming(true);
    setFeedback(null);
    try {
      const result = await sendMessage({ type: 'billing:redeem', code: code.trim() });
      setFeedback({ kind: 'ok', text: `已充值 ${fmtYuan(result.amountCents)}，余额 ${fmtYuan(result.balanceCents)}` });
      setCode('');
      await refreshWallet();
    } catch (error) {
      setFeedback({ kind: 'error', text: errorText(error) });
    } finally {
      setRedeeming(false);
    }
  };

  return (
    <Card icon={<UserRound className="size-4" />} title="账户" description="每次解析按抽到的题数从余额扣费。">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted px-4 py-3 text-sm">
        <div className="space-y-0.5">
          <p className="font-medium">{account.user.name || account.user.email}</p>
          <p className="text-xs text-muted-foreground">{account.user.email}</p>
        </div>
        <div className="flex items-center gap-2">
          <Wallet className="size-4 text-muted-foreground" />
          {wallet ? (
            <span>
              余额{' '}
              <span className={cn('font-semibold', wallet.balanceCents < 0 && 'text-destructive')}>
                {fmtYuan(wallet.balanceCents)}
              </span>
              <span className="text-xs text-muted-foreground"> · 每题 {fmtYuan(wallet.priceCents)}</span>
            </span>
          ) : (
            <span className="text-muted-foreground" title={walletError ?? undefined}>
              余额 —{walletError ? `（${walletError}）` : ''}
            </span>
          )}
          <Button variant="ghost" size="sm" onClick={() => void refreshWallet()} title="刷新余额">
            <RefreshCw className="size-4" />
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => window.open(`${account.baseUrl.replace(/\/+$/, '')}/app/wallet`, '_blank', 'noopener')}
            title="在云端工作台购买套餐或按量充值（微信扫码）"
          >
            <CreditCard className="size-4" /> 在线充值
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void sendMessage({ type: 'auth:logout' })}>
            <LogOut className="size-4" /> 退出登录
          </Button>
        </div>
      </div>
      <Field htmlFor="redeem-code" label="兑换码" hint="在云端后台获取；输入时可带“-”分隔。">
        <div className="flex gap-2">
          <Input
            id="redeem-code"
            placeholder="XXXX-XXXX-XXXX-XXXX"
            className="font-mono"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <Button onClick={redeem} loading={redeeming} disabled={!code.trim() || !!blocker} title={blocker ?? undefined}>
            {!redeeming && <Ticket className="size-4" />} 兑换
          </Button>
        </div>
      </Field>
      <FeedbackLine feedback={feedback} />
    </Card>
  );
}

function AuthForms({ baseUrl, blocker }: { baseUrl: string; blocker: string | null }) {
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [captcha, setCaptcha] = useState<{ captchaId: string; imageBase64: string } | null>(null);
  const [captchaCode, setCaptchaCode] = useState('');
  const [totpRequired, setTotpRequired] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  // 注册已提交、等待邮箱验证码的邮箱；null = 显示登录 / 注册表单。
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [verifyCode, setVerifyCode] = useState('');
  const [resendIn, setResendIn] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  const loadCaptcha = async () => {
    try {
      setCaptcha(await sendMessage({ type: 'auth:captcha', baseUrl }));
      setCaptchaCode('');
    } catch (error) {
      setFeedback({ kind: 'error', text: errorText(error) });
    }
  };

  const submit = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      if (tab === 'register') {
        const target = email.trim();
        const ticket = await sendMessage({ type: 'auth:register', baseUrl, email: target, name: name.trim(), password });
        setPendingEmail(target);
        setVerifyCode('');
        setResendIn(ticket.resendAfter);
        setFeedback({ kind: 'ok', text: `验证码已发送至 ${target}` });
        return;
      }
      const result = await sendMessage({
        type: 'auth:login',
        baseUrl,
        email: email.trim(),
        password,
        ...(captcha ? { captchaId: captcha.captchaId, captchaCode: captchaCode.trim() } : {}),
        ...(totpRequired ? { totpCode: totpCode.trim() } : {}),
      });
      if (result.totpRequired) {
        setTotpRequired(true);
        setFeedback({ kind: 'error', text: '请输入两步验证码后再次登录' });
      }
    } catch (error) {
      const text = errorText(error);
      setFeedback({ kind: 'error', text });
      if (tab === 'login' && text.includes('验证码')) await loadCaptcha();
    } finally {
      setBusy(false);
    }
  };

  const verify = async () => {
    if (!pendingEmail) return;
    setBusy(true);
    setFeedback(null);
    try {
      await sendMessage({ type: 'auth:verify-email', baseUrl, email: pendingEmail, code: verifyCode.trim() });
    } catch (error) {
      setFeedback({ kind: 'error', text: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    if (!pendingEmail) return;
    setBusy(true);
    setFeedback(null);
    try {
      const ticket = await sendMessage({ type: 'auth:resend-verification', baseUrl, email: pendingEmail });
      setResendIn(ticket.resendAfter);
      setFeedback({ kind: 'ok', text: `验证码已重新发送至 ${pendingEmail}` });
    } catch (error) {
      setFeedback({ kind: 'error', text: errorText(error) });
    } finally {
      setBusy(false);
    }
  };

  const disabled = !!blocker || busy;

  if (pendingEmail) {
    return (
      <Card
        icon={<UserRound className="size-4" />}
        title="验证邮箱"
        description={`验证码已发送至 ${pendingEmail}，请在 15 分钟内完成验证；未验证的注册申请会在验证码失效后自动删除。`}
      >
        <Field htmlFor="auth-verify-code" label="邮箱验证码" required hint="6 位数字">
          <Input
            id="auth-verify-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={verifyCode}
            onChange={(e) => setVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            disabled={disabled}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void verify();
            }}
          />
        </Field>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={verify} loading={busy} disabled={disabled || verifyCode.trim().length !== 6}>
            完成注册
          </Button>
          <Button variant="secondary" onClick={resend} disabled={disabled || resendIn > 0}>
            {resendIn > 0 ? `${resendIn} 秒后可重新发送` : '重新发送验证码'}
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setPendingEmail(null);
              setVerifyCode('');
              setFeedback(null);
            }}
          >
            返回修改
          </Button>
          <FeedbackLine feedback={feedback} />
        </div>
      </Card>
    );
  }

  return (
    <Card icon={<UserRound className="size-4" />} title="账户" description="登录云端账户后即可选择考场并解析页面；没有账户可直接注册，注册需邮箱验证码。">
      <div className="inline-flex rounded-md border border-input bg-card p-0.5 text-xs">
        {(['login', 'register'] as const).map((key) => (
          <button
            key={key}
            type="button"
            className={cn(
              'rounded px-3 py-1 font-medium transition-colors',
              tab === key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
            onClick={() => {
              setTab(key);
              setFeedback(null);
            }}
          >
            {key === 'login' ? '登录' : '注册'}
          </button>
        ))}
      </div>
      {tab === 'register' && (
        <Field htmlFor="auth-name" label="昵称" required>
          <Input id="auth-name" value={name} onChange={(e) => setName(e.target.value)} disabled={disabled} />
        </Field>
      )}
      <Field htmlFor="auth-email" label="邮箱" required hint={tab === 'register' ? '注册验证码将发送到此邮箱' : undefined}>
        <Input
          id="auth-email"
          type="email"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={disabled}
        />
      </Field>
      <Field htmlFor="auth-password" label="密码" required hint={tab === 'register' ? '至少 8 位' : undefined}>
        <Input
          id="auth-password"
          type="password"
          autoComplete={tab === 'register' ? 'new-password' : 'current-password'}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={disabled}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void submit();
          }}
        />
      </Field>
      {tab === 'login' && captcha && (
        <Field htmlFor="auth-captcha" label="验证码" required hint="点击图片刷新">
          <div className="flex items-center gap-2">
            <img
              src={captcha.imageBase64}
              alt="验证码"
              className="h-9 cursor-pointer rounded border border-input"
              onClick={() => void loadCaptcha()}
            />
            <Input
              id="auth-captcha"
              value={captchaCode}
              onChange={(e) => setCaptchaCode(e.target.value)}
              disabled={disabled}
            />
          </div>
        </Field>
      )}
      {tab === 'login' && totpRequired && (
        <Field htmlFor="auth-totp" label="两步验证码" required>
          <Input
            id="auth-totp"
            inputMode="numeric"
            value={totpCode}
            onChange={(e) => setTotpCode(e.target.value)}
            disabled={disabled}
          />
        </Field>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          onClick={submit}
          loading={busy}
          disabled={
            disabled ||
            !email.trim() ||
            password.length < (tab === 'register' ? 8 : 1) ||
            (tab === 'register' && !name.trim())
          }
          title={blocker ?? undefined}
        >
          {tab === 'login' ? '登录' : '发送验证码'}
        </Button>
        {blocker ? <p className="text-xs text-muted-foreground">{blocker}</p> : <FeedbackLine feedback={feedback} />}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// 考场
// ---------------------------------------------------------------------------

function RoomSection({ draft, issues, touch, update, loggedIn }: SectionProps & { loggedIn: boolean }) {
  const [rooms, setRooms] = useState<{ id: string; name: string; status: boolean }[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const select = useCallback(
    (room: { id: string; name: string } | null) => {
      update((p) => ({
        ...p,
        cloud: { ...p.cloud, examRoomId: room?.id ?? '', examRoomName: room?.name ?? '' },
      }));
      touch('cloud.examRoomId');
    },
    [touch, update],
  );

  const load = useCallback(async () => {
    try {
      const list = await sendMessage({ type: 'rooms:list' });
      setRooms(list);
      setLoadError(null);
      return list;
    } catch (error) {
      setRooms(null);
      setLoadError(errorText(error));
      return null;
    }
  }, []);

  useEffect(() => {
    if (!loggedIn) {
      setRooms(null);
      return;
    }
    void load();
  }, [loggedIn, load]);

  const create = async () => {
    setCreating(true);
    setFeedback(null);
    try {
      const room = await sendMessage({ type: 'rooms:create', name: newName.trim() });
      setNewName('');
      await load();
      select(room);
      setFeedback({ kind: 'ok', text: `已创建并选中「${room.name}」，记得保存。` });
    } catch (error) {
      setFeedback({ kind: 'error', text: errorText(error) });
    } finally {
      setCreating(false);
    }
  };

  const selectedMissing =
    rooms !== null && draft.cloud.examRoomId !== '' && !rooms.some((r) => r.id === draft.cloud.examRoomId);

  return (
    <Card
      icon={<DoorOpen className="size-4" />}
      title="考场"
      description="每道题都会归入所选考场；只能看到自己创建的考场。"
    >
      {!loggedIn ? (
        <p className="rounded-lg bg-muted px-4 py-3 text-sm text-muted-foreground">登录后可选择或新建考场。</p>
      ) : (
        <>
          <Field
            htmlFor="exam-room"
            label="当前考场"
            required
            error={issues['cloud.examRoomId'] ?? (selectedMissing ? '所选考场已不存在，请重新选择' : undefined)}
            hint={loadError ? `加载考场失败：${loadError}` : undefined}
          >
            <div className="flex gap-2">
              <select
                id="exam-room"
                className={cn(
                  'h-9 w-full rounded-md border border-input bg-card px-3 text-sm text-foreground shadow-xs',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                )}
                value={draft.cloud.examRoomId}
                onChange={(e) => select(rooms?.find((r) => r.id === e.target.value) ?? null)}
                onBlur={() => touch('cloud.examRoomId')}
                disabled={rooms === null}
              >
                <option value="">{rooms === null ? '正在加载…' : '请选择考场'}</option>
                {selectedMissing && (
                  <option value={draft.cloud.examRoomId}>{draft.cloud.examRoomName || draft.cloud.examRoomId}（已删除）</option>
                )}
                {rooms?.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                    {r.status ? '' : '（已禁用）'}
                  </option>
                ))}
              </select>
              <Button variant="secondary" size="sm" className="h-9" onClick={() => void load()} title="刷新列表">
                <RefreshCw className="size-4" />
              </Button>
            </div>
          </Field>
          <Field htmlFor="new-room" label="新建考场">
            <div className="flex gap-2">
              <Input
                id="new-room"
                placeholder="考场名称，如「期末复习」"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && newName.trim()) void create();
                }}
              />
              <Button onClick={create} loading={creating} disabled={!newName.trim()}>
                {!creating && <Plus className="size-4" />} 新建
              </Button>
            </div>
          </Field>
          <FeedbackLine feedback={feedback} />
        </>
      )}
    </Card>
  );
}

export default App;
