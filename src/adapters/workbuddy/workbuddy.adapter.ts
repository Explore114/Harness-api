// WorkBuddy 签到 provider：仅实现签到与签到状态，不参与模型路由

import type { CheckinProviderAdapter, Credential } from '../../contracts/adapter';
import type { Channel, CheckinResult } from '../../contracts/types';
import { performCheckin, performCheckinStatus } from '../shared/checkin';

/** WorkBuddy 签到 provider（使用 checkin_base_url + checkinPath） */
export class WorkBuddyCheckinAdapter implements CheckinProviderAdapter {
  readonly provider = 'workbuddy' as const;

  private readonly channel: Channel;

  constructor(channel: Channel) {
    this.channel = channel;
  }

  /** 执行签到 */
  async checkin(cred: Credential, signal?: AbortSignal): Promise<CheckinResult> {
    const execution = await performCheckin(this.channel, cred, signal);
    return execution.result;
  }

  /** 查询今日是否已签到 */
  async checkinStatus(
    cred: Credential,
    signal?: AbortSignal,
  ): Promise<{ checkedIn: boolean; lastCheckinAt?: number; reward?: number }> {
    return performCheckinStatus(this.channel, cred, signal);
  }
}
