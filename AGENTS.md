# Repository Guidelines

> get-topic 仓库根指南(人类与 AI 通用)。叙述用**简体中文**;代码、命令、标识符保持原样。云端脚手架细节见 `cloud/AGENTS.md` 及其 `cloud/.agents/skills/`,本文不重复。

## Project Overview

**get-topic** = 浏览器插件(仓库根,主战场)+ 云端服务(`cloud/`,面向所有用户的 SaaS:账户、AI 解析、题目存储、按题计费)。

- **插件**:用户浏览任意页面 → content script 抓取页面 HTML 结构 + 截图 → 经 background 调云端 `QuestionService.AnalyzePage` → 云端调 AI 判定答题页并抽题、入库、按题扣费,一次返回解析结果。
- **配置在插件侧只剩云端地址 + 账户 + 考场**:`utils/settings.ts`(`local:gettopic:settings` v2:`cloud.{baseUrl, examRoomId(数字 id 字符串), examRoomName}`,v1 迁移只保留地址)、`utils/account.ts`(`local:gettopic:account`:access/refresh token + 用户)。AI provider/key/model 全部在云端 env(`AI_FORMAT/AI_BASE_URL/AI_API_KEY/AI_MODEL/...`,`cloud/internal/ai/`),插件不再持有任何 AI 凭据、无本地 AI 代码。
- **账户与计费**:任何人可在云端 `/register` 或插件设置页注册,**注册必须通过邮箱验证码**:`AuthService.Register` 只写 `PendingRegistration`(`pending_registrations`,邮箱唯一,仅存密码与验证码的哈希)并经 `internal/mailer` 用 env `SMTP_*` 发 6 位验证码(15 分钟有效,重发冷却 60s,错 5 次作废;`SMTP_ENABLED=false` 时验证码只写日志),`VerifyEmail(email, code)` 校验通过才创建 `User` + 角色并直接登录(首个**完成验证**的用户 = admin,角色在验证时决定),`ResendVerification` 重发;同邮箱同密码重复注册 = 重发,不同密码 → `AlreadyExists`(防劫持进行中的注册)。验证码失效仍未验证的申请由 job `registration_cleanup`(每 30 分钟)整行删除、或在重新注册时被替换,系统不留任何未激活账户;迁移 `0016_pending_registrations`。插件设置页登录/注册(`AuthService`,支持验证码与 TOTP),`utils/cloud.ts` 的 transport 自动带 `Authorization` 并单飞刷新 401。每次解析按抽到的题数 × 单价(系统参数 `billing.question_price_cents`,缺省 10 分)扣余额:余额 ≥ 单价才允许开始,按实际题数扣、允许扣成负数;非答题页/无题不扣费。充值 = 管理员在 `/users` 手动调整 + 兑换码(`/redeem-codes` 生成,用户在插件设置页或工作台 `/app/wallet` 兑换);后台 `/wallet` 是全平台费用中心(`GetBillingOverview` 概览 + `ListTransactions` 按用户关键字 / 类型 / 时间段筛选并带范围合计与用户、操作人身份),仅 admin,不再展示管理员自己的钱包。`BillingService`(`billing.proto`)、`BalanceTransaction`/`RedeemCode` 模型、迁移 `0013_saas_billing`(同时删除 `exam_rooms.code`)。
- **在线支付与套餐(对接 ops 支付网关)**:契约 `cloud/proto/zerx/v1/payment.proto`(`PaymentService`)。网关客户端 `cloud/internal/pay/`(`Sign`/`Verify`:HMAC-SHA256,键 ASCII 升序 `k=v&`、跳过空值与 `sign`,hex 小写;`Client.CreateOrder/QueryOrder` 以 connect-JSON 直接 POST `{PAY_GATEWAY_URL}/api/zerx.v1.PayGatewayService/*`),env `PAY_GATEWAY_URL`(缺省 `https://ops.zerx.dev`)/ `PAY_APP_ID` / `PAY_APP_SECRET` / `PAY_TIMEOUT`;未配置时 `GetPricing.payment_enabled=false`、下单返回 `FailedPrecondition`。**回调地址固定 `POST /api/pay/notify`**(`cloud/internal/server/pay_notify.go`,bare HTTP 挂 root mux 绕过拦截器链:验签 + ±300s 时间戳 + 金额比对 → `service.MarkPaymentOrderPaid`,响应体 `success`;重复回调幂等)。计费模型:余额一律「分」,**按量充值 1:1 到账**(系统参数 `billing.topup_enabled`/`billing.topup_min_cents`(缺省 100)/`billing.topup_max_cents`(缺省 50000)),**套餐 `Plan{price_cents, credit_cents}` 强制 `credit_cents > price_cents`**(proto CEL + handler 双重校验),保证套餐永远比按量划算。`PaymentOrder`(`pending|paid`,`biz_order_no` 唯一;同用户同购买 10 分钟内复用 pending 单;`GetPaymentOrder` 对 pending 单顺带向网关 `QueryOrder` 兜底掉回调;job `payment_order_cleanup` 清 48h 未付单)。入账 = `MarkPaymentOrderPaid` 条件 UPDATE(`status='pending'` 守卫)+ 现有 `credit()` 写 `BalanceTransaction{kind: payment, ref_id: order.id, note: subject}`。授权:`GetPricing` public,`CreatePaymentOrder/GetPaymentOrder` selfServe(归属在 handler,admin 可读任意),`UpdatePricing/ListPlans/CreatePlan/UpdatePlan/DeletePlan/ListPaymentOrders` Casbin(admin)。后台 `/pricing`(单价 + 按量开关/范围 + 套餐 CRUD,按钮 `pricing:update`、`plan:{create,update,delete}`)与 `/payment-orders`(只读);工作台 `/app/wallet` 的 `components/wallet/purchase-panel.tsx`(套餐卡片 + 按量金额)→ `pay-dialog.tsx`(`qrcode.react` 渲染 `code_url` 微信扫码,2s 轮询 `GetPaymentOrder`,10 分钟过期);官网 `landing-pricing.tsx` 公开展示套餐;插件设置页「在线充值」按钮跳转 `${baseUrl}/app/wallet`。模型 `Plan`/`PaymentOrder`,迁移 `0015_payment`。
- **考场(Exam Room)归属用户**:`ExamRoom.owner_id`;非 admin 只能看见/操作自己的考场、题目与实时连接(`cloud/internal/service/owner.go`:`caller`/`loadOwnedRoom`/`requireEnabledRoom`/`loadOwnedSession`,列表用 `exam_room_id IN (owner 子查询)`),admin 看全部。插件在设置页从 `ListExamRooms` 选择或 `CreateExamRoom` 新建,存数字 id;未选则插件不可用。考场 `code` 概念已删除。
- **删除一律软删,只有 admin 能彻底删除**:`DeleteExamRoom`(级联软删 reports / questions / 截图 File 行,硬删 live_sessions;**不动 blob**)与 `DeleteQuestion(s)` 都是 `deleted_at` 软删,用户工作台与后台的「删除」都走这条路。admin 专属 `ExamRoomService.PurgeExamRoom` / `QuestionService.PurgeQuestions`(不在 `selfServe`,Casbin 默认仅 admin)`Unscoped` 硬删并清 blob;`ListExamRooms.deleted` / `ListQuestions.deleted`(admin 才生效)列出回收站,后台 `/exam-rooms`、`/questions` 有「全部 / 回收站」页签,按钮 `examRoom:purge`、`question:purge` 用 seed 的 `adminButtons` 只授 admin(`userButtons` 不覆盖)。gorm.G 泛型没有 `Unscoped()`,统一用 `service/owner.go` 的 `Scopes(unscoped)`。
- **云端授权面**:exam / question / live / 钱包自助 / 支付下单查单 RPC 全部 `selfServe`(登录即用,行级归属在 handler);`BillingService.{AdjustBalance,ListTransactions,GetBillingOverview,CreateRedeemCodes,ListRedeemCodes}` 与 `PaymentService` 管理端 RPC 走 Casbin(默认仅 admin);`PaymentService.GetPricing` 与 `GetSiteSettings` 同为 public。不再有 public 的考场/提交 RPC。seed 把 exam 组菜单与按钮授予 `user` 角色(`userVisible`/`userButtons`,老库 re-Seed 回填)。
- **插件消息**(`utils/messages.ts`):background `cloud:analyze` / `cloud:submit` / `cloud:cancel` / `cloud:live-open` / `cloud:live-restore` / `cloud:live-sync` / `auth:{login,register,verify-email,resend-verification,captcha,logout}` / `rooms:{list,create}` / `billing:{wallet,redeem}` / `templates:{list,save,report-failure}` / `tab:capture` / `settings:open`;tab 消息 `page:analyze`。`utils/analysis.ts` 是解析结果的纯接口类型,与 `exam.proto` 的 `PageAnalysis` 1:1(`utils/cloud.ts` 的 `fromAnalyzePageResponse` 映射)。
- **页面模板(同结构页面不再送 AI)**:契约 `cloud/proto/zerx/v1/template.proto`(`PageTemplateService`)+ `QuestionService.SubmitPage`。AI 解析成功后插件用 `utils/template/learn.ts` 从真实 DOM 归纳模板(题目容器的骨架签名 `skeleton.ts` + 各字段相对路径 `path.ts` + 文本剥离规则 `text.ts`),`templates:save` 按 `(host, signature)` 上传全站共享;下次同 host 检测先 `templates:list`(background 5 分钟缓存)→ `utils/template/apply.ts` 本地抽取,全部容器签名命中即 `cloud:submit`(`SubmitPage`:不送 HTML、不调 AI,入库与扣费同 `AnalyzePage`,`Report.template_id` 标记;账单备注不区分模板/AI,管理员经报告 `template_id` 与审计日志溯源),否则回退 `cloud:analyze` 并重新学习;命中但结构校验失败 → `templates:report-failure`,累计 3 次云端禁用。模型 `PageTemplate`(迁移 `0014`),后台 `/page-templates` 仅 admin 可查看/删除(`pageTemplate:delete`)。
- **实时答题(Live)**:契约 `cloud/proto/zerx/v1/live.proto`(`LiveService`)。插件在检测前 `OpenLiveSession(exam_room_id)`(须登录且考场归属;background 按 `sender.tab.id` 存 `storage.session`(`utils/live/storage.ts`),content script 启动时 `cloud:live-restore` 只复用同 tab 的会话续心跳,新标签页/扩展重载后为「未连接」;连接只由用户手动触发:同步按钮 / 连接按钮 / popup / 快捷键),之后每 3s `SyncLiveSession`:心跳 + `page_url/page_title` + 当前页 `report_id`(0 = 当前页无报告,云端无条件镜像到 `current_report_id`,保证不显示旧题)+ 用户作答增量;`AnalyzePage.session_token` 让新报告立即成为会话当前页。后台 `/live` 页按考场列出连接(15s 内心跳 = 在线,只列 1h 内),`SetLiveAssisting` 选择一个开始远程答题(同考场互斥),`GetLiveSession` 2s 轮询当前页题目 + `user_answer`,`SetLiveAnswer` 下发 `remote_answer`(编码:选择题 label 用 `,` 连接,填空/简答为原文)。插件仅在 `assisting` 时安装切题监听(`hashchange`/`popstate`/`MutationObserver` + 页面文本指纹 `utils/live/fingerprint.ts`),变化即重新解析(每次都计费);远程答案按 `data-gt` 锚点(`utils/live/refs.ts` 在序列化前打标,云端解析结果回传 `ref`,不落库)自动点选/填入并读回 `user_answer`。`utils/live/` 其余为纯函数(answers / apply-answer / queue / storage / client-label),`utils/live/dom.ts` 是唯一碰真实 DOM 的模块。
- **远程导航与复制**:AI 抽题额外返回 `navigation { next, prev, jumps[{index, ref}] }`(ref 本地),提交映射为 `NavigationInput{has_next, has_prev, jump_indexes}` 存到 `Report`。后台 `SendLiveNav(session_id, kind, index)` 给会话写 `nav_seq/nav_kind/nav_index`(须 assisting;覆盖未 ack 的旧命令),插件 Sync(assisting 时 1.5s 一次)收到 `nav` 后按 ref `click()` 并在下次 Sync 带 `nav_ack_seq`;`pending_nav` 未清前后台导航按钮禁用。后台每题「复制」下拉(全部 / 题干 / 选项 / 图片)与页级「复制本页全部题目」「复制截图」,文本拼装在 `cloud/web/src/lib/question-text.ts`,剪贴板在 `lib/clipboard.ts`(图片走 `<img crossOrigin>` + canvas → PNG,失败回退复制 URL)。插件两个悬浮按钮:上「连接状态」(未连接 · 点击连接 / 连接中… / 已连接 / 已连接 · 自动同步 / 已连接 · 已暂停 / 连接失败;未连接时点击主动 `OpenLiveSession`),下「同步状态」(未同步 / 同步中… / 已同步 · N 题 / 同步失败)。后台 `DeleteLiveSession` 硬删连接;插件 Sync 收到 NotFound 后停止心跳回到「未连接」,不自动重连。

## Architecture & Data Flow

```mermaid
flowchart LR
  P[页面] --> CS[content script<br/>抓 HTML / 截图]
  CS --> BG[background<br/>鉴权 · 调云端 AnalyzePage]
  POP[popup / options<br/>云端地址 · 账户 · 考场] --> ST[(browser.storage)]
  ST --> BG
  BG -- "connectRPC /api/zerx.v1.*<br/>Bearer token + 考场 id" --> CLOUD[cloud/ Go 服务<br/>AI 解析 · 计费]
  CLOUD --> DB[(PostgreSQL / MySQL / SQLite)]
  WEB[cloud/web SPA<br/>/ 官网 · /app 用户工作台 · /_authed 管理后台] --> CLOUD
```

- **插件职责边界**:content script 只做 DOM 采集与截图触发,不持有 token;云端调用放 background(跨域请求、鉴权、取消都在这里);popup/options 只做配置 UI。
- **云端契约**:`cloud/proto/zerx/v1/*.proto` 是唯一契约;插件侧调用应复用 `buf generate` 出的 TS 类型/客户端(`cloud/web/src/gen/` 同源生成,后续可通过 `buf.gen.web.yaml` 再加一个输出目录到插件),不要手写请求体。
- **云端授权**:三层 `public` → `selfServe` → admin 绕过 → Casbin(`cloud/internal/server/server.go`)。插件调用的 RPC 一律要求登录:进 `selfServe` 并在 handler 内用 `service/owner.go` 做考场归属校验;禁止在 handler 写 `RequireRole`。
- **Web 三个界面**(`cloud/web/src/routes/`):`index.tsx` 公开官网首页(`components/landing/*`,文案 `locales/landing.ts`,定价读公开 `getSiteSettings().questionPriceCents` 与 `getPricing().plans`);`app/*` 普通用户工作台(顶栏导航:`/app` 概览、`/app/rooms`、`/app/rooms/$id`(文件 `rooms_.$id.tsx`,避免嵌套)、`/app/live`、`/app/wallet`、`/app/account`;文案 `locales/app.ts` + `app-tools.ts`);`_authed/*` 管理后台仅 admin(非 admin 由 `AdminOnly` 重定向到 `/app`)。登录/注册后按角色跳转(`lib/home.ts`)。Live / 账户表单 / 钱包组件抽在 `components/{live,account,wallet}/`,后台与工作台共用。
- **跨源**:插件从扩展源发起请求,云端需配置 `CORS_ALLOWED_ORIGINS`,插件 manifest 需 `host_permissions` 指向云端地址(用户可配,建议 `<all_urls>` 或运行时 `permissions.request`)。

## Key Directories

|路径|用途|
|---|---|
|`entrypoints/background.ts`|Service worker:AI 调用、云端提交、消息路由|
|`entrypoints/content.ts`|页面注入:抓 HTML、答题站判定、发消息给 background|
|`entrypoints/popup/`|React 弹窗(`main.tsx` → `App.tsx`);配置 UI 落点|
|`public/`、`assets/`|扩展图标、静态资源|
|`wxt.config.ts`|WXT 配置:`modules: ['@wxt-dev/module-react']`;manifest 权限在此声明|
|`cloud/`|云端:Go + connectRPC + GORM 后端,`cloud/web/` React 后台;详见 `cloud/AGENTS.md`|
|`cloud/proto/zerx/v1/`|唯一 API 契约(新增 exam / question proto 放这里)|
|`cloud/internal/{service,model,database,server}/`|handler / 模型 / 迁移+seed / 装配|
|`cloud/.agents/skills/`|云端开发 skill(add-module / authz / backend / frontend / plugin / security)|

## Development Commands

插件(仓库根):

|命令|作用|
|---|---|
|`bun install`|安装依赖(`postinstall` 跑 `wxt prepare` 生成 `.wxt/` 类型)|
|`bun run dev` / `bun run dev:firefox`|WXT dev(HMR,自动开浏览器)|
|`bun run build` / `build:firefox`|产物 `.output/<browser>-mv3/`|
|`bun run zip`|打包可分发 zip|
|`bun run compile`|`tsc --noEmit` 类型检查(已排除 `cloud/`)|
|`bun run test`|vitest,只跑 `utils/**/*.test.ts`|

云端(`cd cloud`):`task sync`(首次)→ `task dev:backend` + `task dev:web`;改 proto 后 `task gen`;提交前 `task lint && task test`。完整命令表见 `cloud/AGENTS.md`。

## Code Conventions & Common Patterns

### 插件(TS / React / WXT)
- 入口用 WXT 宏:`defineBackground`、`defineContentScript({ matches, main })`;文件名即入口,新增页面放 `entrypoints/<name>/index.html` 或 `entrypoints/<name>.ts`。
- 跨上下文通信用 `browser.runtime.sendMessage` / `onMessage`(WXT 已注入 `browser` 全局),消息体定义为带 `type` 字面量的 discriminated union 放在 `utils/`。
- 配置存 `browser.storage.local`(或 WXT `storage.defineItem`),键统一前缀 `gettopic:`;考场 ID 缺失时 UI 明确阻断并提示。
- AI 调用与云端提交只在 background;content script 不 import 含密钥的模块。
- 判定答题站与抽题逻辑写成纯函数(输入 HTML 字符串 / DOM 摘要,输出结构化结果),便于单测。
- TS `strict`;React 19 函数组件;文案后续走 i18n(与云端 zh/en 对齐)。

### 云端(Go / React)
- 遵守 `cloud/AGENTS.md` 授权铁律与生成物禁改规则(`gen/`、`internal/query/`、`web/src/gen/`、`routeTree.gen.ts`)。
- 新模块按 `skill://zerx-add-module` 走 proto → model → migrate → service → server → 前端页 → i18n → seed → 授权;或 `skill://zerx-plugin` 走插件机制。
- GORM 泛型 API、`Count` 传列名、禁 `FirstOrCreate` / `.Save(`;前端 connect-query + `gcTime`、`uint64`→`bigint`、Tailwind v4 语义 token、禁裸 `fetch`。

### 通用
- 包管理器统一 **bun**(云端 `web/` 已钉 `bun@1.4.0`;仓库根尚无 lockfile,首次 `bun install` 后提交 `bun.lock`)。
- 考场 id 与题目结构是两侧共享契约:以 proto 为准,插件侧不得自造字段;金额一律「分」(`int64 *_cents`)。

## Important Files

|文件|说明|
|---|---|
|`wxt.config.ts`|扩展配置与 manifest(permissions / host_permissions)|
|`entrypoints/background.ts`、`content.ts`|插件两大运行时入口|
|`entrypoints/content.ts`|`<all_urls>` 注入;右下角 Shadow DOM 两个悬浮按钮:下方「同步」(未同步/同步中/已同步 · N 题 · 本次 ¥x · 余额 ¥y/同步失败;模板/AI 两条路径对用户不区分显示,点击 = `run({ force: true })` 放弃进行中的解析立即重采),上方「远程协助」(未连接/已连接等待云端选择/协助中/已暂停/同步失败,云端选中期间点击可本地暂停),外加远程答案面板。检测流程:`waitForDomSettle`(200ms 无页面 DOM 变动或最多 1.5s,排除插件自身节点)等 SPA 切题过渡结束 → 隐藏按钮并发 `tab:capture` 截图 → `stampRefs` + `serializePage` → 未连接则先 `cloud:live-open`(失败不阻断)→ 发 `cloud:analyze`(带 `sessionToken`、`requestId`,可被 `cloud:cancel` 中断)→ `reportId !== '0'` 即已入库并扣费 → 返回 `PageReport`;失败统一 badge「同步失败 + 中文原因」(余额不足 / 未登录 / 云端未配置 AI …);被新采集取代的旧解析以 `RunSuperseded` 自弃。有会话时 3s 一次 `cloud:live-sync`(NotFound 则清会话、停心跳、回到「未连接」且不自动重连;同步失败视为未选中并在协助按钮显示错误);有效协助 = 云端 assisting && 本地未暂停,此时切题(0.5s 去抖 + 文本指纹)先把 `report_id` 清零同步、再强制重采,并自动应用远程答案|
|`utils/screenshot.ts`、`utils/capture.ts`|`Screenshot`(JPEG data URL + 物理尺寸 + 时间)与 `screenshotBytes`;`captureTab(sender.tab)`:激活标签页用 `tabs.captureVisibleTab`,后台标签页(远程操作时的常态)走 `chrome.debugger` + `Page.captureScreenshot`(manifest `debugger` 权限,截图时页面顶部短暂出现调试提示条;Firefox 无此 API 只能截激活页),失败不阻断抽题;content script 在 hidden 标签页不等 rAF|
|`utils/cloud.ts`|带鉴权的 connect-web transport(读 `accountItem`、401 单飞刷新、失败清账户);`login/register/verifyEmail/resendVerification/getCaptcha/logout`、`listExamRooms/createExamRoom`、`getMyWallet/redeemCode`、`analyzePage`(`toAnalyzePageRequest`/`fromAnalyzePageResponse` 纯函数映射)、`openLiveSession/syncLiveSession`;`CloudError` 把 `ConnectError` 转中文并暴露 `code`|
|`utils/analyze-active-tab.ts`|`analyzeActiveTab()`:对激活标签页发 `page:analyze`;popup 按钮与快捷键 `analyze-page`(默认 `Alt+Shift+G`,`wxt.config.ts` `commands`)共用|
|`utils/analysis.ts`|`PageAnalysis`/`Question`/`PageNavigation` 纯类型(与 `exam.proto` 1:1);解析 prompt 与容错解析在云端 `cloud/internal/ai/analyze.go`|
|`utils/page-snapshot.ts`|`serializePage(doc, { maxChars, isVisible })`:跳过脚本/媒体/不可见节点,属性白名单,默认 80k 字符截断|
|`utils/template/`|页面模板纯函数(jsdom 可测):`types.ts` / `skeleton.ts`(结构签名) / `path.ts`(相对路径) / `text.ts`(定位与剥离正则) / `infer.ts`(题型推断) / `learn.ts`(AI 结果 → 模板,含自检) / `apply.ts`(模板 → `PageAnalysis`:候选容器只取可见元素,每容器先骨架签名命中最热模板、失配再按模板路径结构兜底并做 `coherent` 连贯性门槛,全部容器匹配才 `ok`;`applyTemplatesDetailed` 返回 `containers`/`matches` 供学习自检与 content 诊断日志 `[GetTopic] 模板匹配`)|
|`entrypoints/options/App.tsx`|设置页三段:云端地址 → 账户(登录/注册 → 邮箱验证码步骤(`auth:verify-email` / 重发倒计时)/图形验证码/TOTP、余额与单价、兑换码、「在线充值」跳转工作台、退出)→ 考场(下拉选择 / 新建)|
|`entrypoints/popup/App.tsx`|配置状态视图,`settingsItem.watch` 实时同步|
|`cloud/internal/ai/`|`Client`(openai-chat / anthropic 两种格式,`net/http`)、`SystemPrompt`、`ParseAnalysis`(先剥 `<think>` 块再取 JSON);`dialect.go`:厂商无关的思考开关 `AI_REASONING`(off/on/low/medium/high,缺省 off)按 `AI_DIALECT`(auto 按 `AI_BASE_URL` 域名识别 qwen/deepseek/kimi/zhipu/volcengine/openrouter/openai,或显式 vllm/ollama/generic)映射成各家字段,**只发一家的拼写**(Kimi 同时带 `thinking` 与 `reasoning_effort` 会 400);`AI_EXTRA_BODY` JSON 最后合并作兜底;auto 识别不出的域名(自建 / one-api / new-api 等 OpenAI 兼容网关)按 `generic`:off 不发任何思考字段,on/low/medium/high 发 `reasoning_effort`。`cloud/internal/service/question_service.go` 的 `AnalyzePage` 负责余额门槛 → AI → 入库 + 扣费(同一事务,`context.WithoutCancel`)|
|`assets/tailwind.css`|Tailwind v4 主题,与 `cloud/web/src/styles.css` 同色板,`@source not "../cloud"`|
|`package.json`|WXT 0.21、React 19、TypeScript 5.9|
|`cloud/AGENTS.md`|云端开发指南、命令、易错点、skill 索引|
|`cloud/proto/zerx/v1/common.proto`|分页等共享消息;新 proto 参照同目录文件风格|
|`cloud/internal/server/server.go`|`public` / `selfServe` map、拦截器链、路由注册|
|`cloud/internal/database/migrate.go`、`seed.go`|迁移清单(`0001`–`0016`,追加不改历史)、菜单种子(`userVisible`/`userButtons` 决定 `user` 角色可见性)|
|`cloud/.env.example`|全部云端 env;插件对接需关注 `CORS_ALLOWED_ORIGINS`、`SERVER_ADDR`;支付对接 `PAY_APP_ID`、`PAY_APP_SECRET`|

## Runtime/Tooling Preferences

- 插件:WXT 0.21 + `@wxt-dev/module-react`、React 19.2、TypeScript 5.9、`web-ext` 10;MV3;用 **bun** 管理。
- 云端:Go 1.26、bun 1.4.0、`buf` 系统安装、golangci-lint v2 + nilaway 经 `go tool`;`CGO_ENABLED=0`、纯 Go 依赖。
- 不要引入 Node-only 或需要原生模块的依赖到插件侧;浏览器扩展运行时无 Node API。

## Testing & QA

- **插件**:vitest(`bun run test`),优先测纯函数(provider `prepare`/`parse`、答题站判定、题目抽取解析、消息编解码),文件 `utils/**/*.test.ts`;UI/端到端用 `bun run dev` 手动加载验证。`bun run compile` 为最低门禁。
- **云端**:Go 每场景一个 `Test<Scenario>`,内存 SQLite(`"file:"+t.Name()+"?mode=memory&cache=shared"`),handler 直接 `connect.NewRequest` 调用;前端 vitest + jsdom + testing-library。CI 见 `cloud/.github/workflows/ci.yml`。无覆盖率门槛;只为可观察契约与边界写测试。
