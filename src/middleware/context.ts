// Hono 应用上下文类型（trace / 会话用户 / API Key）

import type { ApiKeyPrincipal, SessionUser } from '../contracts/api';

/** 应用上下文变量 */
export interface AppContext {
  Variables: {
    traceId: string;
    user: SessionUser | null;
    apiKey: ApiKeyPrincipal | null;
  };
}
