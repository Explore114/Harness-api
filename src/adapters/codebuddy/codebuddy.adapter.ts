// CodeBuddy 渠道适配器（签到默认映射至 WorkBuddy，可配置独立签到凭证）

import type { CheckinProviderAdapter } from '../../contracts/adapter';
import { ConfigurableAdapter } from '../shared/base.adapter';

/** CodeBuddy 适配器：模型/积分/对话；签到由 WorkBuddy provider 承担 */
export class CodeBuddyAdapter extends ConfigurableAdapter implements CheckinProviderAdapter {
  readonly channelCode = 'codebuddy' as const;

  readonly provider = 'trae' as const;
}
