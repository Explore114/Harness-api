// 领域类型契约：本文件是唯一事实源，后续实现不得修改既有字段签名

/** 全局唯一 ID（26 位 ULID 字符串） */
export type Ulid = string;
/** 毫秒时间戳（Unix 毫秒，UTC） */
export type Millis = number;
/** 业务日（Asia/Shanghai，YYYY-MM-DD） */
export type BusinessDate = string;

/** 渠道编码（内置渠道，不可新增） */
export type ChannelCode = 'trae' | 'codebuddy';
/** 签到 provider 映射 */
export type CheckinProvider = 'trae' | 'workbuddy' | 'none';
/** 凭证类型 */
export type AuthType = 'cookie' | 'bearer' | 'oauth';
/** 账号状态机状态 */
export type AccountStatus = 'pending' | 'active' | 'limited' | 'cooldown' | 'invalid' | 'disabled';
/** 路由模式 */
export type RouteMode = 'auto' | 'fixed';
/** 自动路由策略 */
export type RouteStrategy = 'balance' | 'latency' | 'cost';
/** 签到任务状态 */
export type CheckinStatus = 'pending' | 'running' | 'success' | 'skipped' | 'failed';
/** 用户角色 */
export type UserRole = 'admin' | 'operator' | 'developer' | 'auditor';
/** 用户状态 */
export type UserStatus = 'active' | 'disabled';
/** API Key 状态 */
export type ApiKeyStatus = 'active' | 'revoked' | 'expired';
/** 平台业务错误码 */
export type BizCode = number;

/** 模型能力集合 */
export interface ModelCapabilities {
  stream: boolean;
  tools: boolean;
  vision: boolean;
  jsonMode: boolean;
}

/** 渠道定义 */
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

/** 上游账号 */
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
  routable: boolean;
}

/** 渠道模型（对外暴露的模型定义） */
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

/** 路由候选（账号 + 所属渠道 + 打分结果） */
export interface Candidate {
  account: UpstreamAccount;
  channel: Channel;
  score: number;
  reason: string;
}

/** 路由上下文（纯函数入参，时间通过 now 注入） */
export interface RouteContext {
  modelKey: string;
  mode: RouteMode;
  requestedChannel: ChannelCode | null;
  strategy: RouteStrategy;
  sessionKey: string | null;
  estimatedCredit: number;
  requiredCapabilities: Partial<ModelCapabilities>;
  now: Millis;
  stickyAccountId: Ulid | null;
}

/** 路由决策（首选 + 备用链 + 剔除明细） */
export interface RouteDecision {
  primary: Candidate;
  fallbacks: Candidate[];
  rejected: Array<{ accountId: Ulid; code: string; reason: string }>;
}

/** 归一化对话请求 */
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

/** 对话消息内容片段 */
export type ChatContentPart =
  | { type: 'text'; text?: string }
  | { type: 'image_url'; image_url?: { url: string } };

/** 单条对话消息 */
export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | ChatContentPart[];
  name?: string;
  toolCallId?: string;
}

/** 归一化用量 */
export interface NormalizedUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  estimated: boolean;
}

/** 归一化非流式响应 */
export interface NormalizedChatResponse {
  id: string;
  model: string;
  content: string;
  usage: NormalizedUsage;
  finishReason: string | null;
  raw: unknown;
}

/** 上游模型描述 */
export interface UpstreamModel {
  modelKey: string;
  displayName: string;
  capabilities: ModelCapabilities;
  contextWindow?: number;
}

/** 上游积分信息 */
export interface CreditInfo {
  balance: number;
  currency: string;
  capturedAt: Millis;
}

/** 签到结果 */
export interface CheckinResult {
  outcome: 'success' | 'skipped' | 'failed';
  creditsBefore?: number;
  creditsAfter?: number;
  message?: string;
}

/** 平台用户 */
export interface User {
  id: Ulid;
  username: string;
  displayName: string | null;
  email: string | null;
  avatarUrl: string | null;
  role: UserRole;
  status: UserStatus;
  sessionVersion: number;
  lastLoginAt: Millis | null;
}

/** 统一认证身份绑定 */
export interface OAuthIdentity {
  id: Ulid;
  userId: Ulid;
  provider: string;
  subject: string;
  subjectHash: string;
  displayName: string | null;
  email: string | null;
  avatarUrl: string | null;
  reauthRequired: boolean;
  lastLoginAt: Millis | null;
}

/** API Key 记录（含哈希，禁止直接返回给调用方） */
export interface ApiKeyRecord {
  id: Ulid;
  userId: Ulid;
  name: string;
  keyPrefix: string;
  keyHash: string;
  status: ApiKeyStatus;
  rpmLimit: number;
  tpmLimit: number;
  dailyCreditLimit: number;
  allowedChannels: string[] | null;
  allowedModels: string[] | null;
  totalCreditUsed: number;
  expiresAt: Millis | null;
  lastUsedAt: Millis | null;
}

/** 请求日志写入结构 */
export interface RequestLogRecord {
  id: Ulid;
  traceId: string;
  userId: string | null;
  apiKeyId: string;
  mode: RouteMode;
  strategy: RouteStrategy | null;
  requestedChannel: string | null;
  channelId: string;
  accountId: string | null;
  modelKey: string;
  stream: boolean;
  httpStatus: number;
  bizCode: string;
  upstreamStatus: number | null;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  creditCost: number;
  latencyMs: number;
  ttfbMs: number | null;
  retryCount: number;
  partial: boolean;
  fallbackChain: string | null;
  clientIpHash: string | null;
  errorMessage: string | null;
  requestBytes: number | null;
  responseBytes: number | null;
  createdAt: Millis;
}

/** 签到任务 */
export interface CheckinJob {
  id: Ulid;
  accountId: Ulid;
  businessDate: BusinessDate;
  provider: CheckinProvider;
  status: CheckinStatus;
  scheduledAt: Millis;
  startedAt: Millis | null;
  finishedAt: Millis | null;
  attemptCount: number;
  creditsBefore: number | null;
  creditsAfter: number | null;
  creditsGained: number;
  errorCode: string | null;
  errorMessage: string | null;
  traceId: string;
}

/** 签到尝试记录 */
export interface CheckinAttemptRecord {
  id: Ulid;
  jobId: Ulid;
  attemptNo: number;
  startedAt: Millis;
  finishedAt: Millis;
  result: 'success' | 'skipped' | 'failed' | 'timeout';
  httpStatus: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  rawExcerpt: string | null;
}

/** 审计日志写入结构 */
export interface AuditLogInput {
  actorType: 'user' | 'system';
  actorId: string;
  action: string;
  targetType: string;
  targetId: string;
  before?: unknown;
  after?: unknown;
  ipHash?: string | null;
}

/** 系统配置项 */
export interface SystemSetting {
  key: string;
  valueJson: string;
  description: string | null;
  updatedAt: Millis;
  updatedBy: string | null;
}
