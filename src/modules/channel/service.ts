// 渠道服务：列表、详情、配置修改（禁用后该渠道账号不参与路由）

import type { Env } from '../../config/env';
import type { ChannelDTO } from '../../contracts/api';
import type { Channel } from '../../contracts/types';
import { configuredEndpoints } from '../../adapters/shared/endpoints';
import { AppError } from '../../lib/errors';
import { writeAudit } from '../audit/service';
import { findChannelByCode, findChannelById, listChannelRows, mapChannel, updateChannelRow } from './repo';

/** 渠道转 DTO */
export function toChannelDto(channel: Channel): ChannelDTO {
  return {
    id: channel.id,
    code: channel.code,
    name: channel.name,
    auth_type: channel.authType,
    base_url: channel.baseUrl,
    adapter_version: channel.adapterVersion,
    checkin_provider: channel.checkinProvider,
    priority: channel.priority,
    enabled: channel.enabled,
    default_concurrency: channel.defaultConcurrency,
    timeout_connect_ms: channel.timeoutConnectMs,
    timeout_idle_ms: channel.timeoutIdleMs,
    timeout_total_ms: channel.timeoutTotalMs,
    config: channel.config,
    endpoints_configured: configuredEndpoints(channel),
  };
}

/** 列出渠道 */
export async function listChannels(env: Env): Promise<ChannelDTO[]> {
  const rows = await listChannelRows(env.DB);
  return rows.map((row) => toChannelDto(mapChannel(row)));
}

/** 按 ID 获取渠道，不存在抛 4001 */
export async function getChannelOrThrow(env: Env, id: string): Promise<Channel> {
  const channel = await findChannelById(env.DB, id);
  if (!channel) {
    throw new AppError(4001, '渠道不存在');
  }
  return channel;
}

/** 按编码获取渠道，不存在抛 4001 */
export async function getChannelByCodeOrThrow(env: Env, code: string): Promise<Channel> {
  const channel = await findChannelByCode(env.DB, code);
  if (!channel) {
    throw new AppError(4001, '渠道不存在');
  }
  return channel;
}

/** 修改渠道配置并写审计 */
export async function patchChannel(
  env: Env,
  id: string,
  patch: {
    name?: string;
    base_url?: string;
    adapter_version?: string;
    checkin_provider?: 'trae' | 'workbuddy' | 'none';
    priority?: number;
    enabled?: boolean;
    default_concurrency?: number;
    timeout_connect_ms?: number;
    timeout_idle_ms?: number;
    timeout_total_ms?: number;
    config?: Record<string, unknown>;
  },
  actorId: string,
): Promise<ChannelDTO> {
  const before = await getChannelOrThrow(env, id);
  const mergedConfig = patch.config ? { ...before.config, ...patch.config } : undefined;
  await updateChannelRow(env.DB, id, {
    name: patch.name,
    baseUrl: patch.base_url,
    adapterVersion: patch.adapter_version,
    checkinProvider: patch.checkin_provider,
    priority: patch.priority,
    enabled: patch.enabled,
    defaultConcurrency: patch.default_concurrency,
    timeoutConnectMs: patch.timeout_connect_ms,
    timeoutIdleMs: patch.timeout_idle_ms,
    timeoutTotalMs: patch.timeout_total_ms,
    configJson: mergedConfig ? JSON.stringify(mergedConfig) : undefined,
    now: Date.now(),
  });
  const after = await getChannelOrThrow(env, id);
  await writeAudit(env.DB, {
    actorType: 'user',
    actorId,
    action: 'channel.update',
    targetType: 'channel',
    targetId: id,
    before: toChannelDto(before),
    after: toChannelDto(after),
  });
  return toChannelDto(after);
}
