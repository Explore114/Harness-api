// 适配器注册表：按渠道编码返回实例；Mock 通过渠道配置 mock=true 启用

import type { CheckinProviderAdapter, UpstreamAdapter } from '../contracts/adapter';
import type { Channel } from '../contracts/types';
import { AdapterNotConfigured } from './errors';
import { CodeBuddyAdapter } from './codebuddy/codebuddy.adapter';
import { MockAdapter } from './mock/mock.adapter';
import { TraeAdapter } from './trae/trae.adapter';
import { WorkBuddyCheckinAdapter } from './workbuddy/workbuddy.adapter';

/** 是否启用 Mock 适配器（离线开发/测试） */
function useMock(channel: Channel): boolean {
  return channel.config.mock === true;
}

/** 获取渠道适配器 */
export function getAdapter(channel: Channel): UpstreamAdapter {
  if (useMock(channel)) {
    return new MockAdapter(channel);
  }
  switch (channel.code) {
    case 'trae':
      return new TraeAdapter(channel);
    case 'codebuddy':
      return new CodeBuddyAdapter(channel);
    default:
      throw new AdapterNotConfigured('channel.code');
  }
}

/** 获取签到 provider（none 返回 null，不发起任何网络请求） */
export function getCheckinProvider(channel: Channel): CheckinProviderAdapter | null {
  if (channel.checkinProvider === 'none') {
    return null;
  }
  if (useMock(channel)) {
    return new MockAdapter(channel);
  }
  if (channel.checkinProvider === 'trae') {
    return channel.code === 'codebuddy' ? new CodeBuddyAdapter(channel) : new TraeAdapter(channel);
  }
  return new WorkBuddyCheckinAdapter(channel);
}
