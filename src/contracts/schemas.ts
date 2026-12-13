// 所有外部输入的 zod 校验契约：路由层必须先经此处校验再进入业务

import { z } from 'zod';

/** 时间入参：毫秒时间戳或 ISO-8601 字符串 */
export const timeInputSchema = z.union([z.number().int().nonnegative(), z.string().min(1)]);

/** 游标分页入参 */
export const paginationSchema = z.object({
  cursor: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

/** 对话消息内容 */
const chatContentSchema = z.union([
  z.string().max(262144),
  z
    .array(
      z.union([
        z.object({ type: z.literal('text'), text: z.string().max(262144).optional() }),
        z.object({ type: z.literal('image_url'), image_url: z.object({ url: z.string().min(1).max(8192) }) }),
      ]),
    )
    .max(64),
]);

/** 单条对话消息 */
const chatMessageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant', 'tool']),
  content: chatContentSchema,
  name: z.string().max(128).optional(),
  tool_call_id: z.string().max(256).optional(),
});

/** OpenAI 兼容对话请求 */
export const chatCompletionSchema = z
  .object({
    model: z.string().min(1).max(200),
    messages: z.array(chatMessageSchema).min(1).max(200),
    stream: z.boolean().optional().default(false),
    max_tokens: z.number().int().min(1).max(200000).optional(),
    temperature: z.number().min(0).max(2).optional(),
    top_p: z.number().min(0).max(1).optional(),
    stop: z.union([z.string().max(256), z.array(z.string().max(256)).max(4)]).optional(),
    tools: z.array(z.unknown()).max(128).optional(),
    tool_choice: z.unknown().optional(),
  })
  .passthrough();

/** 新增账号 */
export const createAccountSchema = z.object({
  channel_code: z.enum(['trae', 'codebuddy']),
  label: z.string().min(1).max(64),
  credential_type: z.enum(['cookie', 'bearer', 'oauth']),
  credential: z.string().min(1).max(16384),
  weight: z.number().min(0.1).max(10).default(1),
  concurrency_limit: z.number().int().min(1).max(200).default(10),
  auto_checkin_enabled: z.boolean().default(false),
  checkin_credential: z.string().min(1).max(16384).optional(),
  routable: z.boolean().default(true),
  tags: z.array(z.string().min(1).max(32)).max(16).default([]),
  notes: z.string().max(512).optional(),
});

/** 修改账号 */
export const patchAccountSchema = z.object({
  label: z.string().min(1).max(64).optional(),
  weight: z.number().min(0.1).max(10).optional(),
  concurrency_limit: z.number().int().min(1).max(200).optional(),
  auto_checkin_enabled: z.boolean().optional(),
  routable: z.boolean().optional(),
  tags: z.array(z.string().min(1).max(32)).max(16).optional(),
  notes: z.string().max(512).nullable().optional(),
  status: z.enum(['disabled', 'active']).optional(),
});

/** 轮换凭证 */
export const rotateCredentialSchema = z.object({
  credential_type: z.enum(['cookie', 'bearer', 'oauth']).optional(),
  credential: z.string().min(1).max(16384),
  checkin_credential: z.string().min(1).max(16384).nullable().optional(),
});

/** 批量导入（每行 label----credential） */
export const batchImportSchema = z.object({
  channel_code: z.enum(['trae', 'codebuddy']),
  credential_type: z.enum(['cookie', 'bearer', 'oauth']).default('cookie'),
  auto_checkin_enabled: z.boolean().default(false),
  lines: z.string().min(1).max(200000),
});

/** 修改渠道配置 */
export const patchChannelSchema = z.object({
  name: z.string().min(1).max(64).optional(),
  base_url: z.string().min(1).max(2048).optional(),
  adapter_version: z.string().min(1).max(32).optional(),
  checkin_provider: z.enum(['trae', 'workbuddy', 'none']).optional(),
  priority: z.number().int().min(1).max(10000).optional(),
  enabled: z.boolean().optional(),
  default_concurrency: z.number().int().min(1).max(500).optional(),
  timeout_connect_ms: z.number().int().min(500).max(60000).optional(),
  timeout_idle_ms: z.number().int().min(1000).max(600000).optional(),
  timeout_total_ms: z.number().int().min(1000).max(900000).optional(),
  config: z.record(z.unknown()).optional(),
});

/** 创建用户 */
export const createUserSchema = z.object({
  username: z.string().regex(/^[A-Za-z0-9._-]{3,32}$/),
  display_name: z.string().min(1).max(64).optional(),
  email: z.string().email().max(128).optional(),
  role: z.enum(['admin', 'operator', 'developer', 'auditor']).default('developer'),
});

/** 修改用户 */
export const patchUserSchema = z.object({
  role: z.enum(['admin', 'operator', 'developer', 'auditor']).optional(),
  status: z.enum(['active', 'disabled']).optional(),
});

/** 创建 API Key */
export const createKeySchema = z.object({
  user_id: z.string().min(1).max(64),
  name: z.string().min(1).max(64),
  rpm_limit: z.number().int().min(1).max(100000).default(60),
  tpm_limit: z.number().int().min(1).max(100000000).default(200000),
  daily_credit_limit: z.number().min(0).default(0),
  allowed_channels: z.array(z.enum(['trae', 'codebuddy'])).max(2).nullable().optional(),
  allowed_models: z.array(z.string().min(1).max(128)).max(200).nullable().optional(),
  expires_at: z.number().int().positive().nullable().optional(),
});

/** 修改模型 */
export const patchModelSchema = z.object({
  display_name: z.string().min(1).max(128).optional(),
  upstream_model_key: z.string().min(1).max(200).optional(),
  credit_cost_per_1k: z.number().min(0).max(100000).optional(),
  enabled: z.boolean().optional(),
  context_window: z.number().int().positive().nullable().optional(),
});

/** 修改系统配置 */
export const patchSettingsSchema = z.object({
  values: z.record(z.unknown()),
});

/** 日志检索 */
export const logsQuerySchema = z.object({
  from: timeInputSchema.optional(),
  to: timeInputSchema.optional(),
  api_key_id: z.string().min(1).max(64).optional(),
  channel_id: z.string().min(1).max(64).optional(),
  account_id: z.string().min(1).max(64).optional(),
  model_key: z.string().min(1).max(200).optional(),
  biz_code: z.string().min(1).max(16).optional(),
  trace_id: z.string().min(1).max(64).optional(),
  cursor: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/** 指标窗口 */
export const metricsQuerySchema = z.object({
  window: z.enum(['1h', '6h', '24h', '7d', '30d']).default('24h'),
});

/** 签到检索 */
export const checkinQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  status: z.enum(['pending', 'running', 'success', 'skipped', 'failed']).optional(),
  account_id: z.string().min(1).max(64).optional(),
  cursor: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** 审计日志检索 */
export const auditQuerySchema = z.object({
  actor_id: z.string().min(1).max(64).optional(),
  action: z.string().min(1).max(64).optional(),
  target_id: z.string().min(1).max(64).optional(),
  from: timeInputSchema.optional(),
  to: timeInputSchema.optional(),
  cursor: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** 用量查询 */
export const usageQuerySchema = z.object({
  from: timeInputSchema.optional(),
  to: timeInputSchema.optional(),
});

/** 同步范围 */
export const syncScopeSchema = z.enum(['models', 'credit', 'all']).default('all');

/** 批量补签日期 */
export const batchRetryQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

/** 登录跳转参数 */
export const loginQuerySchema = z.object({
  redirect: z.string().max(512).optional(),
});
