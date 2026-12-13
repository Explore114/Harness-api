// 管理端与开放端 API 的类型契约（字段命名与 PRD 9 的 snake_case 保持一致）

import type { BusinessDate, ChannelCode, CheckinProvider, ModelCapabilities, RouteStrategy } from './types';

/** 统一响应体 */
export interface ApiEnvelope<T> {
  code: number;
  message: string;
  data: T | null;
  trace_id: string;
}

/** 游标分页结果 */
export interface Paginated<T> {
  items: T[];
  next_cursor: string | null;
}

/** 会话用户（JWT 校验后挂载到上下文） */
export interface SessionUser {
  id: string;
  username: string;
  displayName: string | null;
  role: 'admin' | 'operator' | 'developer' | 'auditor';
  status: 'active' | 'disabled';
  sessionVersion: number;
}

/** 管理端 JWT 载荷 */
export interface SessionTokenPayload {
  sub: string;
  role: string;
  sid: string;
  sv: number;
  iat: number;
  exp: number;
}

/** API Key 主体（鉴权后挂载到上下文，不包含哈希） */
export interface ApiKeyPrincipal {
  id: string;
  userId: string;
  name: string;
  status: 'active' | 'revoked' | 'expired';
  rpmLimit: number;
  tpmLimit: number;
  dailyCreditLimit: number;
  allowedChannels: string[] | null;
  allowedModels: string[] | null;
  totalCreditUsed: number;
  expiresAt: number | null;
}

/** 渠道 DTO */
export interface ChannelDTO {
  id: string;
  code: ChannelCode;
  name: string;
  auth_type: string;
  base_url: string;
  adapter_version: string;
  checkin_provider: CheckinProvider;
  priority: number;
  enabled: boolean;
  default_concurrency: number;
  timeout_connect_ms: number;
  timeout_idle_ms: number;
  timeout_total_ms: number;
  config: Record<string, unknown>;
  endpoints_configured: string[];
}

/** 账号列表项 DTO（不含任何凭证字段） */
export interface AccountSummaryDTO {
  id: string;
  channel_id: string;
  channel_code: string;
  label: string;
  external_hint: string | null;
  status: string;
  status_reason: string | null;
  credit_balance: number;
  credit_updated_at: number | null;
  avg_daily_consume: number;
  weight: number;
  concurrency_limit: number;
  cooldown_until: number | null;
  success_count: number;
  failure_count: number;
  consecutive_failures: number;
  last_latency_ms: number | null;
  last_error_code: string | null;
  auto_checkin_enabled: boolean;
  routable: boolean;
  last_checkin_at: number | null;
  checkin_fail_streak: number;
  credential_fingerprint_last4: string;
  tags: string[];
  created_at: number;
  updated_at: number;
}

/** 账号模型可用性 DTO */
export interface AccountModelDTO {
  model_id: string;
  model_key: string;
  display_name: string;
  available: boolean;
  last_checked_at: number;
  last_latency_ms: number | null;
}

/** 积分快照 DTO */
export interface CreditSnapshotDTO {
  balance: number;
  delta: number | null;
  source: string;
  captured_at: number;
}

/** 账号详情 DTO */
export interface AccountDetailDTO extends AccountSummaryDTO {
  notes: string | null;
  models: AccountModelDTO[];
  credit_snapshots: CreditSnapshotDTO[];
}

/** 渠道模型 DTO */
export interface ChannelModelDTO {
  id: string;
  channel_id: string;
  model_key: string;
  upstream_model_key: string;
  display_name: string;
  capabilities: ModelCapabilities;
  context_window: number | null;
  credit_cost_per_1k: number;
  enabled: boolean;
  source: string;
  available_accounts?: number;
}

/** API Key DTO（不含哈希） */
export interface ApiKeyDTO {
  id: string;
  user_id: string;
  name: string;
  key_prefix: string;
  status: string;
  rpm_limit: number;
  tpm_limit: number;
  daily_credit_limit: number;
  allowed_channels: string[] | null;
  allowed_models: string[] | null;
  total_credit_used: number;
  expires_at: number | null;
  last_used_at: number | null;
  created_at: number;
}

/** 用户 DTO */
export interface UserDTO {
  id: string;
  username: string;
  display_name: string | null;
  email: string | null;
  avatar_url: string | null;
  role: string;
  status: string;
  last_login_at: number | null;
  created_at: number;
}

/** 请求日志 DTO */
export interface RequestLogDTO {
  id: string;
  trace_id: string;
  user_id: string | null;
  api_key_id: string;
  mode: string;
  strategy: string | null;
  requested_channel: string | null;
  channel_id: string;
  account_id: string | null;
  model_key: string;
  stream: boolean;
  http_status: number;
  biz_code: string;
  upstream_status: number | null;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  credit_cost: number;
  latency_ms: number;
  ttfb_ms: number | null;
  retry_count: number;
  partial: boolean;
  fallback_chain: string | null;
  error_message: string | null;
  created_at: number;
}

/** 审计日志 DTO */
export interface AuditLogDTO {
  id: string;
  actor_type: string;
  actor_id: string;
  action: string;
  target_type: string;
  target_id: string;
  before_json: string | null;
  after_json: string | null;
  ip_hash: string | null;
  created_at: number;
}

/** 签到任务 DTO */
export interface CheckinJobDTO {
  id: string;
  account_id: string;
  business_date: BusinessDate;
  provider: string;
  status: string;
  scheduled_at: number;
  started_at: number | null;
  finished_at: number | null;
  attempt_count: number;
  credits_before: number | null;
  credits_after: number | null;
  credits_gained: number;
  error_code: string | null;
  error_message: string | null;
  trace_id: string;
}

/** 渠道健康度 */
export interface ChannelHealthDTO {
  channel_code: string;
  available_accounts: number;
  success_rate: number;
}

/** 指标概览 */
export interface OverviewMetricsDTO {
  window: string;
  request_count: number;
  success_rate: number;
  p50_latency_ms: number;
  p95_latency_ms: number;
  credit_cost: number;
  active_accounts: number;
  accounts_in_cooldown: number;
  checkin_success_rate: number;
  channel_health: ChannelHealthDTO[];
}

/** 新增账号响应 */
export interface AccountCreateResult {
  account_id: string;
  status: string;
  sync_job_id: string;
}

/** 批量导入单行结果 */
export interface BatchImportLineResult {
  line: number;
  ok: boolean;
  account_id?: string;
  error?: string;
}

/** 创建 API Key 响应（明文仅返回一次） */
export interface ApiKeyCreateResult {
  id: string;
  key: string;
  key_prefix: string;
  name: string;
  expires_at: number | null;
}

/** 开放端对话响应（OpenAI 兼容） */
export interface ChatCompletionResponseBody {
  id: string;
  object: 'chat.completion';
  created: number;
  model: string;
  choices: Array<{
    index: number;
    message: { role: 'assistant'; content: string };
    finish_reason: string | null;
  }>;
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

/** 开放端模型列表响应 */
export interface ModelsResponse {
  object: 'list';
  data: Array<{
    id: string;
    object: 'model';
    display_name: string;
    channels: string[];
    available_accounts: number;
    capabilities: ModelCapabilities;
  }>;
}

/** 开放端用量查询响应 */
export interface UsageResponse {
  object: 'list';
  from: number;
  to: number;
  data: Array<{
    model_key: string;
    channel_code: string;
    requests: number;
    prompt_tokens: number;
    completion_tokens: number;
    credit_cost: number;
  }>;
}

/** 请求选路提示（来自请求头） */
export interface RouteHints {
  channel: ChannelCode | null;
  strategy: RouteStrategy;
  sessionKey: string | null;
  noFallback: boolean;
  allowFallback: boolean;
}
