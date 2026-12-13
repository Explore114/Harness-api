// 渠道端点与配置解析：端点只能来自 channels.base_url + config.endpoints，缺失抛 3004

import type { Channel, ModelCapabilities } from '../../contracts/types';
import type { TimeoutConfig } from '../http';
import { AdapterNotConfigured } from '../errors';

/** 固定端点键名（PRD 6.8.1） */
export const ENDPOINT_KEYS = [
  'verifyPath',
  'modelsPath',
  'creditPath',
  'chatPath',
  'checkinPath',
  'checkinStatusPath',
] as const;

/** 端点键名类型 */
export type EndpointKey = (typeof ENDPOINT_KEYS)[number];

/** 端点映射 */
export type EndpointMap = Record<EndpointKey, string | null>;

/** 读取渠道配置对象 */
export function channelConfig(channel: Channel): Record<string, unknown> {
  return channel.config ?? {};
}

/** 读取字符串配置项 */
export function configString(channel: Channel, key: string): string | null {
  const value = channelConfig(channel)[key];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/** 读取布尔配置项 */
export function configBoolean(channel: Channel, key: string): boolean {
  return channelConfig(channel)[key] === true;
}

/** 解析全部端点（只接受以 / 开头的相对路径） */
export function readEndpoints(channel: Channel): EndpointMap {
  const raw = channelConfig(channel).endpoints;
  const source = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const result = {} as EndpointMap;
  for (const key of ENDPOINT_KEYS) {
    const value = source[key];
    result[key] = typeof value === 'string' && value.startsWith('/') && !value.includes('://') ? value : null;
  }
  return result;
}

/** 已配置的端点键名（用于管理端展示） */
export function configuredEndpoints(channel: Channel): EndpointKey[] {
  const endpoints = readEndpoints(channel);
  return ENDPOINT_KEYS.filter((key) => endpoints[key] !== null);
}

/** 读取必需端点，缺失抛 AdapterNotConfigured */
export function requireEndpoint(channel: Channel, key: EndpointKey): string {
  const value = readEndpoints(channel)[key];
  if (!value) {
    throw new AdapterNotConfigured(key);
  }
  return value;
}

/** 拼接上游 URL（base_url 为占位符时视为未配置） */
export function buildUrl(baseUrl: string, path: string): string {
  if (!baseUrl || /REPLACE_ME/i.test(baseUrl)) {
    throw new AdapterNotConfigured('base_url');
  }
  const base = baseUrl.replace(/\/+$/, '');
  const suffix = path.startsWith('/') ? path : `/${path}`;
  const url = `${base}${suffix}`;
  if (!/^https?:\/\//i.test(url)) {
    throw new AdapterNotConfigured('base_url');
  }
  return url;
}

/** 签到基地址：允许独立于模型 base_url */
export function resolveCheckinBaseUrl(channel: Channel): string {
  return configString(channel, 'checkin_base_url') ?? channel.baseUrl;
}

/** 固定 User-Agent（渠道可配置） */
export function resolveUserAgent(channel: Channel): string {
  return configString(channel, 'user_agent') ?? 'ai-relay-station/1.0';
}

/** 读取渠道超时配置 */
export function channelTimeouts(channel: Channel): TimeoutConfig {
  return {
    connectMs: channel.timeoutConnectMs,
    idleMs: channel.timeoutIdleMs,
    totalMs: channel.timeoutTotalMs,
  };
}

/** 读取渠道默认能力（未声明一律为 false，禁止猜测为 true） */
export function defaultCapabilities(channel: Channel): ModelCapabilities {
  const raw = channelConfig(channel).default_capabilities;
  const source = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    stream: source.stream === true,
    tools: source.tools === true,
    vision: source.vision === true,
    jsonMode: source.json_mode === true || source.jsonMode === true,
  };
}

/** 适配器声明的整体能力 */
export function adapterCapabilities(channel: Channel): { streaming: boolean; tools: boolean; vision: boolean } {
  const raw = channelConfig(channel).adapter_capabilities;
  const source = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    streaming: source.streaming !== false,
    tools: source.tools === true,
    vision: source.vision === true,
  };
}

/** 签到请求体构造（支持空 body / 表单 / JSON 三种形态） */
export function buildCheckinRequest(channel: Channel): {
  method: 'POST';
  body: string | undefined;
  contentType: string | null;
} {
  const checkinBody = channelConfig(channel).checkin_body;
  const contentType = configString(channel, 'checkin_content_type');
  if (checkinBody === undefined || checkinBody === null) {
    return { method: 'POST', body: undefined, contentType };
  }
  if (typeof checkinBody === 'string') {
    return { method: 'POST', body: checkinBody, contentType };
  }
  if (typeof checkinBody === 'object') {
    return { method: 'POST', body: JSON.stringify(checkinBody), contentType: contentType ?? 'application/json' };
  }
  return { method: 'POST', body: undefined, contentType };
}
