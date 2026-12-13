// 账号状态机（纯函数，可穷举单测）：非法转移抛错

import type { AccountStatus } from '../../contracts/types';

/** 状态机事件 */
export type AccountEvent =
  | 'verify_ok'
  | 'verify_fail'
  | 'rate_limited'
  | 'cooldown_end'
  | 'fail_threshold'
  | 'manual_disable'
  | 'manual_enable';

/** 状态转移结果 */
export interface StateTransition {
  next: AccountStatus;
  reason: string;
}

/** 状态转移表 */
const TRANSITIONS: Record<AccountStatus, Partial<Record<AccountEvent, StateTransition>>> = {
  pending: {
    verify_ok: { next: 'active', reason: '自检通过' },
    verify_fail: { next: 'invalid', reason: '自检失败' },
    manual_disable: { next: 'disabled', reason: '人工禁用' },
  },
  active: {
    verify_ok: { next: 'active', reason: '重新校验通过' },
    verify_fail: { next: 'invalid', reason: '凭证校验失败' },
    rate_limited: { next: 'limited', reason: '上游限流或积分不足' },
    fail_threshold: { next: 'cooldown', reason: '连续失败达阈值' },
    manual_disable: { next: 'disabled', reason: '人工禁用' },
  },
  limited: {
    verify_ok: { next: 'active', reason: '重新校验通过' },
    verify_fail: { next: 'invalid', reason: '凭证校验失败' },
    rate_limited: { next: 'limited', reason: '上游持续限流' },
    cooldown_end: { next: 'active', reason: '冷却结束且积分恢复' },
    fail_threshold: { next: 'cooldown', reason: '连续失败达阈值' },
    manual_disable: { next: 'disabled', reason: '人工禁用' },
  },
  cooldown: {
    verify_ok: { next: 'active', reason: '重新校验通过' },
    verify_fail: { next: 'invalid', reason: '凭证校验失败' },
    cooldown_end: { next: 'active', reason: '冷却结束' },
    manual_disable: { next: 'disabled', reason: '人工禁用' },
  },
  invalid: {
    verify_ok: { next: 'active', reason: '重新校验通过' },
    verify_fail: { next: 'invalid', reason: '凭证仍然无效' },
    manual_disable: { next: 'disabled', reason: '人工禁用' },
  },
  disabled: {
    manual_enable: { next: 'pending', reason: '人工启用，等待自检' },
  },
};

/** 执行状态转移；非法组合抛错 */
export function transfer(current: AccountStatus, event: AccountEvent): StateTransition {
  const target = TRANSITIONS[current][event];
  if (!target) {
    throw new Error(`非法状态转移：${current} -> ${event}`);
  }
  return target;
}

/** 判断状态是否允许参与路由（硬过滤只接受 active） */
export function isRoutable(status: AccountStatus): boolean {
  return status === 'active';
}

/** 所有状态（供单测穷举） */
export const ALL_STATES: AccountStatus[] = ['pending', 'active', 'limited', 'cooldown', 'invalid', 'disabled'];

/** 所有事件（供单测穷举） */
export const ALL_EVENTS: AccountEvent[] = [
  'verify_ok',
  'verify_fail',
  'rate_limited',
  'cooldown_end',
  'fail_threshold',
  'manual_disable',
  'manual_enable',
];
