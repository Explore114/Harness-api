# AI 中转站 产品需求文档（PRD）

| 项目 | 内容 |
| --- | --- |
| 产品名称 | AI 中转站（AI Relay Station） |
| 文档版本 | v1.0 |
| 文档状态 | 待评审 |
| 部署形态 | Cloudflare Workers（单区域入口 + 边缘分发） |
| 编写日期 | 2026-12-13 |
| 关联文档 | `docs/AI_CODE_PROMPTS.md`（配套代码生成提示词） |

**变更记录**

| 版本 | 日期 | 变更内容 | 作者 |
| --- | --- | --- | --- |
| v1.0 | 2026-12-13 | 首版：目标范围、角色、五大功能模块、流程、数据字段、异常规则、非功能需求 | - |

---

## 1. 背景与问题定义

团队/个人持有多个 AI 编程助手上游账号（Trae、CodeBuddy 等），当前存在四个具体问题：

1. **账号分散**：账号凭证散落在各人本地，模型能力与剩余积分不透明，无法统一调度。
2. **额度浪费**：单个账号积分耗尽后请求直接失败，其他账号的剩余积分闲置。
3. **手工签到**：Trae 与 WorkBuddy 需每日手动签到领积分，漏签即损失当日额度。
4. **缺乏观测**：谁在调用、调了哪个账号、消耗多少积分、失败原因是什么，均无记录。

本产品在 Cloudflare Workers 上构建一个轻量网关：统一纳管上游账号、自动同步模型与积分、按需智能路由请求、每日自动签到，并留存可检索的调用与签到日志。

## 2. 产品目标与范围

### 2.1 产品目标

| 编号 | 目标 | 可量化指标 |
| --- | --- | --- |
| G1 | 账号统一纳管 | 新增账号到「模型列表 + 积分」可见 ≤ 60 秒；支持 100+ 账号 |
| G2 | 请求自动路由 | 自动渠道模式选路成功率 ≥ 99%；上游可服务时整体请求成功率 ≥ 97% |
| G3 | 额度利用率最大化 | 因「单账号积分耗尽」导致的失败率 < 0.5%；账号积分低于阈值自动降权 |
| G4 | 签到零人工 | 已开启自动签到的账号签到成功率 ≥ 95%，漏签率 < 1% |
| G5 | 全链路可观测 | 100% 请求带 `trace_id`；可按 Key / 渠道 / 账号 / 模型 / 时间检索 |
| G6 | 低侵入转发 | 网关自身额外延迟 P95 ≤ 200ms；首字节（TTFB）额外开销 ≤ 300ms |

### 2.2 范围内（In Scope）

- 渠道（Trae / CodeBuddy）与上游账号的增删改查、凭证加密存储、状态机管理。
- 账号接入后自动拉取可用模型列表与剩余积分，并支持定时/手动/惰性同步。
- OpenAI 兼容的请求入口 `/v1/chat/completions`（含流式），固定渠道与自动渠道两种模式。
- 自动渠道的路由打分、硬过滤、失败重试与跨账号故障转移。
- Trae 与 WorkBuddy 的每日自动签到（定时 fan-out + 队列执行 + 失败重试）。
- 统一认证 OAuth2 授权码登录（**唯一**登录方式，不提供本地密码登录）。
- 请求日志、签到日志、审计日志、用量聚合与基础监控指标。
- 平台密钥（API Key）鉴权、限流与配额控制。
- 管理端 Web 控制台（第二优先级，先接口后界面）。

### 2.3 范围外（Out of Scope）

| 项 | 说明 |
| --- | --- |
| 在线支付与充值 | v1 不做计费闭环，平台积分仅用于内部配额控制 |
| 多租户与组织隔离 | v1 单租户；数据结构预留 `tenant_id` 但逻辑不启用 |
| 多模态文件上传 | 仅支持文本 + 图片 URL 透传，不做文件托管 |
| 自建模型推理 | 不托管模型权重，只做转发 |
| 上游协议逆向工程 | 本文档只定义适配器契约与采集点，具体上游端点由实施方按合法方式确认 |
| 高可用多活 | v1 依赖 Cloudflare 单区域 D1，不做跨云双活 |

### 2.4 关键假设与风险

| 编号 | 假设/风险 | 影响 | 应对 |
| --- | --- | --- | --- |
| R1 | 上游（Trae/CodeBuddy/WorkBuddy）未提供公开的「积分查询 / 模型列表 / 签到」官方 API | 同步与签到依赖网页会话接口（Cookie/Bearer），协议可能随时变更 | 适配器抽象 + 版本号 + 契约测试 + Mock 兜底 + 解析失败告警（`3004`） |
| R2 | 使用非官方接口可能违反上游服务条款，存在账号被限制的风险 | 账号不可用、法律与合规风险 | 上线前完成合规评估并在内部制度中明确用途边界；对单账号做频率上限与随机抖动；账号异常立即隔离不重试 |
| R3 | Cloudflare Workers 运行时限制（CPU 时间、子请求数、单次执行时长、D1 写入配额） | 高并发或批量同步失败 | 重活下沉到 Queues 消费者；请求路径只做「读 + 一次转发 + 异步记账」；D1 只存热数据 |
| R4 | 凭证泄露 | 上游账号被盗用 | AES-256-GCM 加密存储、密钥版本化、日志强制脱敏、后台不回显明文 |
| R5 | 上游模型名频繁变动 | 用户调用 404 | 模型别名表 + 下架标记（不物理删除）+ 兼容映射 |
| R6 | 单账号并发过高被风控 | 403/429 连锁失败 | 账号级并发上限 + 指数退避 + 冷却期 + 熔断 |
| R7 | 统一认证服务不可用 | 管理员无法登录，运维中断 | 已签发会话在有效期内继续可用；登录入口降级提示；备用管理员账号（仅数据库侧预置，需审批启用） |
| R8 | `state` 泄露或被重放 | 登录 CSRF / 会话劫持 | 32 字节随机 + 10 分钟 TTL + 一次性消费 + UA 哈希绑定 + 失败不区分原因 |

## 3. 术语表

| 术语 | 定义 |
| --- | --- |
| 渠道 Channel | 上游协议族，取值 `trae` / `codebuddy`，包含 base_url、适配器版本、默认并发等公共配置 |
| 上游账号 Account | 渠道下的一个具体账号凭证，是真正承载额度与请求的实体 |
| 适配器 Adapter | 屏蔽上游协议差异的实现，统一暴露 `verify / listModels / getCredit / chat / checkin` |
| 自动渠道 Auto Route | 请求只指定模型、不指定账号，由路由引擎按策略选账号 |
| 平台密钥 API Key | 调用方访问中转站的凭证，形如 `sk-relay-xxxx` |
| 平台积分 | 平台侧配额单位，按模型单价折算，用于限流与配额，不等于上游积分 |
| 上游积分 | 上游账号真实的剩余额度，由同步任务采集 |
| 业务日 Business Date | 签到幂等维度，按 `Asia/Shanghai` 计算的 `YYYY-MM-DD` |
| 签到任务 Job | 一个账号在一个业务日内的一次签到，唯一键 `(account_id, business_date)` |
| 冷却 Cooldown | 账号在限流/失败后的一段时间内不被选中 |
| 粘性会话 Sticky | 同一会话在短时间内复用同一账号，避免上下文与额度跳变 |
| 统一认证 IdP | 平台唯一身份提供方 `https://cloud.hopex.top`，采用 OAuth2 授权码流程 |
| 授权码 Code | 授权页回调返回的一次性凭证，仅用于服务端换取令牌 |
| state | 服务端生成的随机串，用于防 CSRF 与回调重放，一次性消费 |
| subject | 统一认证返回的稳定用户标识（`sub`，缺失回退 `id`），是身份绑定的唯一键 |

## 4. 用户角色与权限

| 角色 | 说明 | 典型操作 |
| --- | --- | --- |
| 超级管理员 `admin` | 平台所有者 | 全部操作，含用户、密钥策略、系统配置、密钥轮换 |
| 运维 `operator` | 日常维护者 | 渠道/账号增删改、触发同步与签到、查看日志、处理告警；不可管理用户与全局配额 |
| 调用方 `developer` | 使用 API 的开发者 | 仅使用自己的 API Key 调用与查询自身用量 |
| 审计员 `auditor` | 合规/审计 | 只读：日志、审计记录、配置快照 |

**权限矩阵**

| 能力 | admin | operator | developer | auditor |
| --- | --- | --- | --- | --- |
| 渠道与账号管理 | 写 | 写 | - | 读 |
| 查看凭证明文 | 否（仅可轮换） | 否 | 否 | 否 |
| 触发同步 / 签到 | 是 | 是 | - | 只读 |
| 请求日志检索 | 全部 | 全部 | 仅本人 | 全部 |
| 用户与密钥管理 | 是 | 否 | 否 | 读（脱敏） |
| 系统配置与告警阈值 | 是 | 读 | - | 读 |
| 审计日志 | 读 | 读 | - | 读 |

## 5. 总体架构

### 5.1 部署拓扑

```mermaid
flowchart LR
  subgraph Client
    C1[业务应用 / SDK]
    C2[管理控制台 SPA]
  end
  subgraph CF["Cloudflare"]
    W["Worker: fetch / scheduled / queue"]
    DO["Durable Object<br/>并发计数 + 会话粘性"]
    D1[("D1<br/>元数据 / 日志 / 任务")]
    KV[("KV<br/>热点缓存 / 限流")]
    Q["Queues<br/>签到 + 异步同步"]
    R2[("R2<br/>日志归档")]
    AE["Analytics Engine<br/>请求级指标"]
  end
  U1["Trae 上游"]
  U2["CodeBuddy 上游"]
  U3["WorkBuddy 上游"]
  IDP["统一认证 cloud.hopex.top<br/>authorize / token / userinfo"]
  C1 --> W
  C2 -->|"GET /auth/login"| W
  C2 -->|"授权码流程 302"| IDP
  IDP -->|"code + state"| W
  W -->|"换取令牌 / 取用户信息"| IDP
  W --> DO
  W --> D1
  W --> KV
  W --> Q
  W --> AE
  Q --> W
  W --> R2
  W --> U1
  W --> U2
  W --> U3
```

### 5.2 分层

| 层 | 职责 | 组件 |
| --- | --- | --- |
| 接入层 | 路由、鉴权、限流、参数校验、错误封装、trace | Hono 中间件 |
| 路由层 | 硬过滤 + 打分 + 粘性 + 故障转移 | Router Engine（纯函数 + D1 读） |
| 适配层 | 上游协议翻译、凭证注入、响应归一化 | `adapters/*`，每个渠道一个实现 + 一个 Mock |
| 数据层 | D1 仓储、KV 缓存、R2 归档 | repository / cache |
| 调度层 | 定时 fan-out、队列消费、重试、告警 | `scheduled` + `queue` handler |

**关键约束**：请求路径（`fetch`）只允许「鉴权 → 选路 → 一次转发 → 异步记账」，**不得**在请求路径内做全量同步、批量签到、复杂聚合查询。

### 5.3 请求时序（自动渠道 + 流式）

```mermaid
sequenceDiagram
  participant C as Client
  participant W as Worker
  participant R as Router
  participant A as Adapter
  participant U as Upstream
  participant D as D1/Queue
  C->>W: POST /v1/chat/completions (Bearer sk-relay-*)
  W->>W: 鉴权 + 限流 + 参数校验
  W->>R: route(model, mode=auto, sessionKey)
  R->>D: 读取候选账号与模型可用性（KV 命中优先）
  R-->>W: 选中 account + 备用链
  W->>A: chat(normalized, credential)
  A->>U: 上游请求（注入 Cookie/Bearer）
  U-->>A: SSE 流
  A-->>W: 归一化 SSE
  W-->>C: 透传流 + X-Relay-* 响应头
  W->>D: 异步写 request_logs / usage_daily / 扣减配额
```

## 6. 功能模块说明

优先级：`P0` 首版必须交付，`P1` 首个迭代内，`P2` 可延后。

### 6.1 渠道与账号管理

#### 6.1.1 渠道管理

| 编号 | 需求 | 说明 | 优先级 |
| --- | --- | --- | --- |
| FR-CH-01 | 渠道列表与启停 | 内置 `trae`、`codebuddy` 两条渠道，不可删除只可禁用；禁用后该渠道下所有账号不参与路由 | P0 |
| FR-CH-02 | 渠道协议配置 | 可配置 `base_url`、`adapter_version`、连接超时、空闲超时、默认并发上限、签到 provider 映射 | P0 |
| FR-CH-03 | 渠道健康检查 | 手动/定时对渠道做一次轻量探测（如一次模型列表请求），结果写入渠道健康度 | P1 |
| FR-CH-04 | 渠道优先级 | 自动路由时同分账号按渠道 `priority` 决胜 | P1 |

**验收标准**：禁用 `trae` 后，固定渠道请求 `channel=trae` 返回 `2001`，自动渠道请求不再选中该渠道账号，且日志中 `biz_code=2001` 可查。

#### 6.1.2 账号管理

| 编号 | 需求 | 说明 | 优先级 |
| --- | --- | --- | --- |
| FR-AC-01 | 新增账号 | 必填：渠道、标签名、凭证类型（`cookie` / `bearer`）、凭证内容；可选：权重、并发上限、自动签到开关 | P0 |
| FR-AC-02 | 接入即自检 | 创建后立即异步执行「校验凭证 → 拉模型 → 拉积分」，三步全成功置 `active`；任一步失败置 `pending` 并记录 `last_error` | P0 |
| FR-AC-03 | 凭证加密 | 凭证落库前 AES-256-GCM 加密，字段含 `credential_key_id` 支持轮换；任何接口不回显明文，仅展示指纹后四位 | P0 |
| FR-AC-04 | 凭证轮换 | 提交新凭证 → 先校验再覆盖，失败保持旧凭证可用 | P0 |
| FR-AC-05 | 状态机与手动干预 | 支持手动置 `disabled` / 解除 `cooldown` / 强制重新校验 | P0 |
| FR-AC-06 | 权重与并发 | `weight` 影响打分，`concurrency_limit` 由 Durable Object 计数强制 | P0 |
| FR-AC-07 | 账号模型清单 | 展示该账号可用模型、最近一次可用性检测时间与延迟 | P0 |
| FR-AC-08 | 积分详情 | 展示当前积分、24h/7d 消耗、最近 20 次快照 | P1 |
| FR-AC-09 | 批量导入 | 粘贴多行 `label----credential`，逐条异步导入并返回逐行结果 | P1 |
| FR-AC-10 | 软删除 | 删除仅置 `deleted_at`，历史日志保留可追溯 | P1 |
| FR-AC-11 | 账号标签 | 支持 `env`（prod/test）、`owner` 标签用于筛选与告警路由 | P2 |

**账号状态机**

```
pending --自检成功--> active
active --429/积分不足--> limited --冷却结束且积分恢复--> active
active --连续失败/手动--> cooldown --> active
active|limited --401/403/解析失败--> invalid --> (重新校验) active
任意 --手动禁用--> disabled --启用--> pending
```

| 状态 | 是否参与路由 | 触发条件 |
| --- | --- | --- |
| `pending` | 否 | 新建未完成自检 |
| `active` | 是 | 自检通过且未冷却 |
| `limited` | 否（或仅兜底） | 上游 429 / 积分低于阈值 |
| `cooldown` | 否 | 连续失败达阈值，`cooldown_until` 未到 |
| `invalid` | 否 | 凭证失效或上游协议解析失败 |
| `disabled` | 否 | 人工禁用 |

### 6.2 模型与积分同步

| 编号 | 需求 | 说明 | 优先级 |
| --- | --- | --- | --- |
| FR-SY-01 | 手动同步 | 账号维度与渠道维度均可手动触发；返回本次新增/下架/恢复数量 | P0 |
| FR-SY-02 | 定时同步 | 模型列表每 6 小时、积分每 30 分钟（均可配置）；单次 cron 内部按渠道分片，避免一次打满 | P0 |
| FR-SY-03 | 差量更新 | 上游返回的模型与库内做 diff：新增插入、消失置 `available=0`、恢复置 1；**不物理删除**历史模型 | P0 |
| FR-SY-04 | 积分快照 | 每次采集写 `credit_snapshots`，并据前后差值推算该周期消耗 | P0 |
| FR-SY-05 | 惰性刷新 | 路由前若账号积分数据陈旧（> `stale_seconds`，默认 600s），异步投递刷新任务，本次请求仍用旧值 | P1 |
| FR-SY-06 | 同步失败处理 | 单账号失败重试 3 次（指数退避），仍失败标记 `sync_failed` 并计数；连续 3 次失败触发告警 | P0 |
| FR-SY-07 | 模型别名 | 支持把用户侧模型名映射到上游 `upstream_model_key`，用于版本迁移 | P1 |
| FR-SY-08 | 同步日志 | 每次同步写一条审计记录（`audit_logs`，`action=account.sync`）：渠道、账号、动作、数量、耗时、错误摘要 | P0 |

**同步语义**

- 模型列表是账号级事实：`account_model_status` 记录「账号 × 模型」的可用性，渠道级 `channel_models` 只存展示名、能力标签、单价等公共属性。
- 积分是单调变化的观测量：写入只追加快照并更新账号上的冗余字段 `credit_balance` + `credit_updated_at`，不做历史更新。

### 6.3 请求路由与转发

#### 6.3.1 入口契约

- 路径：`POST /v1/chat/completions`（OpenAI 兼容），`GET /v1/models`，`GET /v1/usage`。
- 鉴权：`Authorization: Bearer sk-relay-...`。
- 选路提示头（均可选）：

| Header | 取值 | 语义 |
| --- | --- | --- |
| `X-Relay-Channel` | `trae` / `codebuddy` | 固定渠道；缺省或 `auto` 走自动渠道 |
| `X-Relay-Strategy` | `balance` / `latency` / `cost` | 自动选路策略，默认 `balance` |
| `X-Relay-Session` | 任意字符串 | 粘性会话键，建议传对话 ID |
| `X-Relay-No-Fallback` | `1` | 禁止跨账号重试 |

响应头回传：`X-Relay-Channel`、`X-Relay-Account-Id`（脱敏）、`X-Relay-Attempts`、`X-Trace-Id`。

#### 6.3.2 路由规则

| 编号 | 需求 | 优先级 |
| --- | --- | --- |
| FR-RT-01 | OpenAI 兼容转发，支持 `stream=true` 的 SSE 透传 | P0 |
| FR-RT-02 | 固定渠道模式：只在该渠道内选账号 | P0 |
| FR-RT-03 | 自动渠道模式：全渠道候选池打分选优 | P0 |
| FR-RT-04 | 硬过滤：`status=active`、模型可用、积分 ≥ 预估成本、未冷却、并发未满、凭证未失效 | P0 |
| FR-RT-05 | 失败重试：可重试错误换账号重试，最多 3 次尝试 | P0 |
| FR-RT-06 | 流式中断：已向客户端输出字节后不重试，落 `partial` 并记录 `3005` | P0 |
| FR-RT-07 | 粘性会话：10 分钟内同 `X-Relay-Session` 优先复用原账号（账号健康时） | P1 |
| FR-RT-08 | 能力校验：请求用到 tools/vision 而上游账号模型不支持时直接 `2003`，不浪费一次上游调用 | P0 |
| FR-RT-09 | 参数归一化：`max_tokens`、`temperature`、`stop`、`tools` 按适配器映射 | P0 |
| FR-RT-10 | 限流与配额：Key 级 RPM/TPM + 日积分上限，超限 `429` 带 `Retry-After` | P0 |
| FR-RT-11 | 用量结算：先预估后结算，差额补偿；记录到 `request_logs` 与 `usage_daily` | P0 |
| FR-RT-12 | 幂等去重：非流式请求带 `X-Idempotency-Key` 时 30 秒内返回缓存结果 | P2 |

**自动渠道打分（默认策略 `balance`）**

```
硬过滤后得到候选集合 S
对每个 a ∈ S:
  creditScore   = clamp(a.credit_balance / (a.avg_daily_consume * 3 + 1), 0, 1)
  availScore    = a.model_available ? 1 : 0            // 硬过滤后恒为 1
  latencyScore  = 1 - clamp(a.last_latency_ms / 5000, 0, 1)
  reliabScore   = (a.success_count + 1) / (a.success_count + a.failure_count + 2)
  score = w_credit*creditScore + w_avail*availScore
        + w_latency*latencyScore + w_reliab*reliabScore
  score = score * a.weight * channel.priority_factor
选择 argmax(score)；同分按 credit_balance 高者优先，再按 random 打破平局
```

默认权重：`w_credit=0.45, w_avail=0.20, w_latency=0.15, w_reliab=0.20`，全部可在系统配置中调整。

`latency` 策略：`score = 0.6*latencyScore + 0.2*creditScore + 0.2*reliabScore`。
`cost` 策略：按模型单价升序 + 可靠性阈值过滤。

#### 6.3.3 备用链与故障转移

1. 首选账号失败且错误可重试 → 从候选集剔除该账号，重新打分选下一个。
2. 每次尝试单独计 `attempt` 序号，最终日志记录 `fallback_chain`（JSON 数组，脱敏）。
3. 同一请求最多 3 次尝试；同一账号在同一请求内不重复使用。
4. `401/403` → 账号置 `invalid` 并触发重新校验任务；不消耗重试次数之外的额外尝试。
5. `429` → 账号置 `limited` 并设置 `cooldown_until = now + 60s * 尝试次数`。
6. 全部候选耗尽 → 返回 `2002`（无可用账号），并附带各候选被剔除的原因（仅管理端可见）。

### 6.4 自动签到

| 编号 | 需求 | 说明 | 优先级 |
| --- | --- | --- | --- |
| FR-CI-01 | 账号级开关 | `auto_checkin_enabled` 默认关闭，需显式开启 | P0 |
| FR-CI-02 | 每日定时 | 单个 cron（建议 `0 16 * * *` UTC，即北京时间 00:00）触发 fan-out：筛选开启账号，写入 `checkin_jobs` 并投递队列 | P0 |
| FR-CI-03 | 业务日幂等 | `(account_id, business_date)` 唯一索引；重复投递返回既有任务，不重复签到 | P0 |
| FR-CI-04 | 抖动与并发 | 每个任务延迟 `random(0, 30min)`；渠道级并发上限（默认 5），避免触发风控 | P0 |
| FR-CI-05 | 重试 | 失败按 30s / 2min / 10min 退避重试，最多 3 次；仍失败置 `failed` | P0 |
| FR-CI-06 | 签到后同步 | 签到成功立即拉取一次积分，写快照并计算 `credits_gained` | P0 |
| FR-CI-07 | 手动触发 | 支持单账号「立即签到」与「批量补签今日」 | P0 |
| FR-CI-08 | 失败告警 | 单账号连续 3 个业务日失败 → 告警；当日失败率 > 20% → 告警 | P1 |
| FR-CI-09 | 历史与统计 | 按账号/日期/状态检索；展示近 30 天成功率与累计获得积分 | P0 |
| FR-CI-10 | 已签到识别 | 上游返回「今日已签到」视为 `success`（`skipped_already`），不重试 | P1 |
| FR-CI-11 | 凭证解耦 | `checkin_provider` 与模型渠道解耦：CodeBuddy 账号可配置 WorkBuddy 签到凭证；某账号无独立签到凭证时复用模型凭证 | P0 |
| FR-CI-12 | 窗口约束 | 若任务因队列积压跨过业务日，仍以 `business_date` 归属，不串日重签 | P1 |
| FR-CI-13 | 签到前置查询 | 渠道配置了 `checkinStatusPath` 且开关开启时，先查「今日是否已签」，已签直接置 `skipped`；查询失败降级为直接签到 | P1 |
| FR-CI-14 | 收益核算 | 签到成功后立即拉取一次积分，`credits_gained = 签到后 - 签到前`；两次调用未都成功时留空并标记估算 | P0 |

**签到执行语义**

- fan-out 阶段只做「筛选 + 建任务 + 投递」，不执行真实签到（避免 cron 超时）。
- 消费者逐个执行，执行前用条件更新 `UPDATE checkin_jobs SET status='running' WHERE id=? AND status='pending'` 抢占，抢占失败即跳过（天然防重）。
- 单账号执行超时 30 秒；超时按失败处理并入重试。
- 签到结果分三类：`success`（获得积分）、`skipped`（今日已签）、`failed`。

### 6.5 日志与监控

| 编号 | 需求 | 说明 | 优先级 |
| --- | --- | --- | --- |
| FR-LG-01 | 请求日志 | 每次请求一条：trace、Key、模式、渠道、账号、模型、状态、token、积分、延迟、TTFB、重试次数、错误码 | P0 |
| FR-LG-02 | 日志检索 | 按时间区间 + Key/渠道/账号/模型/状态/错误码 组合筛选，游标分页 | P0 |
| FR-LG-03 | 用量聚合 | `usage_daily` 按「日 × 用户 × Key × 渠道 × 模型」聚合请求数、token、积分 | P0 |
| FR-LG-04 | 指标概览 | 近 24h QPS、成功率、P50/P95 延迟、积分消耗、账号健康分布、签到成功率 | P1 |
| FR-LG-05 | 归档 | 超过 30 天的请求日志导出 NDJSON 至 R2，D1 删除；可按需回捞 | P1 |
| FR-LG-06 | 告警通道 | Webhook（飞书/钉钉/Slack）+ 邮件；支持按渠道/账号绑定不同接收人 | P1 |
| FR-LG-07 | 审计日志 | 所有管理端写操作记录 before/after（凭证仅记指纹） | P0 |
| FR-LG-08 | Trace 透传 | 接受入站 `X-Trace-Id`，缺失则生成 ULID；全链路日志携带 | P0 |
| FR-LG-09 | 脱敏 | 凭证、Authorization、Cookie、完整 prompt 默认不落库；`request_body_sample` 采样率默认 0 | P0 |
| FR-LG-10 | 上游原文留存 | 仅保存截断后的 512 字符错误摘要，不保存完整响应体 | P0 |

### 6.6 用户与密钥管理

| 编号 | 需求 | 说明 | 优先级 |
| --- | --- | --- | --- |
| FR-UA-01 | 统一认证登录 | **仅**采用 OAuth2 授权码流程（Authorization Code Flow）接入统一认证，不提供本地密码登录；详见 6.7 | P0 |
| FR-UA-02 | API Key 生命周期 | 创建时明文仅显示一次；库内存 `key_hash`(SHA-256) + `key_prefix`(前 12 位)；可吊销、可设过期 | P0 |
| FR-UA-03 | Key 级策略 | RPM、并发、日积分上限、可用渠道白名单、可用模型白名单 | P0 |
| FR-UA-04 | 用量自助查询 | `GET /v1/usage?from=&to=` 返回本人聚合用量 | P1 |
| FR-UA-05 | 登录安全 | state 一次性防伪、redirect_uri 精确匹配、令牌加密存储、会话有效期 2h；管理端会话与 API Key 完全隔离 | P0 |
| FR-UA-06 | 身份与角色分离 | 认证只证明「你是谁」，角色由平台 `users.role` 决定；统一认证返回的字段不参与授权判断 | P0 |
| FR-UA-07 | 会话登出 | 清除会话 Cookie；若持久化了 refresh_token，一并清除密文并标记需重新授权 | P1 |

### 6.7 统一认证登录（OAuth2 授权码流程）

#### 6.7.1 设计原则与边界

| 编号 | 原则 | 说明 |
| --- | --- | --- |
| AU-01 | 唯一登录方式 | 平台**不提供**用户名密码登录、不提供短信/邮箱验证码登录，仅接入统一认证的 OAuth2 授权码流程（`response_type=code`） |
| AU-02 | 密钥不进前端 | `client_secret` 只存在于 Worker Secret；浏览器侧只能看到 `client_id`、`redirect_uri`、`state` |
| AU-03 | 授权码一次性 | `code` 只能换取一次令牌；服务端不落库、不写日志、不放入任何响应 |
| AU-04 | 身份与授权分离 | 统一认证只回答「你是谁」，平台角色由 `users.role` 决定，不信任上游返回的角色/权限字段 |
| AU-05 | 最小令牌留存 | 换取用户信息后立即丢弃 `access_token`；仅在显式开启时才加密保存 `refresh_token` |
| AU-06 | 失败不泄露细节 | 对外统一提示「登录已失效，请重新登录」，具体原因只进服务端日志 |

**参与方**：浏览器（管理控制台 SPA）、平台服务端（Cloudflare Worker）、统一认证服务端（`https://cloud.hopex.top`）。

#### 6.7.2 身份绑定与准入规则

| 场景 | 处理 |
| --- | --- |
| 首次登录（无匹配身份） | 按配置 `auth.auto_provision` 决定：`false`（默认）拒绝并返回 `1002`，由管理员先在后台创建用户；`true` 自动创建 `developer` 角色用户 |
| 已有身份 | 按 `provider + subject` 命中 `oauth_identities` → 取出 `user_id` → 校验 `users.status` |
| 用户被禁用 | 认证通过也拒绝，返回 `1003` |
| 邮箱相同但 `subject` 不同 | **不自动合并**（防账号劫持），需管理员在后台手动绑定 |
| 管理员提权 | 只能由 `admin` 在后台修改 `users.role`，与登录流程无关 |

**身份主键**：`subject` 取上游 `userinfo` 中的 `sub`（缺失时回退 `id`），**禁止**用 email、昵称、手机号作为唯一标识。

#### 6.7.3 步骤一：引导浏览器跳转授权

- **触发**：用户访问管理端且无有效会话 → 前端跳转 `GET /auth/login?redirect=/admin/accounts`。
- **服务端动作**：生成 `state` → 写入 `oauth_states` → 302 到统一认证授权页。

```
GET https://cloud.hopex.top/account/authorize.php
  ?response_type=code
  &client_id={APP_ID}
  &redirect_uri={REDIRECT_URI}
  &state={STATE}
```

| 参数 | 必填 | 取值来源 | 约束 |
| --- | --- | --- | --- |
| `response_type` | 是 | 固定 `code` | 不接受 `token`、`id_token` 等隐式流程 |
| `client_id` | 是 | Worker Secret `OAUTH_CLIENT_ID` | 与统一认证登记值一致 |
| `redirect_uri` | 是 | Worker Secret `OAUTH_REDIRECT_URI` | 必须与登记值**逐字符相同**（不补尾斜杠、不归一大小写、不跟随跳转）；同时在服务端白名单内二次校验 |
| `state` | 是 | 服务端生成 | 32 字节 `crypto.getRandomValues` → base64url（43 字符）；绑定 `redirect_after`、`code_verifier`（若启用 PKCE）、`ua_hash`；TTL 10 分钟、一次性 |

**约束**

1. `state` 必须由服务端生成，禁止前端生成、禁止固定值、禁止跨会话复用。
2. 同一浏览器允许多个并发 `state`（多标签页各一份），回调时按 `state` 精确匹配，不依赖「最新一条」。
3. 跳转响应必须带 `Cache-Control: no-store`、`Referrer-Policy: no-referrer`。
4. 写审计 `auth.login_start`（只记 `state_hash` 前 8 位，不记明文）。
5. 若统一认证支持 PKCE，则附加 `code_challenge` / `code_challenge_method=S256`；不支持时该步骤保持现状，不影响上述参数。

#### 6.7.4 步骤二：服务端以授权码换取令牌

- **调用方**：仅 Worker 服务端，浏览器不参与，`client_secret` 不出网到前端。
- **端点**：`POST https://cloud.hopex.top/account/api/token.php`
- **Content-Type**：`application/x-www-form-urlencoded`（若上游要求 JSON，由适配器切换，不改变参数语义）。

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `grant_type` | 是 | 固定 `authorization_code` |
| `code` | 是 | 回调收到的授权码，原样传递，不做 URL 解码二次处理 |
| `client_id` | 是 | 与步骤一相同 |
| `client_secret` | 是 | Worker Secret，禁止出现在日志/追踪/错误体 |
| `redirect_uri` | 是 | **必须与步骤一完全一致**，否则上游返回 `invalid_grant` |

**期望响应字段**

| 字段 | 类型 | 必需 | 校验规则 |
| --- | --- | --- | --- |
| `access_token` | string | 是 | 非空，长度 < 4096 |
| `token_type` | string | 是 | 必须为 `Bearer`（不区分大小写），否则视为协议异常 |
| `expires_in` | number | 是 | > 0，单位秒；平台内部按「剩余 60 秒即视为过期」处理时钟偏移 |
| `refresh_token` | string | 否 | 存在且 `auth.persist_refresh_token=true` 时才加密落库 |
| `scope` | string | 否 | 仅记录，不用于授权判断 |

**失败语义**

- 收到 4xx（`invalid_grant` / `invalid_client` / `redirect_uri_mismatch`）**禁止重试**：授权码一次性，重试只会持续失败。
- 仅在「连接失败/超时且未收到任何响应」时允许重试 1 次（同一 `code`）。
- `redirect_uri_mismatch` 视为配置错误，立即告警（`AUTH_CONFIG_ERROR`）。
- 失败响应体只保留截断 512 字符的 `error` / `error_description`。

#### 6.7.5 步骤三：服务端携带 Bearer Token 获取用户信息

```
GET https://cloud.hopex.top/account/api/userinfo.php
Authorization: Bearer {ACCESS_TOKEN}
Accept: application/json
```

**字段映射**

| 上游字段（常见命名） | 平台字段 | 必需 | 处理规则 |
| --- | --- | --- | --- |
| `sub` / `id` / `user_id` | `oauth_identities.subject` | 是 | 优先 `sub`，缺失回退 `id`；两者都缺 → 认证失败 `1006` |
| `username` / `nickname` / `name` | `users.display_name` | 否 | 缺失时用 `subject` 前 8 位兜底展示 |
| `email` | `users.email` | 否 | 仅展示与告警通知，不参与登录判定 |
| `avatar` / `avatar_url` | `users.avatar_url` | 否 | 仅允许 https |
| 其他字段（手机号、组织、角色等） | - | 否 | 一律丢弃，不落库 |

**约束**

1. 响应体 > 64KB 时只解析前 64KB，超出部分丢弃。
2. `401` → 令牌已被撤销，返回 `1006`，不重试。
3. 超时 5 秒；5xx/超时返回 `1008`，允许重试 1 次（用户信息接口幂等）。
4. 不把 `userinfo` 原始响应写入日志，仅记录字段命中情况（如 `has_sub=true, has_email=false`）。

#### 6.7.6 会话签发与令牌处置

**平台会话**

- 登录成功后签发 HS256 JWT：`{ sub: userId, role, sid, iat, exp }`，有效期 2 小时，`sid` 用于服务端吊销（`sessions` 或 `users.session_version` 自增比对）。
- 管理端默认使用 Cookie：`relay_session`，属性 `HttpOnly; Secure; SameSite=Lax; Path=/`（`Lax` 是必要的——OAuth 回调属于跨站顶层导航）。
- 也接受 `Authorization: Bearer <JWT>`，供脚本与 API 客户端使用；两种方式等价，均不与 `sk-relay-*` 混用。

**令牌存储矩阵**

| 令牌 | 是否落库 | 存放位置 | 保护方式 | 生命周期 |
| --- | --- | --- | --- | --- |
| `access_token` | 否（默认） | Worker 内存，仅本次请求 | 不打印、不进响应 | 用完即弃（换取 userinfo 后） |
| `refresh_token` | 可选 | `oauth_identities.refresh_token_cipher` | AES-256-GCM + `refresh_token_key_id` 版本化 | 按上游 `expires_in` 或 30 天，取小值 |
| 平台会话 JWT | 否（无状态） | Cookie / 请求头 | 签名 + 2h 过期 + `sid` 可吊销 | 2 小时 |
| `code` | 否 | 仅函数内局部变量 | 不落库、不写日志 | 单次使用 |

**刷新策略（`refresh_token` 为可选项）**

1. 默认**不**持久化 `refresh_token`：登录已完成，平台无需长期代表用户访问统一认证。
2. 仅当需要「静默续期」或「调用统一认证侧其他接口」时，开启 `auth.persist_refresh_token=true`。
3. 刷新时机：本地无有效 `access_token` 且业务确实需要时，服务端发起 `POST /account/api/token.php`，参数 `grant_type=refresh_token&refresh_token=...&client_id=...&client_secret=...`。
4. 刷新成功：若上游返回新的 `refresh_token`，**整体替换**旧密文（旋转），旧值立即删除；只更新 `token_expires_at`，不改 `subject`。
5. 刷新失败（`invalid_grant` / 401）：清除密文，置 `reauth_required=1`，**不阻塞**当前与上游无关的请求，仅在需要时要求用户重新授权。
6. 刷新失败不得触发重试风暴：同一身份 5 分钟内只尝试一次，失败计数写 KV。
7. 平台会话到期与上游令牌到期**互相独立**：会话过期即要求重新走授权码流程，不依赖 `refresh_token` 续命。

#### 6.7.7 state 防伪校验

| 环节 | 要求 |
| --- | --- |
| 生成 | `crypto.getRandomValues(new Uint8Array(32))` → base64url；禁止使用时间戳、`Math.random`、可预测自增 ID |
| 存储 | `oauth_states` 表，主键为 `state_hash = sha256(state)`，不存明文；同时存 `redirect_after`、`code_verifier`、`ua_hash`、`ip_hash`、`expires_at` |
| TTL | 10 分钟；过期记录由每日任务清理 |
| 一次性 | 校验成功后必须在同一事务内删除（`DELETE ... WHERE state_hash=? AND used_at IS NULL RETURNING ...` 或 Durable Object 原子操作）；KV 的「读后写」存在竞态，**不可作为唯一校验源** |
| 校验顺序 | 存在 → 未过期 → 未使用 → `ua_hash` 一致（可选严格模式）→ 消费 |
| 失败处理 | 统一返回 `1007` 与「登录已失效，请重新登录」；日志区分 `state_missing` / `state_expired` / `state_used` / `state_mismatch`，防枚举 |
| 并发 | 多标签页各自独立 `state`；同一 `state` 第二次回调必然失败 |

**回调必须拒绝的情形**：缺 `state`、`state` 长度不为 43、`state` 不在库、`state` 已过期（>10 min）、`state` 已被消费。

#### 6.7.8 回调处理、跳转与登出

**回调地址**：生产 `https://{业务域名}/auth/callback`；本地 `http://localhost:8787/auth/callback`（需在统一认证侧单独登记）。回调路由不走 `/admin/api` 前缀，避免被 SPA 静态资源拦截。

| 步骤 | 动作 |
| --- | --- |
| 1 | 读取 `code`、`state`、`error`（若存在 `error` 直接结束，不调 token 端点） |
| 2 | 校验并消费 `state`（6.7.7） |
| 3 | 调用 token 端点换取令牌（6.7.4） |
| 4 | 调用 userinfo 获取身份（6.7.5） |
| 5 | upsert `oauth_identities` + 更新 `users.last_login_at`；写审计 `auth.login_success` |
| 6 | 签发会话 JWT → `Set-Cookie` → 302 到 `redirect_after` |
| 7 | 丢弃 `access_token`（未开启持久化时） |

**跳转安全**：`redirect_after` 只允许站内相对路径（以 `/` 开头且不含 `//`、不含 `\`、不含 `%2f%2f`），否则回落到 `/admin`，防止开放重定向。

**登出**：`POST /admin/api/auth/logout` → 清除 Cookie + `sid` 失效 + 清除 `refresh_token` 密文（若有）→ 写审计 `auth.logout`。统一认证未提供登出端点时不调用上游。

#### 6.7.9 失败场景与提示

| 场景 | HTTP | 业务码 | 用户可见文案 | 服务端记录 |
| --- | --- | --- | --- | --- |
| `state` 缺失/过期/已用 | 400 | `1007` | 登录已失效，请重新登录 | `state_*` 原因 + `trace_id` |
| 用户取消授权（`error=access_denied`） | 403 | `1006` | 已取消授权 | `access_denied` |
| 授权码无效/已使用 | 401 | `1006` | 登录失败，请重试 | `invalid_grant` |
| `redirect_uri` 不匹配 | 400 | `1006` | 登录配置错误，请联系管理员 | 严重告警 `AUTH_CONFIG_ERROR` |
| token 端点 5xx/超时 | 502 | `1008` | 认证服务暂不可用，请稍后重试 | 上游状态码 |
| userinfo 401 | 401 | `1006` | 登录状态无效，请重新登录 | `token_revoked` |
| userinfo 缺 `sub`/`id` | 401 | `1006` | 登录失败（身份信息不完整） | 字段命中情况 |
| 用户未授权准入 | 403 | `1002` | 无访问权限，请联系管理员 | `not_provisioned` |
| 用户被禁用 | 403 | `1003` | 账号已停用 | `user_disabled` |

**时序预算**：`/auth/login` ≤ 100ms（仅生成 state）；`/auth/callback` ≤ 3s（两次上游调用各 ≤ 5s 超时，正常 < 800ms）。

### 6.8 上游能力接口集成需求（Trae / CodeBuddy / WorkBuddy）

#### 6.8.1 集成原则

| 编号 | 原则 | 说明 |
| --- | --- | --- |
| IN-01 | 端点注入，不硬编码 | 路径全部来自 `channels.base_url` + `channels.config.endpoints`；缺失即抛 `AdapterNotConfigured`（`3004`），不发请求 |
| IN-02 | 归一化契约 | 上游字段千差万别，平台只依赖 `src/contracts/adapter.ts` 定义的归一化结构；原始字段映射写在适配器内 |
| IN-03 | 凭证只进内存 | 从 `credential_cipher` 解密后仅存活于本次调用，不进日志、不进队列消息 |
| IN-04 | 能力声明优先 | 接口是否可用由 `channel.config.endpoints` 决定；未声明的能力在管理端显示为「未配置」，不参与路由 |
| IN-05 | 失败可分类 | 每个接口的错误必须映射到 PRD 10.1 的业务码，禁止把上游 200 但业务失败当成成功 |

**端点键名（固定）**：`verifyPath`、`modelsPath`、`creditPath`、`chatPath`、`checkinPath`、`checkinStatusPath`。

#### 6.8.2 接口清单总表

| 接口 ID | 归属 | 能力 | 方法 | 端点 | 用途 | 调用时机 | 幂等 | 超时 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| IF-AUTH-01 | 统一认证 | 授权页 | GET | `/account/authorize.php` | 引导用户授权 | 用户点击登录 / 会话失效 | 是 | 浏览器导航 |
| IF-AUTH-02 | 统一认证 | 换取令牌 | POST | `/account/api/token.php` | `code`→令牌；`refresh_token` 续期 | 回调时；需要续期时（可选） | 否（`code` 一次性；refresh 可重复） | 5s |
| IF-AUTH-03 | 统一认证 | 用户信息 | GET | `/account/api/userinfo.php` | 取稳定身份标识 | 换取令牌后立即 | 是 | 5s |
| IF-TRAE-01 | Trae | 凭证校验 | GET | `{base_url}{verifyPath}` | 判断凭证是否可用 | 接入、轮换、`invalid` 重验 | 是 | 5s |
| IF-TRAE-02 | Trae | 模型列表 | GET | `{base_url}{modelsPath}` | 同步可用模型 | 接入、每 6h、手动 | 是 | 10s |
| IF-TRAE-03 | Trae | 积分查询 | GET | `{base_url}{creditPath}` | 同步剩余积分 | 接入、每 30min、签到后、路由前惰性 | 是 | 5s |
| IF-TRAE-04 | Trae | 对话 | POST | `{base_url}{chatPath}` | 转发用户请求 | 每次用户请求 | 否 | 连接 5s / 空闲 60s / 总 300s |
| IF-TRAE-05 | Trae | 签到 | POST | `{base_url}{checkinPath}` | 领取每日积分 | 每日 cron、手动 | 是（业务日唯一） | 30s |
| IF-CB-01 ~ 04 | CodeBuddy | 校验 / 模型 / 积分 / 对话 | - | 同上键名 | 同 Trae | 同 Trae | 同 Trae | 同 Trae |
| IF-CB-05 | CodeBuddy | 签到（映射至 WorkBuddy） | POST | `{checkin_base_url}{checkinPath}` | 领取每日积分 | 每日 cron、手动 | 是 | 30s |
| IF-WB-01 | WorkBuddy | 签到 | POST | `{checkin_base_url}{checkinPath}` | 领取每日积分 | 每日 cron、手动 | 是 | 30s |
| IF-WB-02 | WorkBuddy | 签到状态 | GET | `{checkin_base_url}{checkinStatusPath}` | 判断今日是否已签 | 签到执行前（可选） | 是 | 5s |
| IF-WB-03 | WorkBuddy | 积分查询 | GET | `{checkin_base_url}{creditPath}` | 签到后核对收益 | 签到成功后（可选） | 是 | 5s |

> `checkin_base_url` 允许与模型渠道的 `base_url` 不同，单独配置在 `channels.config.checkin_base_url`。

#### 6.8.3 凭证校验（IF-*-01）

| 项 | 内容 |
| --- | --- |
| 用途 | 确认凭证未过期、账号未被封禁、会话可正常建立；是「新增即自检」的第一步 |
| 调用时机 | ① 新增账号；② 凭证轮换（新凭证先校验再覆盖）；③ 账号被置 `invalid` 后重新校验；④ 手动「重新检测」 |
| 请求 | `GET {base_url}{verifyPath}`；`Cookie: {credential}` 或 `Authorization: Bearer {credential}`（按 `channels.auth_type`）；`User-Agent` 使用渠道配置值 |
| 归一化响应 | `{ ok: boolean, reason?: string, accountHint?: string }` |
| 判定 | 2xx 且返回体可解析 → `ok=true`；`accountHint` 用于填充 `external_hint`（哈希后 8 位） |
| 失败 | 401/403 → `ok=false` + 账号置 `invalid`；5xx/超时 → `3003`/`3001`，重试 2 次；解析失败 → `3004` |
| 约束 | 不返回任何凭证片段；`accountHint` 必须是不可逆摘要 |

#### 6.8.4 模型列表（IF-*-02）

| 项 | 内容 |
| --- | --- |
| 用途 | 建立「账号 × 模型」可用性，供自动渠道筛选用 |
| 调用时机 | 接入自检；cron 每 6 小时（可按渠道配置）；管理端手动同步；模型下架投诉后的即时刷新 |
| 请求 | `GET {base_url}{modelsPath}`，凭证同上 |
| 归一化响应 | `Array<{ modelKey, displayName, capabilities{stream,tools,vision,jsonMode}, contextWindow? }>` |
| 字段映射 | 上游模型 `id` → `modelKey`（**保留原始大小写与连字符，不做小写归一**）；`displayName` 缺失时用 `modelKey` |
| 能力推断 | 上游未显式声明能力时，按渠道默认能力表填充，**禁止猜测为 `true`**；无法判断时置 `false`，路由层据此拒绝 |
| 分页 | 若上游分页，循环拉取最多 5 页，超出截断并告警 |
| 体积 | 单次响应 > 2MB 时截断并告警；解析只取必要字段 |
| 失败 | 按 10.2 重试；连续 3 次失败标记 `sync_failed` 并告警 |
| 差量 | 新增 → 插入；消失 → `account_model_status.available=0`；恢复 → 置 1；不物理删除 |

#### 6.8.5 积分查询（IF-*-03）

| 项 | 内容 |
| --- | --- |
| 用途 | 支撑自动渠道的「积分充足」判断、余额展示、签到收益核算 |
| 调用时机 | 接入自检；cron 每 30 分钟；签到成功后立即一次；路由前若数据陈旧（> 600s）异步刷新一次；手动同步 |
| 请求 | `GET {base_url}{creditPath}`，凭证同上 |
| 归一化响应 | `{ balance: number, currency: string, capturedAt: number, expireAt?: number }` |
| 解析规则 | 上游给「总量 + 已用」→ `balance = total - used`；给多币种 → 取主币种，其余忽略并记 warning；给字符串带单位 → 去除单位后 `parseFloat`，解析失败抛 `3004` |
| 写入 | `credit_snapshots`（`delta = 本次 - 上次`）+ 更新 `upstream_accounts.credit_balance / credit_updated_at / avg_daily_consume`（近 7 日滑动均值） |
| 频率上限 | 同账号 60 秒内不重复请求（KV 去重键 `credit:<accountId>`，TTL 60s） |
| 失败 | 5xx/超时重试 2 次；仍失败保留旧值但把 `credit_updated_at` 置为旧值，路由层按「陈旧降权」处理，不剔除 |

#### 6.8.6 对话（IF-*-04）

| 项 | 内容 |
| --- | --- |
| 用途 | 承载用户实际调用，是平台唯一的高频接口 |
| 调用时机 | 每次 `/v1/chat/completions`（含流式） |
| 请求 | `POST {base_url}{chatPath}`；Body 由适配器把 `NormalizedChatRequest` 映射为上游格式 |
| 必填字段 | `model`（使用 `upstream_model_key` 而非对外 `modelKey`）、`messages`、`stream` |
| 透传字段 | `max_tokens`、`temperature`、`top_p`、`stop`、`tools`、`tool_choice`；上游不支持的字段必须显式剔除，不能原样塞入 |
| 响应（非流式） | 归一化为 `NormalizedChatResponse`：`id`、`model`、`content`、`usage`、`finishReason` |
| 响应（流式） | 返回 `ReadableStream<Uint8Array>`，SSE 逐事件转发，结束时补 `data: [DONE]` |
| usage 处理 | 优先上游 `usage`；缺失则按 `字符数/4` 估算并置 `estimated=true`，在 `request_logs` 中标注 |
| 超时 | 连接 5s、空闲 60s（流式无数据即中断）、总 300s |
| 失败 | 见 10.2 重试矩阵；已输出首字节后不重试（`3005`，`partial=1`） |
| 约束 | 不缓存响应体；不把完整 prompt 写日志；不修改 `messages` 语义，仅做字段裁剪 |

#### 6.8.7 签到（IF-TRAE-05 / IF-CB-05 / IF-WB-01）

| 项 | 内容 |
| --- | --- |
| 用途 | 每日领取上游积分，直接决定可用额度；是平台「零人工运维」的核心能力 |
| 调用时机 | ① 每日 cron（`0 16 * * *` UTC = 北京时间 00:00）fan-out 后由队列执行；② 管理端手动「立即签到」；③ 当日失败任务批量重试 |
| 频率硬约束 | **每账号每业务日至多 1 次**，由 `checkin_jobs(account_id, business_date)` 唯一键保证 |
| 请求 | `POST {checkin_base_url}{checkinPath}`；凭证优先 `checkin_credential_cipher`，为空回退模型凭证；Body 与 Header 由适配器按上游要求构造（空 body / 表单 / JSON 三种形态） |
| 归一化响应 | `{ outcome: success / skipped / failed, creditsBefore?, creditsAfter?, message? }` |
| 结果识别 | 文案含「已签到 / 重复 / already」→ `skipped`；含「成功 / 领取 / +N」→ `success`；2xx 但无法识别 → `failed` 并发 `3004` 告警（**禁止猜测为成功**） |
| 收益核算 | `success` 后立即调 IF-*-03 取余额，`credits_gained = creditsAfter - creditsBefore`；两次接口都成功才落 `credits_gained`，否则落 `NULL` 并标注估算 |
| 幂等 | 平台侧唯一键 + 条件更新抢占；上游重复调用返回 `skipped` 视为成功 |
| 超时 | 30 秒；失败重试 30s / 2min / 10min，最多 3 次 |
| 凭证异常 | 401/403 → 该账号 `checkin_fail_streak++`，连续 3 天关闭自动签到并告警 |
| 风控 | 渠道级并发 ≤ 5；单账号任务抖动 0–30 分钟；固定 UA；不并发多次 |

#### 6.8.8 签到状态查询（IF-WB-02，可选）

| 项 | 内容 |
| --- | --- |
| 用途 | 签到前判断今日是否已签，避免无效请求与错误的 `failed` 判定 |
| 调用时机 | 每个签到任务执行前；默认**关闭**以节省请求，仅在「上游签到接口会对重复调用报错」时开启 |
| 请求 | `GET {checkin_base_url}{checkinStatusPath}`，凭证同上 |
| 归一化响应 | `{ checkedIn: boolean, lastCheckinAt?: number, reward?: number }` |
| 判定 | `checkedIn=true` → 任务直接置 `skipped`，不发签到请求 |
| 失败 | 失败时**降级放行**：继续执行签到，不因查询失败而放弃领取 |

#### 6.8.9 调用时机矩阵与频率上限

| 时机 | 触发方 | 涉及接口 | 频率上限 |
| --- | --- | --- | --- |
| 新增账号 | 管理端 | IF-*-01 → 02 → 03 | 每账号 1 次 |
| 凭证轮换 | 管理端 | IF-*-01 → 02 → 03 | 每账号 1 次 |
| 模型同步 | cron(6h) / 手动 | IF-*-02 | 每账号 4 次/日 |
| 积分同步 | cron(30min) / 手动 | IF-*-03 | 每账号 ≤ 48 次/日 + 惰性 ≤ 1 次/10min |
| 用户请求 | 调用方 | IF-*-04 | 受账号并发上限约束 |
| 每日签到 | cron(00:00 CST) | IF-WB-02(可选) → 签到 → IF-*-03 | 每账号 1 次/日 |
| 状态重验 | 告警 / 手动 | IF-*-01 | 每账号 ≤ 6 次/日 |

**风控约束**：同一账号同一接口最小间隔 60 秒；请求间隔叠加 ±10% 随机抖动；渠道级 QPS ≤ 5；连续 3 次 429 → 该账号 30 分钟内退出同步队列；**禁止**在用户请求路径内串行调用多个上游接口（重试除外）。

#### 6.8.10 渠道与签到 provider 映射

| 渠道 | 模型能力 | 签到 provider | 默认凭证 | 说明 |
| --- | --- | --- | --- | --- |
| `trae` | Trae | `trae` | 模型凭证 | 同一账号同一会话，签到与对话共用 Cookie |
| `codebuddy` | CodeBuddy | `workbuddy` | 默认复用 CodeBuddy 凭证 | 若 WorkBuddy 为独立账号，可配置独立 `checkin_credential` |
| 仅签到账号 | 无（`routable=0`） | `workbuddy` | 独立签到凭证 | 不参与模型路由，只为签到而存在 |

**签到专用账号**：`upstream_accounts.routable=0` 时，该账号不进入任何模型路由候选池，但正常参与签到调度与积分统计——解决「WorkBuddy 账号无法提供模型」的场景。

## 7. 核心业务流程

### 7.1 流程一：新增渠道账号并自动拉取模型与积分

1. 管理员在控制台选择渠道、填写标签与凭证，提交 `POST /admin/api/accounts`。
2. 服务端校验参数 → 加密凭证 → 插入 `upstream_accounts`，初始 `status='pending'`，立即返回 `account_id`。
3. 投递 `sync` 队列任务（`type=onboard`）。
4. 消费者依次执行：
   a. `adapter.verify(cred)` → 失败：`status='invalid'`，记录 `last_error_code`，流程结束并告警；
   b. `adapter.listModels(cred)` → 写入/更新 `channel_models` 与 `account_model_status`；
   c. `adapter.getCredit(cred)` → 写 `credit_snapshots` 并更新 `credit_balance`；
   d. 三步成功 → `status='active'`，`credit_updated_at=now`。
5. 控制台轮询账号详情，展示模型数量与剩余积分；超时 60s 未完成提示「自检超时，请检查凭证或上游可用性」。

**失败回滚点**：步骤 4a 失败不写任何模型/积分；4b 成功 4c 失败则保留模型但账号为 `pending`，允许「仅重试积分」。

### 7.2 流程二：用户发起请求（自动渠道）

1. 客户端 `POST /v1/chat/completions`，带 `Authorization: Bearer sk-relay-*`。
2. 中间件：解析 Key → 查缓存 → 校验状态/过期/渠道白名单/模型白名单 → RPM/TPM 限流 → 请求体校验（大小 ≤ 1MB）。
3. 配额预检：按 `max_tokens` 估算成本，检查 Key 日积分余额。
4. 路由：按 `X-Relay-Channel` 决定候选池 → 硬过滤 → 打分 → 取首选 + 备用链 → DO 增加并发计数。
5. 转发：`adapter.chat()` 注入凭证，设置超时（连接 5s / 空闲 60s / 总 300s）。
6. 响应：
   - 非流式：解析 usage → 归一化为 OpenAI 格式返回；
   - 流式：`TransformStream` 逐块透传，同时累计 usage（若上游不返回则按字符估算）。
7. 记账（`ctx.waitUntil`）：写 `request_logs`、`usage_daily`、扣减 Key 配额、更新账号 `success_count`/`latency`、释放 DO 并发计数。
8. 失败：按 6.3.3 重试；最终失败返回统一错误体，并记录尝试链。

### 7.3 流程三：固定渠道请求与降级

1. 请求头 `X-Relay-Channel: codebuddy`。
2. 仅 CodeBuddy 渠道账号入池；若该渠道无可用账号（全部冷却/积分不足/禁用）：
   - 默认返回 `2002`，`data.suggestions` 提示可用渠道与模型（管理端视角）；
   - 若请求头带 `X-Relay-Allow-Fallback: 1`（需 Key 策略允许），则回退到自动渠道并置响应头 `X-Relay-Fallback: 1`。
3. 记录 `mode=fixed` 与 `fallback_from` 字段。

### 7.4 流程四：每日自动签到

1. `scheduled` 事件（cron）触发，读取系统配置 `checkin.enabled`。
2. 计算当前 `business_date`（`Asia/Shanghai`）。
3. 查询 `auto_checkin_enabled=1 AND status IN ('active','limited') AND deleted_at IS NULL` 的账号（分页 100 条）。
4. 对每个账号：尝试插入 `checkin_jobs(account_id, business_date, status='pending')`；唯一键冲突则跳过。
5. 批量投递队列消息，`delaySeconds = random(0, 1800)`，消息体仅含 `job_id`。
6. 消费者：条件更新抢占 → 取凭证（无独立签到凭证则用模型凭证）→ `adapter.checkin()` → 成功则拉积分并写 `credits_gained` → 更新任务与账号 `last_checkin_at`。
7. 失败：`attempt_count < 3` 则重投（30s/120s/600s 退避），否则 `failed` 并告警。
8. 日终统计：写 `checkin_daily_summary`（成功/跳过/失败数），供监控页展示。

### 7.5 流程五：积分不足的自动降权与恢复

1. 路由读取账号积分，若 `credit_balance < min_credit_threshold`（默认 5）→ 硬过滤剔除。
2. 账号被剔除后仍参与同步；同步到 `credit_balance >= threshold` 时自动恢复候选资格。
3. 若某渠道 100% 账号被剔除 → 触发告警 `CHANNEL_EXHAUSTED`，并在 `/v1/models` 中把该渠道模型标记为 `unavailable`。

### 7.6 流程六：管理员登录（OAuth2 授权码）

```mermaid
sequenceDiagram
  participant B as 浏览器
  participant W as Worker
  participant P as 统一认证 cloud.hopex.top
  participant D as D1
  B->>W: GET /auth/login?redirect=/admin
  W->>W: 生成 state(32B) + sha256
  W->>D: INSERT oauth_states(state_hash, redirect_after, ua_hash, exp=+10min)
  W-->>B: 302 authorize.php?response_type=code&client_id&redirect_uri&state
  B->>P: 用户登录并同意授权
  P-->>B: 302 {redirect_uri}/auth/callback?code=...&state=...
  B->>W: GET /auth/callback?code=...&state=...
  W->>D: 校验并消费 state（一次性，指纹一致）
  W->>P: POST /account/api/token.php (grant_type=authorization_code + code + client_id + client_secret + redirect_uri)
  P-->>W: access_token / token_type=Bearer / expires_in
  W->>P: GET /account/api/userinfo.php (Authorization: Bearer)
  P-->>W: sub / username / email / avatar
  W->>D: upsert oauth_identities + users.last_login_at + audit
  W-->>B: Set-Cookie relay_session(JWT, 2h) + 302 /admin
```

**详细步骤**

1. 浏览器访问 `/admin`，无有效会话 → 跳转 `GET /auth/login?redirect=/admin/accounts`。
2. 服务端生成 `state`（32 字节随机 base64url），写 `oauth_states`（TTL 10 分钟），302 到授权页，参数为 `response_type=code`、`client_id`、`redirect_uri`、`state`。
3. 用户在统一认证侧完成登录并同意授权，浏览器被重定向回 `https://{域名}/auth/callback?code=...&state=...`。
4. 服务端校验 `state`：存在、未过期、未被使用、`ua_hash` 一致 → 一次性消费。
5. 服务端 `POST /account/api/token.php`，表单参数 `grant_type=authorization_code`、`code`、`client_id`、`client_secret`、`redirect_uri`；校验 `token_type=Bearer`、`expires_in>0`。
6. 服务端 `GET /account/api/userinfo.php`，Header `Authorization: Bearer {access_token}`；取 `sub` 作为 `subject`（缺失回退 `id`）。
7. 按 `provider + subject` upsert `oauth_identities`；未准入时按 6.7.2 处理。
8. 签发平台会话 JWT（2h），`Set-Cookie: relay_session=...; HttpOnly; Secure; SameSite=Lax`，302 到 `redirect_after`（只允许站内相对路径）。
9. 未开启 `auth.persist_refresh_token` 时立即丢弃 `access_token`；开启时只加密保存 `refresh_token` 并记录 `token_expires_at`。
10. 写审计 `auth.login_success`（记 `subject_hash`，不记令牌）。

**分支**

- `state` 失败 → `302 /login?error=1007`，不调用 token 端点。
- 用户取消 → 回调带 `error=access_denied` → `1006`，不调用 token 端点。
- token 端点 4xx → 直接失败（不重试，授权码一次性）；5xx/超时 → 重试 1 次后 `1008`。
- 用户被禁用 → `1003`，即使认证成功也不签发会话。

## 8. 数据字段定义

### 8.1 实体关系

```mermaid
erDiagram
  USERS ||--o{ API_KEYS : owns
  USERS ||--o{ OAUTH_IDENTITIES : binds
  OAUTH_STATES }o--|| USERS : "consumed_by(optional)"
  CHANNELS ||--o{ UPSTREAM_ACCOUNTS : contains
  CHANNELS ||--o{ CHANNEL_MODELS : publishes
  UPSTREAM_ACCOUNTS ||--o{ ACCOUNT_MODEL_STATUS : has
  CHANNEL_MODELS ||--o{ ACCOUNT_MODEL_STATUS : referenced_by
  UPSTREAM_ACCOUNTS ||--o{ CREDIT_SNAPSHOTS : emits
  UPSTREAM_ACCOUNTS ||--o{ CHECKIN_JOBS : schedules
  CHECKIN_JOBS ||--o{ CHECKIN_ATTEMPTS : retries
  API_KEYS ||--o{ REQUEST_LOGS : generates
  UPSTREAM_ACCOUNTS ||--o{ REQUEST_LOGS : serves
```

### 8.2 表定义

约定：主键统一 `TEXT`（ULID，26 位，字典序即时间序）；时间统一 `INTEGER`（Unix 毫秒，UTC）；布尔用 `INTEGER 0/1`；金额/积分用 `REAL`；枚举用 `TEXT` + 应用层校验。

#### `users`

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | TEXT | 是 | - | 主键 ULID |
| username | TEXT | 是 | - | 唯一，3-32 位；由管理员创建，非登录凭据 |
| display_name | TEXT | 否 | NULL | 来自统一认证 `userinfo`，用于界面展示 |
| email | TEXT | 否 | NULL | 来自统一认证；仅展示与告警通知，不参与登录判定 |
| avatar_url | TEXT | 否 | NULL | 仅允许 https |
| role | TEXT | 是 | `developer` | `admin`/`operator`/`developer`/`auditor` |
| status | TEXT | 是 | `active` | `active`/`disabled` |
| session_version | INTEGER | 是 | 1 | 自增即吊销该用户全部会话 |
| last_login_at | INTEGER | 否 | NULL | |
| created_at / updated_at | INTEGER | 是 | - | |
| password_hash | TEXT | 否 | NULL | **已弃用**：v1.1 起登录仅走 OAuth2；保留列以兼容历史数据，禁止新增写入 |

索引：`UNIQUE(username)`、`INDEX(role, status)`、`INDEX(email)`。

> `failed_login_count` / `locked_until` 不再用于登录判定（OAuth2 无密码可爆破），保留为历史列，v1.2 可移除。

#### `oauth_identities`

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | TEXT | 是 | - | 主键 ULID |
| user_id | TEXT | 是 | - | 外键 `users.id` |
| provider | TEXT | 是 | - | 固定 `hopex-unified`（统一认证） |
| subject | TEXT | 是 | - | 上游 `sub`（缺失回退 `id`），身份唯一标识 |
| subject_hash | TEXT | 是 | - | SHA-256(subject)，用于审计与日志检索，避免明文外泄 |
| display_name | TEXT | 否 | NULL | 最近一次登录同步 |
| email | TEXT | 否 | NULL | 最近一次登录同步 |
| avatar_url | TEXT | 否 | NULL | 仅 https |
| refresh_token_cipher | TEXT | 否 | NULL | 可选：AES-256-GCM 密文，默认不写入 |
| refresh_token_key_id | TEXT | 否 | NULL | 密钥版本，默认 `k1` |
| refresh_expires_at | INTEGER | 否 | NULL | refresh_token 过期时间 |
| reauth_required | INTEGER | 是 | 0 | 刷新失败置 1，需重新授权 |
| last_login_at | INTEGER | 否 | NULL | |
| created_at / updated_at | INTEGER | 是 | - | |

索引：`UNIQUE(provider, subject)`、`INDEX(user_id)`、`INDEX(subject_hash)`。
约束：一个 `user_id` 在同一 `provider` 下最多 1 条身份；绑定冲突由管理员处理。

#### `oauth_states`

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| state_hash | TEXT | 是 | - | 主键：SHA-256(state)，不存明文 |
| redirect_after | TEXT | 是 | - | 登录后跳转路径，必须是站内相对路径 |
| code_verifier | TEXT | 否 | NULL | 启用 PKCE 时保存（S256） |
| ua_hash | TEXT | 否 | NULL | 发起登录时的 UA 摘要，用于可选严格校验 |
| ip_hash | TEXT | 否 | NULL | 加盐 IP 摘要 |
| expires_at | INTEGER | 是 | - | 创建 + 10 分钟 |
| used_at | INTEGER | 否 | NULL | 非空即已消费 |
| created_at | INTEGER | 是 | - | |

索引：`INDEX(expires_at)`。清理：每日删除 `expires_at < now - 1d` 的记录。

#### `api_keys`

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | TEXT | 是 | - | 主键 |
| user_id | TEXT | 是 | - | 外键 `users.id` |
| name | TEXT | 是 | - | 用途备注 |
| key_prefix | TEXT | 是 | - | 前 12 字符，用于展示与检索 |
| key_hash | TEXT | 是 | - | SHA-256(key)，唯一 |
| status | TEXT | 是 | `active` | `active`/`revoked`/`expired` |
| rpm_limit | INTEGER | 是 | 60 | 每分钟请求数 |
| tpm_limit | INTEGER | 是 | 200000 | 每分钟 token 数 |
| daily_credit_limit | REAL | 是 | 0 | 0 表示不限 |
| allowed_channels | TEXT | 否 | NULL | JSON 数组，NULL 表示全部 |
| allowed_models | TEXT | 否 | NULL | JSON 数组，支持 `prefix*` |
| total_credit_used | REAL | 是 | 0 | 累计消耗，用于报表 |
| expires_at | INTEGER | 否 | NULL | |
| last_used_at | INTEGER | 否 | NULL | |
| created_at | INTEGER | 是 | - | |

索引：`UNIQUE(key_hash)`、`INDEX(user_id, status)`、`INDEX(key_prefix)`。

#### `channels`

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | TEXT | 是 | - | 主键 |
| code | TEXT | 是 | - | `trae` / `codebuddy`，唯一 |
| name | TEXT | 是 | - | 展示名 |
| auth_type | TEXT | 是 | `cookie` | `cookie`/`bearer`/`oauth` |
| base_url | TEXT | 是 | - | 上游根地址（配置项，非硬编码） |
| adapter_version | TEXT | 是 | `v1` | 适配器实现版本 |
| checkin_provider | TEXT | 是 | `none` | `trae`/`workbuddy`/`none` |
| priority | INTEGER | 是 | 100 | 数值越小优先级越高 |
| enabled | INTEGER | 是 | 1 | 0 禁用 |
| default_concurrency | INTEGER | 是 | 10 | 账号默认并发上限 |
| timeout_connect_ms | INTEGER | 是 | 5000 | |
| timeout_idle_ms | INTEGER | 是 | 60000 | 流空闲超时 |
| timeout_total_ms | INTEGER | 是 | 300000 | |
| config_json | TEXT | 否 | NULL | 适配器扩展参数（端点映射、UA 等） |
| created_at / updated_at | INTEGER | 是 | - | |

索引：`UNIQUE(code)`。

#### `upstream_accounts`

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | TEXT | 是 | - | 主键 |
| channel_id | TEXT | 是 | - | 外键 `channels.id` |
| label | TEXT | 是 | - | 人类可读别名 |
| external_hint | TEXT | 否 | NULL | 上游账号标识的哈希后 8 位（用于人工核对） |
| credential_type | TEXT | 是 | - | `cookie`/`bearer`/`oauth` |
| credential_cipher | TEXT | 是 | - | Base64(AES-GCM 密文+nonce+tag) |
| credential_key_id | TEXT | 是 | `k1` | 加密密钥版本 |
| credential_fingerprint | TEXT | 是 | - | SHA-256 截断，用于识别凭证是否变更 |
| checkin_credential_cipher | TEXT | 否 | NULL | 独立签到凭证（如 WorkBuddy Cookie） |
| checkin_credential_key_id | TEXT | 否 | NULL | |
| status | TEXT | 是 | `pending` | 见状态机 |
| status_reason | TEXT | 否 | NULL | 最近一次状态变更原因 |
| credit_balance | REAL | 是 | 0 | 上游剩余积分（冗余字段） |
| credit_updated_at | INTEGER | 否 | NULL | 积分数据新鲜度 |
| avg_daily_consume | REAL | 是 | 0 | 近 7 日日均消耗，打分用 |
| weight | REAL | 是 | 1.0 | 人工权重，0.1–10 |
| concurrency_limit | INTEGER | 是 | 10 | 并发上限 |
| cooldown_until | INTEGER | 否 | NULL | 冷却截止 |
| success_count | INTEGER | 是 | 0 | 累计成功 |
| failure_count | INTEGER | 是 | 0 | 累计失败 |
| consecutive_failures | INTEGER | 是 | 0 | 连续失败，用于熔断 |
| last_error_code | TEXT | 否 | NULL | 最近错误码 |
| last_error_at | INTEGER | 否 | NULL | |
| last_latency_ms | INTEGER | 否 | NULL | 平滑后的上游延迟 |
| auto_checkin_enabled | INTEGER | 是 | 0 | 自动签到开关 |
| routable | INTEGER | 是 | 1 | 是否参与模型路由；0 = 仅签到账号 |
| last_checkin_at | INTEGER | 否 | NULL | |
| checkin_fail_streak | INTEGER | 是 | 0 | 连续签到失败天数 |
| notes | TEXT | 否 | NULL | |
| created_by | TEXT | 是 | - | `users.id` |
| created_at / updated_at | INTEGER | 是 | - | |
| deleted_at | INTEGER | 否 | NULL | 软删除 |

索引：`INDEX(channel_id, status)`、`INDEX(auto_checkin_enabled, status)`、`INDEX(credit_updated_at)`、`INDEX(cooldown_until)`、`INDEX(routable, status)`。

#### `channel_models`

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | TEXT | 是 | - | 主键 |
| channel_id | TEXT | 是 | - | 外键 |
| model_key | TEXT | 是 | - | 用户侧模型名（对外暴露） |
| upstream_model_key | TEXT | 是 | - | 上游真实模型名，允许与 `model_key` 不同 |
| display_name | TEXT | 是 | - | |
| capabilities | TEXT | 是 | `{}` | JSON：`{stream,tools,vision,json_mode}` |
| context_window | INTEGER | 否 | NULL | |
| max_output_tokens | INTEGER | 否 | NULL | |
| credit_cost_per_1k | REAL | 是 | 1.0 | 平台积分单价（输入 token 基准） |
| enabled | INTEGER | 是 | 1 | 管理员手动上下架 |
| source | TEXT | 是 | `sync` | `sync`/`manual` |
| first_seen_at / last_seen_at | INTEGER | 是 | - | |

索引：`UNIQUE(channel_id, model_key)`、`INDEX(model_key, enabled)`。

#### `account_model_status`

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| account_id | TEXT | 是 | - | 复合主键之一 |
| model_id | TEXT | 是 | - | 复合主键之二 |
| available | INTEGER | 是 | 1 | 上游是否对该账号开放 |
| last_checked_at | INTEGER | 是 | - | |
| last_latency_ms | INTEGER | 否 | NULL | |
| fail_count | INTEGER | 是 | 0 | 路由层探测失败计数 |

索引：`PRIMARY KEY(account_id, model_id)`、`INDEX(model_id, available)`。

#### `credit_snapshots`

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | TEXT | 是 | - | 主键 |
| account_id | TEXT | 是 | - | |
| balance | REAL | 是 | - | 快照时余额 |
| delta | REAL | 否 | NULL | 与上一条的差值（负数表示消耗） |
| source | TEXT | 是 | `sync` | `sync`/`checkin`/`relay`/`manual` |
| captured_at | INTEGER | 是 | - | |

索引：`INDEX(account_id, captured_at DESC)`。保留 30 天，超期聚合到 `account_daily_credit`（P2）。

#### `request_logs`

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | TEXT | 是 | - | 主键 |
| trace_id | TEXT | 是 | - | 链路 ID |
| user_id | TEXT | 否 | NULL | 冗余，便于免 join 查询 |
| api_key_id | TEXT | 是 | - | |
| mode | TEXT | 是 | `auto` | `auto`/`fixed` |
| strategy | TEXT | 否 | NULL | `balance`/`latency`/`cost` |
| requested_channel | TEXT | 否 | NULL | 用户显式指定 |
| channel_id | TEXT | 是 | - | 实际使用 |
| account_id | TEXT | 否 | NULL | 实际使用；全失败为 NULL |
| model_key | TEXT | 是 | - | 用户请求的模型名 |
| stream | INTEGER | 是 | 0 | |
| http_status | INTEGER | 是 | - | 返回给客户端的状态码 |
| biz_code | TEXT | 是 | `0` | 业务错误码，`0` 表示成功 |
| upstream_status | INTEGER | 否 | NULL | 最后一次上游状态码 |
| prompt_tokens | INTEGER | 是 | 0 | |
| completion_tokens | INTEGER | 是 | 0 | |
| total_tokens | INTEGER | 是 | 0 | |
| credit_cost | REAL | 是 | 0 | 平台积分消耗 |
| latency_ms | INTEGER | 是 | 0 | 端到端 |
| ttfb_ms | INTEGER | 否 | NULL | 首字节 |
| retry_count | INTEGER | 是 | 0 | 额外尝试次数 |
| partial | INTEGER | 是 | 0 | 流式已输出后被中断置 1 |
| fallback_chain | TEXT | 否 | NULL | JSON：`[{account_id,status,code,ms}]` |
| client_ip_hash | TEXT | 否 | NULL | SHA-256(ip+salt) |
| error_message | TEXT | 否 | NULL | ≤ 512 字符，已脱敏 |
| request_bytes | INTEGER | 否 | NULL | |
| response_bytes | INTEGER | 否 | NULL | |
| created_at | INTEGER | 是 | - | |

索引：`INDEX(created_at)`、`INDEX(api_key_id, created_at)`、`INDEX(account_id, created_at)`、`INDEX(biz_code, created_at)`。
保留：D1 30 天，之后归档 R2。

#### `usage_daily`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| stat_date | TEXT | 是 | `YYYY-MM-DD`（Asia/Shanghai） |
| user_id | TEXT | 是 | |
| api_key_id | TEXT | 是 | |
| channel_id | TEXT | 是 | |
| model_key | TEXT | 是 | |
| requests | INTEGER | 是 | |
| successes | INTEGER | 是 | |
| prompt_tokens / completion_tokens | INTEGER | 是 | |
| credit_cost | REAL | 是 | |

主键：`(stat_date, user_id, api_key_id, channel_id, model_key)`。写入用 `INSERT ... ON CONFLICT DO UPDATE` 累加。

#### `checkin_jobs`

| 字段 | 类型 | 必填 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | TEXT | 是 | - | 主键 |
| account_id | TEXT | 是 | - | |
| business_date | TEXT | 是 | - | `YYYY-MM-DD` |
| provider | TEXT | 是 | - | `trae`/`workbuddy` |
| status | TEXT | 是 | `pending` | `pending`/`running`/`success`/`skipped`/`failed` |
| scheduled_at | INTEGER | 是 | - | |
| started_at / finished_at | INTEGER | 否 | NULL | |
| attempt_count | INTEGER | 是 | 0 | |
| credits_before / credits_after | REAL | 否 | NULL | |
| credits_gained | REAL | 是 | 0 | |
| error_code / error_message | TEXT | 否 | NULL | |
| trace_id | TEXT | 是 | - | |

索引：`UNIQUE(account_id, business_date)`、`INDEX(status, scheduled_at)`、`INDEX(business_date, status)`。

#### `checkin_attempts`

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| id | TEXT | 是 | 主键 |
| job_id | TEXT | 是 | 外键 |
| attempt_no | INTEGER | 是 | 1..3 |
| started_at / finished_at | INTEGER | 是 | |
| result | TEXT | 是 | `success`/`skipped`/`failed`/`timeout` |
| http_status | INTEGER | 否 | |
| error_code / error_message | TEXT | 否 | message ≤ 512，已脱敏 |
| raw_excerpt | TEXT | 否 | 上游响应截断 512 字符 |

索引：`INDEX(job_id, attempt_no)`。保留 90 天。

#### `checkin_daily_summary`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| business_date | TEXT | 主键之一 |
| provider | TEXT | 主键之二 |
| total / success / skipped / failed | INTEGER | 计数 |
| credits_gained | REAL | 当日累计获得积分 |
| updated_at | INTEGER | |

#### `audit_logs`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | TEXT | 主键 |
| actor_type | TEXT | `user`/`system` |
| actor_id | TEXT | |
| action | TEXT | 如 `account.create`、`account.rotate_credential` |
| target_type / target_id | TEXT | |
| before_json / after_json | TEXT | 凭证类字段替换为指纹 |
| ip_hash | TEXT | |
| created_at | INTEGER | |

索引：`INDEX(created_at)`、`INDEX(target_type, target_id)`。保留 180 天。

#### `system_settings`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| key | TEXT | 主键，如 `router.weights`、`sync.model_interval_min` |
| value_json | TEXT | |
| description | TEXT | |
| updated_at / updated_by | INTEGER/TEXT | |

**关键配置项**

| key | 默认值 | 说明 |
| --- | --- | --- |
| `router.weights` | `{"credit":0.45,"avail":0.2,"latency":0.15,"reliab":0.2}` | 自动路由权重 |
| `router.min_credit` | `5` | 参与路由的最低积分 |
| `router.stale_seconds` | `600` | 积分新鲜度阈值 |
| `router.sticky_ttl_sec` | `600` | 粘性会话有效期 |
| `relay.max_attempts` | `3` | 单请求最大尝试次数 |
| `relay.timeout_total_ms` | `300000` | 单次上游总超时 |
| `sync.model_interval_min` | `360` | 模型同步周期 |
| `sync.credit_interval_min` | `30` | 积分同步周期 |
| `checkin.enabled` | `true` | 自动签到总开关 |
| `checkin.cron` | `0 16 * * *` | UTC，对应北京时间 00:00 |
| `checkin.jitter_max_sec` | `1800` | 单账号抖动上限 |
| `checkin.max_concurrent_per_channel` | `5` | 渠道级签到并发 |
| `checkin.precheck_status` | `false` | 签到前是否先查 `checkinStatusPath` |
| `log.request_body_sample_rate` | `0` | 请求体采样率 |
| `auth.provider` | `hopex-unified` | 统一认证提供方标识 |
| `auth.state_ttl_sec` | `600` | state 有效期（秒） |
| `auth.persist_refresh_token` | `false` | 是否加密持久化 refresh_token（可选能力） |
| `auth.auto_provision` | `false` | 首次登录是否自动创建 developer 用户 |
| `auth.session_ttl_sec` | `7200` | 平台会话 JWT 有效期 |
| `auth.strict_ua_bind` | `true` | state 是否绑定 UA 哈希 |

## 9. 接口定义

### 9.1 统一约定

- 管理端前缀 `/admin/api`，使用 `Authorization: Bearer <JWT>` 或 `relay_session` Cookie（二者等价）。
- 登录相关路由位于根路径 `/auth/*`，不使用 `/admin/api` 前缀，避免被 SPA 静态资源接管。
- 开放端前缀 `/v1`，使用 `Authorization: Bearer sk-relay-*`。
- 统一响应体：

```json
{ "code": 0, "message": "ok", "data": {}, "trace_id": "01HZX..." }
```

- 分页：`?cursor=<id>&limit=20`，返回 `{ items: [], next_cursor: null }`。
- 时间入参：ISO-8601 或毫秒时间戳，响应统一毫秒时间戳。

### 9.2 认证接口（OAuth2）

| 方法 | 路径 | 说明 | 鉴权 |
| --- | --- | --- | --- |
| GET | `/auth/login?redirect=` | 生成 `state` 并 302 到 `authorize.php` | 公开 |
| GET | `/auth/callback?code=&state=` | 校验 state → 换令牌 → 取用户信息 → 签发会话 → 302 | 公开（必须携带合法 state） |
| POST | `/admin/api/auth/logout` | 清 Cookie、失效 `sid`、清 refresh 密文 | 已登录 |
| GET | `/admin/api/auth/me` | 返回当前用户、角色、最近登录时间 | 已登录 |
| GET | `/admin/api/auth/identities` | 查看本账号绑定的统一认证身份（脱敏） | admin |

**统一认证上游调用（服务端）**

| 用途 | 方法 | URL | 关键参数 / 头 |
| --- | --- | --- | --- |
| 引导授权 | GET | `https://cloud.hopex.top/account/authorize.php` | `response_type=code`、`client_id`、`redirect_uri`、`state` |
| 换取令牌 | POST | `https://cloud.hopex.top/account/api/token.php` | `grant_type=authorization_code`、`code`、`client_id`、`client_secret`、`redirect_uri`；可选 `grant_type=refresh_token` + `refresh_token` |
| 获取用户信息 | GET | `https://cloud.hopex.top/account/api/userinfo.php` | `Authorization: Bearer {access_token}` |

### 9.3 管理端接口

| 方法 | 路径 | 说明 | 权限 |
| --- | --- | --- | --- |
| GET | `/admin/api/channels` | 渠道列表 | operator+ |
| PATCH | `/admin/api/channels/:id` | 修改渠道配置 | admin |
| GET | `/admin/api/accounts` | 账号列表（支持按渠道/状态/标签筛选） | operator+ |
| POST | `/admin/api/accounts` | 新增账号，返回 `{account_id, job_id}` 异步自检 | operator+ |
| GET | `/admin/api/accounts/:id` | 账号详情（含模型数、积分、状态、最近错误） | operator+ |
| PATCH | `/admin/api/accounts/:id` | 改权重/并发/开关/状态 | operator+ |
| POST | `/admin/api/accounts/:id/rotate-credential` | 轮换凭证（先校验后覆盖） | admin |
| POST | `/admin/api/accounts/:id/sync` | 触发同步 `?scope=models\|credit\|all` | operator+ |
| POST | `/admin/api/accounts/:id/checkin` | 立即签到 | operator+ |
| POST | `/admin/api/accounts/batch-import` | 批量导入 | operator+ |
| DELETE | `/admin/api/accounts/:id` | 软删除 | admin |
| GET | `/admin/api/models` | 模型列表 `?channel=&enabled=` | operator+ |
| PATCH | `/admin/api/models/:id` | 上下架/改单价/别名 | admin |
| GET | `/admin/api/logs` | 请求日志检索 | operator+ |
| GET | `/admin/api/checkins` | 签到任务检索 | operator+ |
| GET | `/admin/api/metrics/overview` | 概览指标 | operator+ |
| GET | `/admin/api/audit-logs` | 审计日志 | auditor+ |
| POST | `/admin/api/users` | 创建用户 | admin |
| POST | `/admin/api/keys` | 创建 API Key（明文仅返回一次） | admin |
| POST | `/admin/api/keys/:id/revoke` | 吊销 | admin |
| GET/PATCH | `/admin/api/settings` | 系统配置 | admin |

**示例：新增账号**

```json
{
  "channel_code": "trae",
  "label": "trae-bj-01",
  "credential_type": "cookie",
  "credential": "sessionid=...; ...",
  "weight": 1.0,
  "concurrency_limit": 8,
  "auto_checkin_enabled": true,
  "checkin_credential": "workbuddy cookie 或留空表示复用",
  "tags": ["prod", "team-a"]
}
```

响应 `201`：

```json
{
  "code": 0,
  "data": { "account_id": "01HZX...", "status": "pending", "sync_job_id": "01HZY..." },
  "trace_id": "01HZX..."
}
```

### 9.4 开放端接口

**`POST /v1/chat/completions`**

```json
{
  "model": "claude-sonnet-4.5",
  "messages": [{ "role": "user", "content": "hello" }],
  "stream": true,
  "max_tokens": 1024,
  "temperature": 0.7
}
```

- 成功：`200`，OpenAI 兼容体或 SSE 流（`data: {...}\n\n`，以 `data: [DONE]` 结束）。
- 失败：错误体见 10.1，并附 `X-Trace-Id`。

**`GET /v1/models`**

返回当前可服务模型（至少一个账号可用且渠道启用）：

```json
{ "object": "list", "data": [{ "id": "claude-sonnet-4.5", "channels": ["trae","codebuddy"], "available_accounts": 7 }] }
```

**`GET /v1/usage?from=&to=`**：返回本人按模型聚合的请求数、token、积分。

## 10. 异常处理规则

### 10.1 错误码

| 码 | HTTP | 语义 | 处置策略 |
| --- | --- | --- | --- |
| `0` | 200 | 成功 | - |
| `1001` | 401 | 未提供凭证 | 直接返回，不重试 |
| `1002` | 401 | Key 无效/已吊销；或统一认证身份未获准入 | 直接返回，记录审计 |
| `1003` | 403 | Key 过期或渠道/模型无权限；或用户已禁用/过期 | 直接返回 |
| `1004` | 429 | Key 配额/限流超限 | 返回 `Retry-After`，不重试 |
| `1005` | 403 | 角色权限不足 | 直接返回 |
| `1006` | 401 | 统一认证失败（授权码/令牌无效、用户信息缺失、用户取消授权） | 要求重新登录，不自动重试 |
| `1007` | 400 | `state` 缺失/过期/已使用/不匹配 | 重新发起登录，日志区分原因 |
| `1008` | 502 | 统一认证服务不可用或超时 | 提示稍后重试；已登录会话不受影响 |
| `2001` | 403 | 渠道已禁用 | 建议改用自动渠道 |
| `2002` | 503 | 无可用上游账号 | 附剔除原因；触发告警 |
| `2003` | 400 | 模型不可用或能力不支持 | 返回支持的能力说明 |
| `2004` | 429 | 上游账号积分不足（全池） | 触发 `CHANNEL_EXHAUSTED` 告警 |
| `2005` | 503 | 账号凭证失效（全池） | 标记 `invalid`，触发重新校验 |
| `3001` | 504 | 上游超时 | 换账号重试 |
| `3002` | 429 | 上游限流 | 冷却该账号后重试 |
| `3003` | 502 | 上游 5xx | 换账号重试 |
| `3004` | 502 | 上游协议变更/解析失败 | 标记适配器异常，停止该账号重试，告警 |
| `3005` | 502 | 流中断 | 不可重试；返回已输出内容的下游错误事件 |
| `4001` | 400 | 请求参数非法 | 直接返回，附字段级错误 |
| `4002` | 413 | 请求体超限或上下文超限 | 直接返回 |
| `5001` | 500 | 平台内部错误 | 不重试，记录 stack（脱敏） |
| `5002` | 500 | 数据库不可用 | 只读降级：允许转发但延迟记账 |

### 10.2 重试矩阵

| 上游症状 | 是否重试 | 账号动作 | 备注 |
| --- | --- | --- | --- |
| 连接超时 / 读超时 | 是 | `last_error_code=3001` | 计入 `failure_count` |
| 401 / 403（凭证） | 是（换账号） | 置 `invalid` + 投递校验任务 | 同一账号不再尝试 |
| 429 限流 | 是 | 置 `limited`，`cooldown_until=now+60s*n` | 并发场景加抖动 |
| 5xx | 是 | `consecutive_failures++` | 达 5 次置 `cooldown` 5 分钟 |
| 4xx 参数错误 | 否 | 不改账号状态 | 直接透传错误给调用方 |
| 内容审核拒绝 | 否 | 不改账号状态 | 透传上游原因 |
| 响应体解析失败 | 否 | 置 `invalid`，`3004` 告警 | 视为协议变更 |
| 流已开始后中断 | 否 | `failure_count++` | 记录 `partial=true` |

### 10.3 熔断与降级

| 场景 | 阈值 | 动作 | 恢复 |
| --- | --- | --- | --- |
| 单账号连续失败 | 5 次 | 置 `cooldown` 5 分钟 | 到期自动回到候选池 |
| 单账号签到连续失败 | 3 个业务日 | 关闭自动签到并告警 | 人工处理 |
| 渠道成功率 5 分钟低于 50% 且样本 ≥ 20 | - | 渠道级熔断 3 分钟，自动渠道跳过 | 半开探测恢复 |
| D1 写入失败 | 3 次 | 记账入队补偿，请求仍成功返回 | 队列重放 |
| 积分数据陈旧 > 1 小时 | - | 仍参与路由但降权 50% | 同步恢复后还原 |
| 统一认证不可用 | 连续 3 次失败或 P95 > 3s | 登录入口降级为提示页（`1008`），不反复重试 | 探测恢复后自动放开；已签发会话在有效期内继续可用 |
| `refresh_token` 刷新失败 | 单身份 5 分钟内失败 1 次 | 清除密文、置 `reauth_required=1`，不强退当前会话 | 用户下次需要时重新授权 |

### 10.4 幂等与补偿

- 记账与配额扣减由 `ctx.waitUntil` 异步执行；失败重投 `queue=accounting`，消费者按 `request_logs.id` 唯一键去重。
- 签到以 `(account_id, business_date)` 唯一键保证不重复；执行前条件更新抢占。
- 非流式请求支持 `X-Idempotency-Key`，30 秒内同键直接返回缓存，缓存键含 Key ID + 请求体哈希。

### 10.5 用户可见错误文案规范

- 不向上游透传原始错误体全文，仅保留 `error.type` 与截断的 `message`。
- 一律附加 `trace_id`，便于支持人员定位。
- 不暴露账号 ID 明文，`X-Relay-Account-Id` 使用 `acc_` + 前 6 位哈希。

## 11. 非功能性需求

### 11.1 性能

| 指标 | 目标 | 测量方式 |
| --- | --- | --- |
| 网关额外延迟 P50/P95 | ≤ 60ms / ≤ 200ms | 对比上游首字节与网关首字节 |
| 选路耗时 P95 | ≤ 20ms | 路由函数埋点；KV 命中优先 |
| 账号列表查询 P95 | ≤ 300ms（1000 账号规模） | D1 查询埋点 |
| 冷启动后首个请求 | 额外 ≤ 300ms | 保持包体 < 1MB，避免大依赖 |
| 流式分块延迟 | 单块透传 ≤ 50ms | `TransformStream` 逐块计时 |

### 11.2 容量与配额

| 项 | 设计假设 | 说明 |
| --- | --- | --- |
| 上游账号数 | ≤ 500 | 列表页需分页 |
| API Key 数 | ≤ 2000 | Key 校验结果缓存 60s |
| 峰值 QPS | 50 | 单 Worker 足够；超 200 需拆分路由 Worker |
| 日请求量 | 50 万 | 请求日志写入量是主要瓶颈 |
| D1 日写入 | 见风险 R3 | 50 万/日 会超出免费额度，需付费版；超 200 万/日 时改为 Analytics Engine + R2 承接明细，D1 只留聚合 |

**写入优化策略**：`request_logs` 单条 ≤ 2KB；`usage_daily` 用 UPSERT 合并；账号计数更新合并为一次 `batch()`；避免每请求多条独立写入。

### 11.3 可用性

- 目标：网关自身可用性 99.5%（不含上游）。
- 上游故障不视为网关不可用，但需在 1 分钟内体现在监控指标上。
- 部署采用 `wrangler versions upload` + 渐进发布，保留上一版本可秒级回滚。

### 11.4 安全

| 项 | 要求 |
| --- | --- |
| 凭证存储 | AES-256-GCM；`MASTER_KEY` 存于 Worker Secret；支持 `key_id` 版本化轮换；不写入日志、不返回前端 |
| OAuth 客户端密钥 | `OAUTH_CLIENT_SECRET` 仅存 Worker Secret；禁止下发前端、禁止进 URL、禁止写日志 |
| OAuth state | 32 字节随机 base64url；库内只存 `sha256(state)`；TTL 10 分钟；一次性消费；可选 UA 哈希绑定 |
| redirect_uri | 服务端固定值 + 白名单精确匹配；禁止从请求参数动态拼接；回调 302 目标只允许站内相对路径 |
| OAuth 令牌 | `access_token` 默认不落库，用完即弃；`refresh_token` 可选，AES-256-GCM 加密 + 密钥版本化；令牌禁止进 URL、localStorage、日志 |
| API Key | 仅存 SHA-256 哈希 + 前缀；创建时一次性展示明文；支持吊销与过期 |
| 管理端会话 | JWT HS256，2h 过期；Cookie 启用 `HttpOnly+Secure+SameSite=Lax`（OAuth 回调需跨站顶层导航）；`sid`/`session_version` 可强制吊销 |
| 传输 | 强制 HTTPS；拒绝非 TLS 入站（Cloudflare 层保证） |
| 输入限制 | 请求体 ≤ 1MB；`messages` ≤ 200 条；单字段 ≤ 256KB |
| 限流 | Key 级 RPM/TPM + 登录入口 IP 级限流 + 账号级并发 |
| 数据最小化 | 默认不存 prompt 内容；IP 仅存加盐哈希；`userinfo` 只取 `sub`/昵称/邮箱/头像 |
| 审计 | 全部管理端写操作留痕，含 before/after；登录成功/失败/登出均记录，令牌只记哈希前缀 |
| 依赖 | 锁定版本，定期审计；禁止引入 Node 专属或体积过大依赖 |

### 11.5 可维护性与可观测性

- TypeScript `strict`，无 `any`；所有对外函数有类型签名。
- 结构化 JSON 日志，字段固定：`ts, level, trace_id, module, action, duration_ms, result, error_code`。
- 关键埋点：选路候选数、选中原因、重试次数、上游耗时、同步耗时、签到耗时。
- 单测覆盖：路由打分、状态机转移、重试决策、加密解密、签到幂等；目标行覆盖 ≥ 70%。
- 契约测试：每个适配器必须通过同一套 `AdapterContractTest`，Mock 适配器作为基线。

### 11.6 合规与风险提示

- 上游账号的使用须遵守各厂商服务条款；本平台不提供任何绕过授权的能力，仅对自有账号做请求聚合与转发。
- 上线前需完成：数据留存范围评审（是否落 prompt）、账号归属确认、注销与数据删除流程。
- 若上游明确禁止自动化签到，应通过配置一键关闭 `checkin.enabled`。

### 11.7 成本

| 项 | 估算口径 |
| --- | --- |
| Workers | 请求数 ≈ 用户请求数 + 队列消费 + cron；付费版按 100 万请求计费 |
| D1 | 读多写多，重点是日写入行数；明细日志归档后回落 |
| Queues | 每签到任务 ≈ 2 次操作（投递 + 消费） |
| R2 | 归档 NDJSON，月增 ≈ 日请求量 × 1KB |
| DO | 并发计数按请求计费，注意避免每请求多次 RPC |

> 以上配额数值随 Cloudflare 定价策略调整，实施前需对照当期官方文档复核。

## 12. 里程碑

| 阶段 | 内容 | 产出 | 预计 |
| --- | --- | --- | --- |
| M0 | 骨架与数据层 | Worker 可启动、D1 迁移、健康检查 | 2d |
| M1 | 认证与密钥 | OAuth2 授权码登录（state/换令牌/userinfo）、会话与登出、API Key 生命周期 | 3d |
| M2 | 渠道与账号 | CRUD、凭证加密、状态机 | 3d |
| M3 | 适配器与同步 | Trae/CodeBuddy 适配器 + Mock、模型与积分同步 | 5d |
| M4 | 路由与转发 | 自动渠道、流式转发、重试、记账 | 5d |
| M5 | 自动签到 | cron fan-out、队列执行、重试、统计 | 3d |
| M6 | 日志与监控 | 检索、聚合、指标、告警 | 3d |
| M7 | 管理控制台 | 账号/模型/日志/签到页面 | 4d |
| M8 | 加固与上线 | 契约测试、压测、回滚演练、文档 | 3d |

## 13. 验收清单

**统一认证登录**

- [ ] 未登录访问管理端 → 302 到 `authorize.php`，URL 含 `response_type=code`、`client_id`、`redirect_uri`、`state`。
- [ ] `state` 在库内仅存 `sha256`，明文不出现在库、日志、响应中。
- [ ] 同一 `state` 二次回调被拒绝并返回 `1007`；过期 `state` 被拒绝。
- [ ] 回调缺少 `code` 或带 `error=access_denied` 时，不调用 token 端点。
- [ ] token 请求为服务端发起，`client_secret` 不出现在任何前端产物、日志、URL 中。
- [ ] `token_type` 非 Bearer 时判定为协议异常并拒绝。
- [ ] `userinfo` 缺 `sub`/`id` 时登录失败，且不使用 email 兜底。
- [ ] 默认配置下数据库无 `access_token` 明文；开启持久化时只有 `refresh_token` 密文。
- [ ] 登出后 Cookie 清除，旧 JWT 因 `session_version` 变化而失效。

**账号接入**

- [ ] 新增账号 60 秒内可见模型数量与积分，失败有明确错误码。
- [ ] 数据库直查看不到明文凭证；接口响应不含凭证。
- [ ] 凭证轮换失败时旧凭证仍可用。
- [ ] `routable=0` 的仅签到账号不出现在任何路由候选池。

**路由**

- [ ] 自动渠道在首选账号 429 时 1 次重试内切换成功。
- [ ] 积分低于阈值账号不再被选中，同步恢复后自动回到候选池。
- [ ] 流式请求首字节延迟增加 ≤ 300ms，且 `[DONE]` 正常结束。
- [ ] 全部账号不可用时返回 `2002` 而非 500。

**签到**

- [ ] 同一账号同一业务日重复触发只产生 1 条有效签到。
- [ ] 失败任务按 30s/2min/10min 重试三次后置 `failed`。
- [ ] 签到成功后积分快照与 `credits_gained` 一致。
- [ ] 上游返回「今日已签到」时任务置 `skipped`，不重试、不计失败。
- [ ] 未配置 `checkinPath` 的渠道，任务置 `failed` 并报 `3004`，不发起网络请求。

**日志与监控**

- [ ] 任意请求可按 `trace_id` 串起日志、记账、上游耗时。
- [ ] 日志中无 Cookie、无 Authorization、无完整 prompt。
- [ ] 概览页指标与 `request_logs` 抽样一致。

## 14. 待确认事项

| 编号 | 问题 | 影响 | 建议 |
| --- | --- | --- | --- |
| Q1 | Trae / CodeBuddy / WorkBuddy 的模型列表、积分、签到端点如何获取 | 适配器实现方式 | 由实施方以合规方式确认后填入 `config_json.endpoints`，本文档不固化具体 URL |
| Q2 | WorkBuddy 与 CodeBuddy 是否共用账号体系 | 决定是否复用凭证 | 现已按「可独立配置签到凭证、缺省复用」设计，待确认后可简化 |
| Q3 | 是否需要对终端用户暴露「平台积分」概念 | 影响 API 文档与计费 | v1 仅在错误与响应头中体现配额，不引入充值 |
| Q4 | 日志是否允许保存 prompt 内容 | 隐私与排障权衡 | 默认关闭，按需开启采样并设置保留期 |
| Q5 | 是否需要多区域/多账号池隔离（如按团队） | 数据模型是否加 `tenant_id` | v1 用 `tags` 过渡 |
| Q6 | 生产与本地回调地址在统一认证侧是否均已登记 | 未登记会导致 `redirect_uri_mismatch` | 上线前逐条核对，配置错误直接告警 `AUTH_CONFIG_ERROR` |
| Q7 | 统一认证是否支持 PKCE 与 `refresh_token` 续期 | 影响是否启用 `code_verifier` 与静默续期 | 默认不启用；确认支持后再打开 `auth.persist_refresh_token` |
| Q8 | 首次登录的用户准入策略 | 影响 `auth.auto_provision` 默认值 | 建议默认 `false`（管理员先建用户），避免任意统一认证用户都能进入 |
| Q9 | WorkBuddy 签到凭证是否需要独立申请 | 决定是否引入 `routable=0` 的仅签到账号 | 已支持，按实际账号结构选择 |
| Q10 | 统一认证返回的 `sub` 是否长期稳定 | 若会变化将破坏身份绑定 | 需对方确认；平台侧保留 `email` 仅作辅助核对，不做主键 |
