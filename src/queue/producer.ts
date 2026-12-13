// 队列投递封装：绑定缺失时降级为日志告警（本地测试未绑定队列不影响主流程）

import type { Env } from '../config/env';
import type {
  AccountingQueueMessage,
  ArchiveQueueMessage,
  CheckinQueueMessage,
  SyncQueueMessage,
} from '../contracts/queue';
import { logEvent } from '../lib/logger';

/** 投递同步任务 */
export async function enqueueSync(env: Env, message: SyncQueueMessage, delaySeconds = 0): Promise<void> {
  if (!env.QUEUE_SYNC) {
    logEvent('warn', 'queue', 'sync_producer_missing', { account_id: message.accountId });
    return;
  }
  try {
    await env.QUEUE_SYNC.send(message, { delaySeconds });
  } catch (err) {
    logEvent('error', 'queue', 'sync_send_failed', {
      account_id: message.accountId,
      error: err instanceof Error ? err.message : 'unknown',
    });
  }
}

/** 投递签到任务 */
export async function enqueueCheckin(env: Env, message: CheckinQueueMessage, delaySeconds = 0): Promise<void> {
  if (!env.QUEUE_CHECKIN) {
    logEvent('warn', 'queue', 'checkin_producer_missing', { job_id: message.jobId });
    return;
  }
  try {
    await env.QUEUE_CHECKIN.send(message, { delaySeconds });
  } catch (err) {
    logEvent('error', 'queue', 'checkin_send_failed', {
      job_id: message.jobId,
      error: err instanceof Error ? err.message : 'unknown',
    });
  }
}

/** 投递记账补偿任务 */
export async function enqueueAccounting(env: Env, message: AccountingQueueMessage): Promise<void> {
  if (!env.QUEUE_ACCOUNTING) {
    logEvent('warn', 'queue', 'accounting_producer_missing', { log_id: message.log.id });
    return;
  }
  try {
    await env.QUEUE_ACCOUNTING.send(message);
  } catch (err) {
    logEvent('error', 'queue', 'accounting_send_failed', {
      log_id: message.log.id,
      error: err instanceof Error ? err.message : 'unknown',
    });
  }
}

/** 投递归档任务 */
export async function enqueueArchive(env: Env, message: ArchiveQueueMessage, delaySeconds = 0): Promise<void> {
  if (!env.QUEUE_ARCHIVE) {
    logEvent('warn', 'queue', 'archive_producer_missing', {});
    return;
  }
  try {
    await env.QUEUE_ARCHIVE.send(message, { delaySeconds });
  } catch (err) {
    logEvent('error', 'queue', 'archive_send_failed', {
      error: err instanceof Error ? err.message : 'unknown',
    });
  }
}
