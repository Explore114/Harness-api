// 上游适配器契约：所有渠道实现必须满足该接口，禁止在实现中修改签名

import type {
  AuthType,
  ChannelCode,
  CheckinResult,
  CreditInfo,
  NormalizedChatRequest,
  NormalizedChatResponse,
  UpstreamModel,
} from './types';

/** 解密后的凭证（仅存活于本次调用内存） */
export interface Credential {
  type: AuthType;
  /** 解密后的凭证原文，仅在内存中短暂存在 */
  secret: string;
  /** 可选：独立的签到凭证 */
  checkinSecret?: string;
}

/** 上游错误（统一映射到 PRD 10.1 业务码） */
export interface UpstreamError extends Error {
  code: string;
  httpStatus?: number;
  retryable: boolean;
  rawExcerpt?: string;
}

/** 上游适配器接口 */
export interface UpstreamAdapter {
  readonly channelCode: ChannelCode;
  readonly protocolVersion: string;
  readonly capabilities: { streaming: boolean; tools: boolean; vision: boolean };

  /** 校验凭证是否仍然有效 */
  verify(cred: Credential, signal?: AbortSignal): Promise<{ ok: boolean; reason?: string; accountHint?: string }>;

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

  /** 可选：签到前查询今日是否已签 */
  checkinStatus?(
    cred: Credential,
    signal?: AbortSignal,
  ): Promise<{ checkedIn: boolean; lastCheckinAt?: number; reward?: number }>;
}

/** 仅签到的 provider 适配器（如 WorkBuddy），不参与模型路由 */
export interface CheckinProviderAdapter {
  /** 签到 provider 名称 */
  readonly provider: 'trae' | 'workbuddy';
  /** 执行签到 */
  checkin(cred: Credential, signal?: AbortSignal): Promise<CheckinResult>;
  /** 可选：签到状态查询 */
  checkinStatus?(
    cred: Credential,
    signal?: AbortSignal,
  ): Promise<{ checkedIn: boolean; lastCheckinAt?: number; reward?: number }>;
}
