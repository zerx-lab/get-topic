# Repository Guidelines

> get-topic 仓库根指南(人类与 AI 通用)。叙述用**简体中文**;代码、命令、标识符保持原样。云端脚手架细节见 `cloud/AGENTS.md` 及其 `cloud/.agents/skills/`,本文不重复。

## Project Overview

**get-topic** = 浏览器插件(仓库根,主战场)+ 云端服务(`cloud/`,只做记录)。

- **插件**:用户浏览任意页面 → content script 抓取页面 HTML 结构 → 判断是否为答题类站点 → 是则调用 AI 抽取题目 → 提交到云端。
- **配置全在插件侧**:云端地址、AI provider / key / model 都由用户在插件里配置并持久化(`browser.storage`);云端不持有 AI 凭据、不调用 AI。
- **考场(Exam Room)是云端核心概念**:
  - 考场必须先在云端后台创建;插件侧**必填**考场标识,未填则插件不可用、题目不可提交。
  - 每道题必属于且仅属于一个考场;云端提交接口须校验考场存在且可用,否则拒绝。
- **现状**:插件已有配置、AI 与页面分析基础层,并已实现云端提交:`utils/settings.ts`(`storage.defineItem('local:gettopic:settings')`,含校验/归一化)、`utils/ai/`(Claude Messages / OpenAI Chat / OpenAI Responses 三种格式的 `prepare`/`parse` provider + `complete`/`testConnection`)、`utils/page-snapshot.ts`(DOM → 精简 HTML)、`utils/agent/`(判定答题页 + 抽题的 prompt / zod schema / `analyzePage`)、`utils/cloud.ts`(`toSubmitReportRequest` 纯函数映射 + connect-web `submitReport`/`checkExamRoom`,错误转中文 `CloudError`)、`utils/messages.ts`(background 消息 `ai:test` / `ai:complete` / `agent:analyze` / `settings:open` / `cloud:submit` / `cloud:check`,tab 消息 `page:analyze`)、`entrypoints/options/`(设置页,含「测试考场」)、`entrypoints/popup/`(状态视图 + 「分析当前页面」)。**开发模式**:只要 AI 配置完整即可分析页面;答题页抽到题目后 content script 自动经 background 提交云端,失败不阻断检测结果、仅在悬浮按钮 hint 与控制台提示。`utils/agent/types.ts` 的题目结构是插件侧临时定义,与 `cloud/proto/zerx/v1/exam.proto` 手动对齐。

## Architecture & Data Flow

```mermaid
flowchart LR
  P[页面] --> CS[content script<br/>抓 HTML / 判定答题站]
  CS --> BG[background<br/>调 AI 抽题 / 提交云端]
  POP[popup / options<br/>云端地址 · AI 配置 · 考场 ID] --> ST[(browser.storage)]
  ST --> BG
  BG -- "connectRPC /api/zerx.v1.*<br/>+ 考场标识" --> CLOUD[cloud/ Go 服务]
  CLOUD --> DB[(PostgreSQL / MySQL / SQLite)]
  ADMIN[cloud/web 后台 SPA<br/>创建考场 · 查看题目] --> CLOUD
```

- **插件职责边界**:content script 只做 DOM 采集与轻量判定,不持有密钥;AI 调用与云端提交放 background(跨域请求、密钥、重试都在这里);popup/options 只做配置 UI。
- **云端契约**:`cloud/proto/zerx/v1/*.proto` 是唯一契约;插件侧调用应复用 `buf generate` 出的 TS 类型/客户端(`cloud/web/src/gen/` 同源生成,后续可通过 `buf.gen.web.yaml` 再加一个输出目录到插件),不要手写请求体。
- **云端授权**:三层 `public` → `selfServe` → admin 绕过 → Casbin(`cloud/internal/server/server.go`)。插件提交题目的 RPC 若需免登录、凭考场凭据访问,须显式进 `public` 并在 handler 内校验考场凭据;禁止在 handler 写 `RequireRole`。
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
- 考场标识与题目结构是两侧共享契约:以 proto 为准,插件侧不得自造字段。

## Important Files

|文件|说明|
|---|---|
|`wxt.config.ts`|扩展配置与 manifest(permissions / host_permissions)|
|`entrypoints/background.ts`、`content.ts`|插件两大运行时入口|
|`entrypoints/content.ts`|`<all_urls>` 注入;右下角 Shadow DOM 悬浮按钮(未检测/检测中/提交中/检测完成/失败),点击或收 `page:analyze` → 隐藏按钮并发 `tab:capture` 截图 → `serializePage` → 发 `agent:analyze` → 答题页有题时发 `cloud:submit` 提交,失败仅 hint 提示不阻断 → 返回 `PageReport { url, title, analysis, screenshot }`,结果 `console.table` + 截图缩略图到页面控制台;同一时间只跑一次|
|`utils/screenshot.ts`|`Screenshot`(JPEG data URL + 物理尺寸 + 时间)与 `screenshotBytes`;截图由 background `tabs.captureVisibleTab(sender.tab.windowId)` 完成,只截可视区域,失败不阻断抽题|
|`utils/cloud.ts`|`toSubmitReportRequest(examCode, report)` 纯函数 1:1 映射到 `SubmitReportRequest`;`submitReport`/`checkExamRoom` 用 connect-web(`useBinaryFormat`)调用云端 `/api`;`CloudError` 把 `ConnectError` 转中文|
|`utils/analyze-active-tab.ts`|`analyzeActiveTab()`:对激活标签页发 `page:analyze`;popup 按钮与快捷键 `analyze-page`(默认 `Alt+Shift+G`,`wxt.config.ts` `commands`)共用|
|`utils/agent/index.ts`|`ANALYZE_SYSTEM_PROMPT`、`parsePageAnalysis`(容忍代码块/前后文)、`analyzePage`|
|`utils/page-snapshot.ts`|`serializePage(doc, { maxChars, isVisible })`:跳过脚本/媒体/不可见节点,属性白名单,默认 80k 字符截断|
|`entrypoints/options/App.tsx`|设置页(云端地址、考场标识、AI 格式/地址/密钥/模型、测试连接)|
|`entrypoints/popup/App.tsx`|配置状态视图,`settingsItem.watch` 实时同步|
|`utils/ai/index.ts`|`AI_PROVIDERS`、`complete`、`testConnection`;新增格式实现 `AiProvider` 并注册|
|`assets/tailwind.css`|Tailwind v4 主题,与 `cloud/web/src/styles.css` 同色板,`@source not "../cloud"`|
|`package.json`|WXT 0.21、React 19、TypeScript 5.9|
|`cloud/AGENTS.md`|云端开发指南、命令、易错点、skill 索引|
|`cloud/proto/zerx/v1/common.proto`|分页等共享消息;新 proto 参照同目录文件风格|
|`cloud/internal/server/server.go`|`public` / `selfServe` map、拦截器链、路由注册|
|`cloud/internal/database/migrate.go`、`seed.go`|迁移清单(`0001`–`0010`,追加不改历史)、菜单种子|
|`cloud/.env.example`|全部云端 env;插件对接需关注 `CORS_ALLOWED_ORIGINS`、`SERVER_ADDR`|

## Runtime/Tooling Preferences

- 插件:WXT 0.21 + `@wxt-dev/module-react`、React 19.2、TypeScript 5.9、`web-ext` 10;MV3;用 **bun** 管理。
- 云端:Go 1.26、bun 1.4.0、`buf` 系统安装、golangci-lint v2 + nilaway 经 `go tool`;`CGO_ENABLED=0`、纯 Go 依赖。
- 不要引入 Node-only 或需要原生模块的依赖到插件侧;浏览器扩展运行时无 Node API。

## Testing & QA

- **插件**:vitest(`bun run test`),优先测纯函数(provider `prepare`/`parse`、答题站判定、题目抽取解析、消息编解码),文件 `utils/**/*.test.ts`;UI/端到端用 `bun run dev` 手动加载验证。`bun run compile` 为最低门禁。
- **云端**:Go 每场景一个 `Test<Scenario>`,内存 SQLite(`"file:"+t.Name()+"?mode=memory&cache=shared"`),handler 直接 `connect.NewRequest` 调用;前端 vitest + jsdom + testing-library。CI 见 `cloud/.github/workflows/ci.yml`。无覆盖率门槛;只为可观察契约与边界写测试。
