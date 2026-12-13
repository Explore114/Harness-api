# AI 代码生成提示词集（配套 PRD v1.0）

配套文档：`docs/PRD.md`。本文档用于把 PRD 拆成**可被 AI 逐阶段生成、每阶段都能运行**的提示词。

## 0. 使用说明

1. **一次一个阶段**：每次只投喂「S0 全局规约 + 当前阶段提示词」。不要一次让它生成全部 8 个阶段，输出会被截断，且难以验证。
2. **契约先行**：先执行 S1（契约文件），后续每阶段都要求「以 `src/contracts/` 为唯一事实源，不得改动契约签名」。
3. **每阶段必须可运行**：验收条件固定为 `pnpm typecheck && pnpm test && pnpm dev` 三条命令。
4. **补齐上下文**：新开会话时，把上一阶段生成的关键文件（`src/app.ts`、`src/db/schema.sql`）作为附件或粘贴，避免 AI 臆造已有实现。
5. **禁止臆造上游接口**：所有上游 URL、路径、字段名只能来自配置注入；缺失必须抛 `AdapterNotConfigured`。这条要写进每个阶段的「禁止事项」。

### 推荐投喂顺序

| 阶段 | 产出 | 依赖 |
| --- | --- | --- |
| S0 | 全局规约（每次必带） | - |
| S1 | 项目骨架 + 契约 + D1 迁移 + 健康检查 | S0 |
| S2 | 统一认证 OAuth2 登录 + API Key | S1 |
| S3 | 渠道与账号管理 + 凭证加密 | S2 |
| S4 | 适配器层 + Mock + 模型/积分同步 | S3 |
| S5 | 路由引擎 + 转发 + 记账 | S4 |
| S6 | 自动签到（cron + queue） | S4 |
| S7 | 日志检索 + 指标 + 归档 | S5 |
| S8 | 管理控制台（可选）+ 加固 + 部署 | S3-S7 |

---

## 1. S0 全局技术规约（每次会话必带）

```text
你是资深 Cloudflare Workers 后端工程师，熟悉 Workers 运行时限制、D1、Queues、Durable Objects、Hono。

【技术栈固定，不可替换】
- 语言：TypeScript 5.6，strict: true，ESM only，禁止 any（必要时用 unknown + 类型守卫）
- 运行时：Cloudflare Workers，禁止使用 Node 专属 API（fs / net / path / process.env / dotenv / crypto 的 Node 版）
- Web 框架：Hono 4.x（hono、hono/jwt、hono/cors、@hono/zod-validator）
- 校验：zod 3.x
- 数据库：Cloudflare D1，手写 SQL 迁移文件，禁止使用 ORM（不要 Prisma / Drizzle / TypeORM）
- 缓存：KV；对象存储：R2；异步任务：Queues；并发控制与会话粘性：Durable Object；指标：Analytics Engine（可选）
- 测试：Vitest + @cloudflare/vitest-pool-workers
- 构建与部署：wrangler 4.x，pnpm
- 时间：统一 Unix 毫秒整数（UTC）；日期字符串仅用于业务日 YYYY-MM-DD（Asia/Shanghai）
- ID：ULID（26 位字符串，单调递增）

【工程规范】
- 目录结构固定：
  src/index.ts                  Worker 入口，导出 fetch / scheduled / queue
  src/app.ts                    Hono 装配（仅 fetch 相关）
  src/contracts/*.ts            类型与接口契约（唯一事实源）
  src/config/env.ts             环境变量类型与读取，缺失即启动报错
  src/middleware/{trace,error,auth,ratelimit}.ts
  src/routes/admin/*.ts         /admin/api/*
  src/routes/v1/*.ts            /v1/*
  src/modules/<domain>/{service,repo}.ts
  src/adapters/{types,registry}.ts + adapters/<channel>/*.ts + adapters/mock/*.ts
  src/lib/{result,errors,crypto,ulid,time,retry,http}.ts
  src/db/schema.sql             D1 迁移（编号 0001_、0002_ ...）
  test/**.test.ts
- 统一返回体：{ code: number, message: string, data: T | null, trace_id: string }
- 统一错误：src/lib/errors.ts 导出 AppError(code, httpStatus, message)，中间件统一捕获转响应
- 所有外部输入先 zod 校验再进业务；所有 SQL 必须参数化，禁止字符串拼接
- 每个导出函数/方法写一行中文 JSDoc 说明用途
- 单文件不超过 300 行，超了就拆
- 不引入未在技术栈中列出的第三方依赖；需要时先说明理由并等待确认

【Workers 运行时红线】
- 请求路径（fetch）内禁止：批量循环调上游、全量同步、复杂聚合、>3 次串行数据库往返
- 请求路径内禁止使用 setTimeout 做延迟（用 Queues delay 或 DO alarm）
- 流式响应必须用 TransformStream 透传，不得整体读入内存
- 长任务一律下沉到 queue handler；cron handler 只做筛选与投递
- 单请求上游尝试最多 3 次；已向客户端输出字节后禁止重试
- 任何密钥/凭证不得出现在日志、错误信息、响应体中

【禁止事项】
- 禁止编造上游域名、路径、请求字段。上游地址只能来自 channels.base_url + config_json.endpoints 注入；缺失时抛 AdapterNotConfigured 并返回业务码 3004
- 禁止把 Cookie/Bearer 明文写库或打印
- 禁止用「省略号」交付代码，每个文件必须是完整可编译内容
- 禁止修改 src/contracts 中已定义的函数签名和类型字段

【每阶段交付格式】
1) 先给一个文件清单表格（路径 / 作用 / 行数预估）
2) 再给每个文件的完整代码（按路径分小节）
3) 最后给：迁移语句、需要在 wrangler.toml 增加的绑定、本地验证命令、本阶段未覆盖的点
```

---

## 2. S1 接口契约（先让 AI 生成，后续阶段引用）

### 2.1 提示词

```text
任务：只生成契约文件，不生成任何业务实现。

请输出以下文件（完整内容）：
1. src/contracts/types.ts —— 全部领域类型
2. src/contracts/adapter.ts —— 上游适配器接口
3. src/contracts/api.ts —— 管理端与开放端 API 的请求/响应类型
4. src/lib/result.ts —— Result 与统一响应构造
5. src/lib/errors.ts —— 错误码枚举（与 PRD 10.1 完全一致）

约束：
- 全部使用 interface + 字面量联合类型，不使用 class
- 每个类型上方写一行中文注释
- 错误码必须包含：0,1001,1002,1003,1004,1005,1006,1007,1008,2001,2002,2003,2004,2005,3001,3002,3003,3004,3005,4001,4002,5001,5002
- 不要写任何 D1 查询、Hono 路由、加密逻辑

交付完成后，列一张表说明每个类型被哪些后续阶段使用。
```

### 2.2 契约参考内容（用于人工校验 AI 输出，可作为附件直接提供）

```ts
// src/contracts/types.ts
export type Ulid = string;
export type Millis = number;
export type BusinessDate = string; // YYYY-MM-DD

export type ChannelCode = 'trae' | 'codebuddy';
export type CheckinProvider = 'trae' | 'workbuddy' | 'none';
export type AuthType = 'cookie' | 'bearer' | 'oauth';
export type AccountStatus = 'pending' | 'active' | 'limited' | 'cooldown' | 'invalid' | 'disabled';
export type RouteMode = 'auto' | 'fixed';
export type RouteStrategy = 'balance' | 'latency' | 'cost';
export type CheckinStatus = 'pending' | 'running' | 'success' | 'skipped' | 'failed';

export interface Channel {
  id: Ulid;
  code: ChannelCode;
  name: string;
  authType: AuthType;
  baseUrl: string;
  adapterVersion: string;
  checkinProvider: CheckinProvider;
  priority: number;
  enabled: boolean;
  defaultConcurrency: number;
  timeoutConnectMs: number;
  timeoutIdleMs: number;
  timeoutTotalMs: number;
  config: Record<string, unknown>;
}

export interface UpstreamAccount {
  id: Ulid;
  channelId: Ulid;
  label: string;
  externalHint: string | null;
  status: AccountStatus;
  statusReason: string | null;
  creditBalance: number;
  creditUpdatedAt: Millis | null;
  avgDailyConsume: number;
  weight: number;
  concurrencyLimit: number;
  cooldownUntil: Millis | null;
  successCount: number;
  failureCount: number;
  consecutiveFailures: number;
  lastLatencyMs: number | null;
  lastErrorCode: string | null;
  autoCheckinEnabled: boolean;
  lastCheckinAt: Millis | null;
}

export interface ChannelModel {
  id: Ulid;
  channelId: Ulid;
  modelKey: string;
  upstreamModelKey: string;
  displayName: string;
  capabilities: ModelCapabilities;
  contextWindow: number | null;
  creditCostPer1k: number;
  enabled: boolean;
}

export interface ModelCapabilities {
  stream: boolean;
  tools: boolean;
  vision: boolean;
  jsonMode: boolean;
}

export interface Candidate {
  account: UpstreamAccount;
  channel: Channel;
  score: number;
  reason: string;
}

export interface RouteContext {
  modelKey: string;
  mode: RouteMode;
  requestedChannel: ChannelCode | null;
  strategy: RouteStrategy;
  sessionKey: string | null;
  estimatedCredit: number;
  requiredCapabilities: Partial<ModelCapabilities>;
  now: Millis;
}

export interface RouteDecision {
  primary: Candidate;
  fallbacks: Candidate[];
  rejected: Array<{ accountId: Ulid; code: string; reason: string }>;
}

export interface NormalizedChatRequest {
  model: string;
  messages: ChatMessage[];
  stream: boolean;
  maxTokens?: number;
  temperature?: number;
  topP?: number;
  stop?: string[];
  tools?: unknown[];
  extra: Record<string, unknown>;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | Array<{ type: 'text' | 'image_url'; text?: string; image_url?: { url: string } }>;
  name?: string;
  toolCallId?: string;
}

export interface NormalizedUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimated: boolean;
}

export interface NormalizedChatResponse {
  id: string;
  model: string;
  content: string;
  usage: NormalizedUsage;
  finishReason: string | null;
  raw: unknown;
}

export interface UpstreamModel {
  modelKey: string;
  displayName: string;
  capabilities: ModelCapabilities;
  contextWindow?: number;
}

export interface CreditInfo {
  balance: number;
  currency: string;
  capturedAt: Millis;
}

export interface CheckinResult {
  outcome: 'success' | 'skipped' | 'failed';
  creditsBefore?: number;
  creditsAfter?: number;
  message?: string;
}
```

```ts
// src/contracts/adapter.ts
import type {
  AuthType, ChannelCode, ChatMessage, CheckinResult, CreditInfo,
  NormalizedChatRequest, NormalizedChatResponse, UpstreamModel,
} from './types';

export interface Credential {
  type: AuthType;
  /** 解密后的凭证原文，仅在内存中短暂存在 */
  secret: string;
  /** 可选：独立的签到凭证 */
  checkinSecret?: string;
}

export interface UpstreamError extends Error {
  code: string;
  httpStatus?: number;
  retryable: boolean;
  rawExcerpt?: string;
}

export interface UpstreamAdapter {
  readonly channelCode: ChannelCode;
  readonly protocolVersion: string;
  readonly capabilities: { streaming: boolean; tools: boolean; vision: boolean };

  /** 校验凭证是否仍然有效 */
  verify(cred: Credential, signal?: AbortSignal): Promise<{ ok: boolean; reason?: string }>;

  /** 拉取该账号可用模型 */
  listModels(cred: Credential, signal?: AbortSignal): Promise<UpstreamModel[]>;

  /** 拉取剩余积分 */
  getCredit(cred: Credential, signal?: AbortSignal): Promise<CreditInfo>;

  /** 发起对话；stream=true 时返回 SSE 流的 ReadableStream */
  chat(
    req: NormalizedChatRequest,
    cred: Credential,
    signal?: AbortSignal,
  ): Promise<NormalizedChatResponse | ReadableStream<Uint8Array>>;

  /** 签到；provider 为 none 的渠道不实现 */
  checkin?(cred: Credential, signal?: AbortSignal): Promise<CheckinResult>;

  /** 可选：签到前查询今日是否已签；未配置 checkinStatusPath 时不实现 */
  checkinStatus?(
    cred: Credential,
    signal?: AbortSignal,
  ): Promise<{ checkedIn: boolean; lastCheckinAt?: number; reward?: number }>;
}
```

---

## 3. S1 阶段提示词：骨架 + 迁移 + 健康检查

```text
任务：生成项目骨架，要求 pnpm dev 能启动、pnpm typecheck 通过。

交付文件：
- package.json（scripts: dev/build/deploy/typecheck/test/db:migrate）
- tsconfig.json（strict、moduleResolution bundler、types: ["@cloudflare/workers-types"]）
- wrangler.toml
- .dev.vars.example
- src/index.ts、src/app.ts、src/config/env.ts
- src/middleware/{trace,error}.ts
- src/lib/{result,errors,ulid,time}.ts
- src/db/0001_init.sql
- test/health.test.ts
- README.md（本地启动 5 步）

wrangler.toml 必须包含：
- name = "ai-relay-station"
- main = "src/index.ts"
- compatibility_date = "2026-01-01"
- d1_databases 绑定 DB
- kv_namespaces 绑定 KV_STATE
- queues.producers QUEUE_SYNC、QUEUE_CHECKIN、QUEUE_ACCOUNTING
- durable_objects 绑定 ROUTER_DO（class RouterDurableObject）
- r2_buckets 绑定 LOG_BUCKET
- [triggers] crons = ["0 16 * * *"] 并在注释中说明 UTC
- [observability] enabled = true
- 三个环境：default / staging / production，各环境独立 database_id 占位

数据库迁移 0001_init.sql 必须建表：
users, oauth_identities, oauth_states, api_keys, channels, upstream_accounts,
channel_models, account_model_status, credit_snapshots, request_logs, usage_daily,
checkin_jobs, checkin_attempts, checkin_daily_summary, audit_logs, system_settings
字段与 docs/PRD.md 第 8.2 节逐字段一致，包含所有索引与唯一约束；
users 表不得写入 password_hash（保留列但不使用）；
初始数据：插入 trae、codebuddy 两条渠道（base_url 用占位符 https://REPLACE_ME，config_json 写 {"endpoints":{}}）。

路由：
- GET /healthz → { status: "ok", version, now }
- GET /readyz → 执行 SELECT 1 探测 D1，失败返回 503 code=5002
- 其余未匹配路径 → 404，统一响应体

入口导出 fetch / scheduled（空实现，打日志）/ queue（空实现，打日志）。

自测要求：
- test/health.test.ts 断言 /healthz 返回 200 且 body.code === 0
- 用 @cloudflare/vitest-pool-workers 配置 vitest.config.ts，miniflare 绑定 D1 本地实例
- README 给出：pnpm i、pnpm wrangler d1 execute DB --local --file=src/db/0001_init.sql、pnpm dev、curl /healthz

禁止：写任何业务逻辑；写死任何上游 URL。
```

---

## 4. S2 阶段提示词：统一认证 OAuth2 登录、API Key、限流

```text
任务：在 S1 骨架上实现 OAuth2 授权码登录（唯一登录方式，禁止实现密码登录）与 API Key。

交付文件：
- src/lib/crypto.ts：sha256Hex、aesGcmEncrypt、aesGcmDecrypt、randomBase64Url、constantTimeEqual（WebCrypto）
- src/modules/auth/{service,repo}.ts：state 管理、换令牌、取用户信息、身份 upsert
- src/routes/auth/{login,callback,logout}.ts：GET /auth/login、GET /auth/callback、POST /admin/api/auth/logout
- src/routes/admin/auth.ts：GET /admin/api/auth/me
- src/middleware/auth.ts：sessionAuth（JWT 或 Cookie）、apiKeyAuth、requireRole
- src/routes/admin/keys.ts：创建/列表/吊销 API Key
- src/modules/key/{service,repo}.ts
- src/middleware/ratelimit.ts：基于 KV 的固定窗口（RPM + TPM），超限返回 1004 与 Retry-After
- test/oauth.test.ts、test/apikey.test.ts、test/ratelimit.test.ts

OAuth2 三步骤（严格照 PRD 6.7 实现）：
1) GET /auth/login?redirect= ：生成 state = base64url(32 随机字节)；
   INSERT oauth_states(state_hash=sha256Hex(state), redirect_after, ua_hash, expires_at=now+600s)；
   302 到 环境变量 OAUTH_AUTHORIZE_URL，query 为 response_type=code、client_id={OAUTH_CLIENT_ID}、
   redirect_uri={OAUTH_REDIRECT_URI}、state={state}；响应头 Cache-Control: no-store，Referrer-Policy: no-referrer
2) GET /auth/callback?code=&state= ：校验 state（存在 / 未过期 / used_at 为空 / ua_hash 一致）→
   在同一事务内消费（UPDATE ... SET used_at=now WHERE state_hash=? AND used_at IS NULL，changes=0 即拒绝）→
   POST {OAUTH_TOKEN_URL}，Content-Type: application/x-www-form-urlencoded，
   body 为 grant_type=authorization_code、code、client_id、client_secret={OAUTH_CLIENT_SECRET}、redirect_uri；
   校验 token_type 忽略大小写等于 bearer、expires_in>0、access_token 非空
3) GET {OAUTH_USERINFO_URL}，Header Authorization: Bearer {access_token}，Accept: application/json；
   取 sub（缺失回退 id）；两者都没有 → 1006，禁止用 email 兜底

约束：
- state 只存哈希；明文只在跳转 URL 中出现一次，绝不写日志、不落库
- 回调带 error= 参数时直接结束，不调用 token 端点
- token 端点 4xx 禁止重试（授权码一次性）；仅连接失败/无响应时重试 1 次；5xx/超时 → 1008
- redirect_after 只允许站内相对路径：必须以 / 开头，且不含 //、\、%2f%2f，否则回落 /admin
- access_token 默认不持久化：取完 userinfo 后随请求结束丢弃；只有当 system_settings.auth.persist_refresh_token=true 时，
  才用 aesGcmEncrypt 保存 refresh_token 到 oauth_identities.refresh_token_cipher 与 token 过期时间
- 刷新（可选）：grant_type=refresh_token 成功则整体替换密文（旋转）并删除旧值；失败清除密文、置 reauth_required=1，不重试风暴
- 会话：HS256 JWT，payload {sub, role, sid, iat, exp=7200}；Set-Cookie relay_session 属性 HttpOnly; Secure; SameSite=Lax; Path=/
- 准入：按 provider+subject 查 oauth_identities；未命中且 auth.auto_provision=false → 1002；用户 status!=active → 1003
- 不得自动按 email 合并已有账号（防劫持）
- 审计：login_start（记 state_hash 前 8 位）、login_success（记 subject_hash）、login_failure（记原因）、logout

API Key 规则：
- 格式 sk-relay-<32 位 base62>；库内只存 sha256Hex(key) 与 key_prefix=前 12 字符
- apiKeyAuth 顺序：格式 → KV 缓存 60s → 查库 → 状态/过期 → 挂载 ctx.var.apiKey
- 响应绝不返回 key_hash；创建接口只在创建响应里返回一次明文

验收：
- 访问 /admin 无会话 → 302，Location 含 response_type=code 与 state
- 伪造 state 回调 → 400 code=1007；重放同一 state → 同样 1007
- 回调成功 → Set-Cookie 存在；带 Cookie 访问 /admin/api/auth/me → 200 且 role 正确
- 未带凭证访问 /v1/* → 401 code=1001；错误 key → 1002
- 第 61 次/分钟请求 → 429 code=1004 且含 Retry-After
- 单测：state 一次性、token_type 非 Bearer 拒绝、redirect_after 越权回落、JWT 过期拒绝、限流窗口计数
- 全局搜索确认代码中不存在 password / bcrypt / pbkdf2 登录逻辑
```

> 需要新增的环境变量（wrangler secret）：`OAUTH_CLIENT_ID`、`OAUTH_CLIENT_SECRET`、`OAUTH_REDIRECT_URI`、`OAUTH_AUTHORIZE_URL`、`OAUTH_TOKEN_URL`、`OAUTH_USERINFO_URL`。URL 以 Secret 注入而非硬编码，便于切换测试环境。

---

## 5. S3 阶段提示词：渠道与账号管理

```text
任务：实现渠道配置与上游账号 CRUD、凭证加密、账号状态机。

交付文件：
- src/modules/channel/{service,repo}.ts
- src/modules/account/{service,repo}.ts
- src/routes/admin/channels.ts
- src/routes/admin/accounts.ts
- src/modules/account/state.ts（状态机纯函数，可单测）
- test/account.test.ts、test/state.test.ts

接口（严格按 PRD 9.3）：
GET/PATCH /admin/api/channels、GET /admin/api/channels/:id
GET/POST /admin/api/accounts、GET/PATCH/DELETE /admin/api/accounts/:id
POST /admin/api/accounts/:id/rotate-credential
POST /admin/api/accounts/:id/sync
POST /admin/api/accounts/batch-import

关键实现要求：
1. 凭证加密：aesGcmEncrypt(secret, masterKey)，密文格式 base64(nonce[12] + cipher + tag)，credential_key_id 默认 k1；
   masterKey 来源 MASTER_KEY（32 字节 base64），支持 MASTER_KEY_PREVIOUS 用于轮换解密
2. 新增账号：写库 status=pending → 投递 QUEUE_SYNC { type:'onboard', accountId } → 立即返回 201，不等结果
3. 所有查询返回 DTO，剥离 credential_cipher / checkin_credential_cipher，改为返回 credentialFingerprint 后 4 位
4. 状态机：transfer(current, event) 纯函数，事件包括 verify_ok / verify_fail / rate_limited / cooldown_end / fail_threshold / manual_disable / manual_enable；
   非法转移抛错，单测穷举所有状态×事件组合
5. 列表查询：支持 channel/status/tag/关键词筛选，游标分页（id 倒序），limit ≤ 50
6. 批量导入：按行解析 label----credential，逐行返回 { line, ok, accountId?, error? }，行间互不影响
7. 审计：所有写操作写 audit_logs，before/after 中凭证字段替换为 fingerprint

禁止：在接口层直接写 SQL（必须经 repo）；返回任何明文凭证。

验收：
- 新增账号后 GET 详情 status=pending，且响应不含 credential 字段
- 直接查库确认 credential_cipher 非明文
- 轮换凭证：新凭证校验失败时旧凭证保持可用（status 不变）
- 单测：状态机 36 组组合全覆盖
```

---

## 6. S4 阶段提示词：适配器层 + 模型/积分同步

```text
任务：实现适配器抽象、Mock 适配器、Trae/CodeBuddy/WorkBuddy 适配器骨架、以及模型与积分同步。

交付文件：
- src/adapters/registry.ts（按 channel.code 返回 adapter 实例）
- src/adapters/errors.ts（AdapterNotConfigured / AdapterParseError / UpstreamRateLimited / UpstreamAuthError）
- src/adapters/http.ts（带超时的 fetch 封装：connect/idle/total 三层超时、AbortController 合并、UA 注入）
- src/adapters/mock/mock.adapter.ts（可配置延迟、失败率、模型集、积分、签到结果）
- src/adapters/trae/trae.adapter.ts
- src/adapters/codebuddy/codebuddy.adapter.ts
- src/adapters/workbuddy/workbuddy.adapter.ts（仅签到能力，实现 checkin 与可选 checkinStatus）
- src/modules/sync/{service,repo}.ts
- src/queue/sync.consumer.ts
- test/adapter.contract.test.ts、test/sync.test.ts

适配器契约：
- 严格实现 src/contracts/adapter.ts 的 UpstreamAdapter
- 所有端点从 channel.baseUrl + channel.config.endpoints 读取，键名固定：
  verifyPath | modelsPath | creditPath | chatPath | checkinPath | checkinStatusPath
- checkin_base_url 允许与 base_url 不同，取 channel.config.checkin_base_url，缺省回退 base_url
- 任一必需端点缺失 → 抛 AdapterNotConfigured（code=3004），不发起任何网络请求
- 响应解析失败 → 抛 AdapterParseError（code=3004），附 rawExcerpt 截断 512 字符
- 401/403 → UpstreamAuthError（code=2005，retryable=false）
- 429 → UpstreamRateLimited（code=3002，retryable=true，带 retryAfterMs）
- 5xx/超时 → 3001/3003（retryable=true）
- 统一在 http.ts 内做：JSON 解析失败抛 AdapterParseError；超时抛带 code 的错误
- 适配器不直接碰数据库，不打印凭证

Mock 适配器要求（离线开发与测试的唯一依赖）：
- 内置 3 个模型：mock-small / mock-large / mock-vision
- 积分从初始 1000 起，每次 chat 按 token 扣减
- 可注入 { latencyMs, failRate, creditBalance, checkinOutcome } 用于测试路由、熔断与签到
- checkin 返回 success / skipped 两种结果可配置；重复调用默认返回 skipped

同步任务：
- 同步流程：解密凭证 → verify → listModels → getCredit → 差量写库 → 更新账号状态与 credit_balance → 写 audit_logs(action=account.sync)
- 模型差量：新模型 INSERT；消失的置 account_model_status.available=0；恢复的置 1；channel_models 不删除
- 积分：写 credit_snapshots(delta = 本次 - 上次)，同时更新 upstream_accounts.credit_balance / credit_updated_at / avg_daily_consume（近 7 日）
- 失败重试：队列 consumer 内 3 次，退避 2s/8s/30s（用消息重投 + attempt 计数，不用 sleep 循环）
- 队列消息体只有 { type, accountId, scope }，不携带凭证
- 手动接口 POST /admin/api/accounts/:id/sync?scope=models|credit|all 复用同一 service

测试：
- adapter.contract.test.ts 对 Mock 与两个真实适配器跑同一组契约断言（真实适配器用注入的 fake endpoints + 打桩 fetch）
- sync.test.ts 覆盖：新增模型、模型下架、模型恢复、积分下降触发 delta、verify 失败置 invalid

禁止：猜测上游 URL 或字段；在适配器里 log 出 Cookie。
```

> 补充给 AI 的一句关键约束（务必加在提示词末尾）：
> 「三个真实适配器的端点路径与响应字段由我在后续提供抓包结果填充，你现在只需实现框架、错误映射和 TODO 注释标记 `// ENDPOINT: 待填` 的位置，不要自己编造。」

---

## 7. S5 阶段提示词：路由引擎 + 转发 + 记账

```text
任务：实现自动渠道选路、OpenAI 兼容转发（含流式）、失败重试与异步记账。

交付文件：
- src/modules/router/engine.ts（纯函数 selectCandidates(ctx, pool): RouteDecision）
- src/modules/router/score.ts（各策略打分函数，可单测）
- src/modules/router/loader.ts（按 modelKey 载入候选池，KV 缓存 15s）
- src/modules/router/sticky.ts（Durable Object 实现会话粘性）
- src/durable/router.do.ts（并发计数 + 粘性：acquire/release，alarm 清理）
- src/modules/relay/forward.ts（单次尝试：调 adapter.chat + 超时 + 错误映射）
- src/modules/relay/stream.ts（TransformStream 透传 + usage 累计 + 中断处理）
- src/modules/relay/retry.ts（重试决策纯函数 decideRetry(error, attempt, streamStarted)）
- src/modules/billing/settle.ts（预估 + 结算 + usage_daily upsert + Key 配额扣减）
- src/routes/v1/chat.ts、src/routes/v1/models.ts、src/routes/v1/usage.ts
- src/queue/accounting.consumer.ts
- test/router.test.ts、test/retry.test.ts、test/relay.stream.test.ts

选路实现要求（与 PRD 6.3.2 完全一致）：
1. 硬过滤（顺序固定）：账号 status=active、deleted_at 为空、对应 model 的 account_model_status.available=1、
   credit_balance >= router.min_credit、credit_balance >= estimatedCredit、cooldown_until 为空或已过、并发未满、渠道 enabled
2. 打分：balance 策略默认权重 {credit:0.45, avail:0.2, latency:0.15, reliab:0.2}，权重从 system_settings 读取，读不到用默认
3. creditScore = clamp(balance / (avgDailyConsume*3 + 1), 0, 1)
4. latencyScore = 1 - clamp(lastLatencyMs / 5000, 0, 1)；reliabScore = (s+1)/(s+f+2)
5. 最终 score *= weight；同分：balance 高者优先，再 random
6. 返回 primary + 最多 2 个 fallbacks + rejected 明细（含剔除码）
7. 纯函数：不查库、不发网络请求，输入输出全部为参数；时间通过 ctx.now 注入

转发要求：
- 请求超时：连接 5s / 空闲 60s / 总 300s，均来自 channel 配置
- 流式：用 TransformStream，逐块转发；若上游 chunk 不是 SSE 格式，做最小适配后转发；
  结束发送 data: [DONE]；统计 completionTokens（上游无 usage 时按 chunk 字符数/4 估算并标记 estimated=true）
- 已 flush 首字节后发生错误：不再重试，向客户端写一条 { error: { code: '3005' } } 事件并关闭流，日志记 partial
- 非流式：解析 usage；上游无 usage 时估算
- 响应头：X-Trace-Id、X-Relay-Channel、X-Relay-Account-Id（acc_+hash 前 6 位）、X-Relay-Attempts

重试矩阵（严格照 PRD 10.2 实现 decideRetry）：
- retryable && !streamStarted && attempt < maxAttempts(3) && !noFallback → 换下一个 candidate
- 401/403 → 本次不重试同一账号，置 invalid 并投递校验任务；换下一个 candidate
- 429 → cooldown_until = now + 60s * attempt，换下一个
- 解析失败 → 置 invalid，3004，不重试
- 4xx（参数）与内容审核 → 直接返回，不重试

记账（ctx.waitUntil + 队列兜底）：
- 成功：insert request_logs；upsert usage_daily；api_keys.total_credit_used += cost；更新账号 success_count/last_latency_ms
- 失败：同样落一条 request_logs，biz_code 为对应错误码，credit_cost=0
- 预检扣减：进请求路径前用 KV 原子自增做「日积分软预留」，结算时校正；KV 不可用则跳过预检只做后结算

GET /v1/models：返回 enabled 且有可用账号的模型，带 channels 与 available_accounts。

测试：
- router.test.ts 覆盖：单一候选、积分耗尽全剔除、冷却剔除、并发满剔除、权重影响排序、同分决胜
- retry.test.ts 覆盖 10.2 全表
- relay.stream.test.ts 用 Mock 适配器模拟中途断开，断言不重试且日志 partial=true

禁止：在路由中做同步任务；在流式路径中聚合全部 chunk 后再返回。
```

---

## 8. S6 阶段提示词：自动签到

```text
任务：实现 Trae / WorkBuddy 每日自动签到（cron fan-out + queue 执行 + 重试 + 统计）。

交付文件：
- src/modules/checkin/{service,repo,scheduler,executor}.ts
- src/queue/checkin.consumer.ts
- src/index.ts 的 scheduled handler 实现
- src/routes/admin/checkins.ts（检索、手动触发、批量补签）
- test/checkin.test.ts

scheduled 实现要求：
1. 读 system_settings.checkin.enabled，false 直接返回
2. businessDate = 按 Asia/Shanghai 计算 YYYY-MM-DD（用 Intl.DateTimeFormat，不用时区库）
3. 分页查询 auto_checkin_enabled=1 AND status IN ('active','limited') AND deleted_at IS NULL，每页 100，最多 50 页
4. 每个账号：INSERT OR IGNORE checkin_jobs(account_id, business_date, status='pending', provider)（唯一键冲突即跳过）
5. 变更成功的任务：批量投递 QUEUE_CHECKIN，消息体 { jobId }，delaySeconds = random(0, checkin.jitter_max_sec)
6. 写 checkin_daily_summary 的 total
7. 全程不超过 20 秒：只做筛选、插入、投递，不调用上游

executor 要求：
1. 抢占：UPDATE checkin_jobs SET status='running', started_at=? WHERE id=? AND status='pending'，changes=0 直接返回
2. 取凭证：优先 checkin_credential_cipher，为空则回退模型凭证；channel.checkin_provider=none 时直接置 skipped
3. 渠道级并发限制：用 KV 计数 + 最大 checkin.max_concurrent_per_channel；超限则重投（delaySeconds=30）
4. 可选前置：若配置存在 checkinStatusPath 且 system_settings.checkin.precheck_status=true，
   先调 adapter.checkinStatus；checkedIn=true → status='skipped' 直接结束；查询失败则降级继续签到
5. 执行 adapter.checkin(cred)，30 秒超时
6. 结果处理：
   - success：拉一次积分 → credits_before/after/gained → 更新账号 credit_balance、last_checkin_at、checkin_fail_streak=0
   - skipped（今日已签）：status='skipped'，不重试，记 skipped 计数
   - failed：attempt_count++，<3 则重投（30s/120s/600s），否则 status='failed' 且 checkin_fail_streak++
   - 2xx 但响应无法识别（解析不出成功/已签语义）→ failed + 3004 告警，禁止猜测为成功
7. 每次尝试写 checkin_attempts（含 raw_excerpt 截断 512 字符、脱敏）
8. 单账号 checkin_fail_streak >= 3 → 置 auto_checkin_enabled=0 并写审计

手动接口：
- POST /admin/api/accounts/:id/checkin：同步创建/复用今日 job 并立即执行（走同一 executor），返回 jobId 与结果
- POST /admin/api/checkins/batch-retry?date=：把当日 failed 任务重置为 pending 并重投

测试：
- 同账号同业务日重复投递只产生 1 条 job（唯一键 + 抢占）
- 模拟失败 3 次后 status=failed 且 fail_streak=1
- 模拟 skipped 不重试
- 用 miniflare 的 scheduled 触发断言队列写入条数

禁止：在 scheduled 中直接调上游；用 sleep 实现退避；跨业务日归属。
```

---

## 9. S7 阶段提示词：日志、指标、归档

```text
任务：实现日志检索、用量聚合查询、指标概览与 R2 归档。

交付文件：
- src/modules/log/{repo,service}.ts
- src/routes/admin/logs.ts、src/routes/admin/metrics.ts、src/routes/admin/audit.ts
- src/modules/metrics/{overview,aggregate}.ts
- src/queue/archive.consumer.ts（每日归档）
- test/log.test.ts

要求：
1. GET /admin/api/logs：时间区间（默认近 1h）+ apiKeyId + channelId + accountId + modelKey + bizCode + 游标分页；
   返回字段不含 error_message 之外的敏感信息；单次最多 200 条
2. GET /admin/api/metrics/overview?window=24h 返回：
   requestCount、successRate、p50LatencyMs、p95LatencyMs、creditCost、activeAccounts、accountsInCooldown、
   checkinSuccessRate、channelHealth[{channelCode, availableAccounts, successRate}]
   实现：优先读 usage_daily（窗口 ≥ 1 天），窗口 < 1 天则按 request_logs 聚合 + KV 缓存 60s
3. GET /admin/api/audit-logs：按 actor/target/action/时间检索，只读
4. 归档：scheduled 每日执行一次（另设 cron 或复用同一 cron 的分支）：
   把 created_at < now-30d 的 request_logs 分批（每批 1000）写 NDJSON 到 R2（key: logs/YYYY/MM/DD/<ulid>.ndjson），
   成功后删除 D1 记录；失败保留并在下次重试
5. 所有聚合查询必须有索引支撑，禁止全表扫描；必要时在 0002_*.sql 增加索引迁移

测试：
- 分页游标翻页无重复无遗漏
- 指标与人工构造的 10 条日志计算结果一致
- 归档后 D1 条数为 0 且 R2 对象存在（用 miniflare R2 mock）

禁止：在日志查询里 SELECT *；返回凭证字段。
```

---

## 10. S8 阶段提示词：管理控制台 + 加固 + 部署

```text
任务：交付可用的管理控制台与上线清单。

前端约束：
- Vue 3 + Vite + Element Plus，构建产物 dist/ 由 Workers Assets 托管
- 不使用 npm 之外的重型脚手架；不引入状态机库
- 目录：web/src/{api,views,components,router,store}
- 页面：登录 / 账号列表(含状态徽标与积分) / 账号详情(模型、积分曲线、最近错误) / 渠道配置 /
        模型管理 / 日志检索 / 签到看板 / 配置 / 用户与密钥
- 所有接口调用走统一封装的 fetch，自动带 Authorization 与处理 401 跳登录
- 凭证输入框 type=password，提交后清空；账号详情页不提供"查看凭证"

wrangler.toml 增加：
- [assets] directory = "./web/dist"  bindings = [{ name = "ASSETS" }]
- run_worker_first = ["/admin/api/*", "/v1/*"]

加固清单（逐条实现并在 README 勾选）：
1. 全站 CORS 白名单（默认仅管理端域名）
2. 安全响应头：X-Content-Type-Options、Referrer-Policy、Content-Security-Policy（管理端）
3. 登录爆破防护与审计
4. 错误响应不返回 stack
5. 请求体大小限制 1MB（中间件层）
6. /v1/* 关闭 CORS 通配，按 Key 策略控制
7. 所有 TODO 位置标注清楚并汇总成表

部署文档 README.deploy.md 必须包含：
- wrangler login / d1 create / d1 migrations apply / kv namespace create / r2 bucket create / queue create
- secret put：MASTER_KEY、ADMIN_JWT_SECRET、IP_SALT
- cron 说明（UTC，对应北京时间）
- 版本发布与回滚：wrangler versions upload + wrangler versions deploy
- 上线检查表：渠道 base_url 已填、endpoints 已填、至少 1 个账号 active、签到开关状态确认
```

---

## 11. 增量与修复提示词模板

### 11.1 缺陷修复

```text
上下文：项目为 Cloudflare Workers + Hono + D1，契约在 src/contracts，禁止改签名。
现象：<粘贴完整报错栈与相关请求/响应>
期望：<一句话描述正确行为>
已知信息：<最近改动的文件、复现命令>

要求：
1. 先用 3 句话给出根因判断，不做大范围重构
2. 只改必要文件，列出改动点（文件 + 行为变化）
3. 补一个能复现该缺陷的单测，并说明修复前会失败
4. 给出验证命令
```

### 11.2 功能增量

```text
在现有实现上增加：<功能描述>
约束：
- 不改动 src/contracts 的既有类型；如需新增字段，用可选字段并说明兼容性
- 新增 SQL 用 000N_*.sql，不改历史迁移
- 新增接口必须沿用统一响应体与 AppError
- 给出影响面分析：受影响的接口、索引、队列消息
- 必须补单测，并在最后更新 README 的接口清单
```

### 11.3 性能优化

```text
目标：把 <接口/流程> 的 P95 从 <当前> 降到 <目标>。
请给出：
1. 当前瓶颈定位（查询次数、N+1、无索引、串行上游调用、流式聚合）
2. 优化方案（KV 缓存键与 TTL、SQL 索引、批量 batch、并发上限）
3. 代码改动（完整文件）
4. 压测方法（本地 miniflare 或 staging 的 curl 循环脚本）
```

---

## 12. 常见失败与应对

| 现象 | 原因 | 应对提示词补充 |
| --- | --- | --- |
| AI 编造上游 URL / 字段 | 契约里没给端点 | 强调「`// ENDPOINT: 待填` 占位，缺失抛 AdapterNotConfigured」 |
| 代码用了 `process.env` / `fs` | 默认 Node 惯性 | 强调「仅 `c.env`，WebCrypto，禁止 Node API」 |
| D1 查询报参数过多 | D1 单条 SQL 绑定参数上限 100 | 要求「批量写入按 50 条一批，或用 db.batch 多语句」 |
| 流式响应被整体缓冲 | 用了 `await res.text()` | 要求「只能 `res.body.pipeThrough(new TransformStream(...))`」 |
| 请求路径超 CPU 限制 | 在 fetch 内做同步/聚合 | 要求「重活下沉 queue，fetch 内最多 3 次 DB 往返」 |
| 签到重复执行 | 无唯一键或先查后写 | 要求「唯一键 + 条件更新抢占，禁止 select-then-insert」 |
| 类型全 any | 赶进度 | 要求「noImplicitAny + 禁止 as any，用 zod 推导类型」 |
| 一次输出 3000 行被截断 | 单阶段任务过大 | 拆成「先接口与 repo，再 service，再路由」三轮 |

## 13. 每阶段自检清单（贴给 AI 让它自查）

```text
请对照以下清单逐条自查并给出结论（通过/不通过 + 原因）：
1. pnpm typecheck 无错误，无 any，无 ts-ignore
2. pnpm test 全部通过，新增代码有对应单测
3. 无 Node 专属 API；无 process.env；仅 c.env
4. 无明文凭证出现在日志、响应、错误信息、测试快照中
5. 所有 SQL 参数化，无字符串拼接
6. 所有外部输入经 zod 校验
7. 请求路径内无循环调用上游、无全表扫描、无 sleep
8. 流式路径无整体缓冲
9. 统一响应体与 AppError 使用一致，错误码来自 PRD 10.1
10. 契约文件未被修改；如需修改已单独说明并等待确认
11. 未编造任何上游 URL/字段；TODO 位置已用 `// ENDPOINT: 待填` 标注
12. 新增的 wrangler 绑定与迁移文件已在 README 中说明
```
