// Trae 渠道适配器（端点与字段映射全部由渠道配置注入）

import type { CheckinProviderAdapter } from '../../contracts/adapter';
import { ConfigurableAdapter } from '../shared/base.adapter';

/** Trae 适配器：模型/积分/对话/签到 */
export class TraeAdapter extends ConfigurableAdapter implements CheckinProviderAdapter {
  readonly channelCode = 'trae' as const;

  readonly provider = 'trae' as const;
}
