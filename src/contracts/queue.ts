// 队列消息契约：消息体只携带 ID，绝不携带凭证

import type { RequestLogRecord } from './types';

/** 同步范围 */
export type SyncScope = 'onboard' | 'models' | 'credit' | 'all';

/** 同步队列消息 */
export interface SyncQueueMessage {
  type: 'sync';
  accountId: string;
  scope: SyncScope;
  attempt: number;
  jobId: string;
}

/** 签到队列消息 */
export interface CheckinQueueMessage {
  type: 'checkin';
  jobId: string;
  attempt: number;
}

/** 记账补偿队列消息 */
export interface AccountingQueueMessage {
  type: 'accounting';
  log: RequestLogRecord;
}

/** 归档队列消息 */
export interface ArchiveQueueMessage {
  type: 'archive';
  batchLimit: number;
}

/** 队列消息联合类型 */
export type RelayQueueMessage =
  | SyncQueueMessage
  | CheckinQueueMessage
  | AccountingQueueMessage
  | ArchiveQueueMessage;
