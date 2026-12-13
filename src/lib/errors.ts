// 业务错误码与统一异常（错误码与 PRD 10.1 完全一致）

/** 错误码定义 */
export interface ErrorSpec {
  httpStatus: number;
  message: string;
}

/** PRD 10.1 错误码目录 */
export const ERROR_CATALOG: Record<number, ErrorSpec> = {
  0: { httpStatus: 200, message: 'ok' },
  1001: { httpStatus: 401, message: '未提供凭证' },
  1002: { httpStatus: 401, message: '凭证无效或身份未获准入' },
  1003: { httpStatus: 403, message: '无权访问该资源' },
  1004: { httpStatus: 429, message: '请求过于频繁或配额超限' },
  1005: { httpStatus: 403, message: '角色权限不足' },
  1006: { httpStatus: 401, message: '登录失败，请重试' },
  1007: { httpStatus: 400, message: '登录已失效，请重新登录' },
  1008: { httpStatus: 502, message: '认证服务暂不可用，请稍后重试' },
  2001: { httpStatus: 403, message: '渠道已禁用' },
  2002: { httpStatus: 503, message: '无可用上游账号' },
  2003: { httpStatus: 400, message: '模型不可用或能力不支持' },
  2004: { httpStatus: 429, message: '上游账号积分不足' },
  2005: { httpStatus: 503, message: '账号凭证失效' },
  3001: { httpStatus: 504, message: '上游超时' },
  3002: { httpStatus: 429, message: '上游限流' },
  3003: { httpStatus: 502, message: '上游服务异常' },
  3004: { httpStatus: 502, message: '上游协议变更或解析失败' },
  3005: { httpStatus: 502, message: '流式响应中断' },
  4001: { httpStatus: 400, message: '请求参数非法' },
  4002: { httpStatus: 413, message: '请求体或上下文超限' },
  5001: { httpStatus: 500, message: '平台内部错误' },
  5002: { httpStatus: 500, message: '数据库不可用' },
};

/** 业务异常：中间件统一捕获并转为响应 */
export class AppError extends Error {
  readonly code: number;
  readonly httpStatus: number;
  readonly headers: Record<string, string>;
  readonly details: unknown;

  constructor(
    code: number,
    message?: string,
    options: { headers?: Record<string, string>; details?: unknown; httpStatus?: number } = {},
  ) {
    const spec = ERROR_CATALOG[code] ?? ERROR_CATALOG[5001];
    super(message ?? spec.message);
    this.name = 'AppError';
    this.code = code;
    this.httpStatus = options.httpStatus ?? spec.httpStatus;
    this.headers = options.headers ?? {};
    this.details = options.details ?? null;
  }
}

/** 判断是否为业务异常 */
export function isAppError(err: unknown): err is AppError {
  return err instanceof AppError;
}
