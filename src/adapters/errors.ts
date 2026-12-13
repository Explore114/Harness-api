// 上游错误类型：统一映射到 PRD 10.1 业务码，供适配器与转发层使用

/** 适配器错误基类（实现 contracts/adapter 的 UpstreamError） */
export class AdapterError extends Error {
  readonly code: string;
  readonly httpStatus?: number;
  readonly retryable: boolean;
  readonly rawExcerpt?: string;

  constructor(
    message: string,
    options: { code: string; retryable: boolean; httpStatus?: number; rawExcerpt?: string },
  ) {
    super(message);
    this.name = 'AdapterError';
    this.code = options.code;
    this.retryable = options.retryable;
    this.httpStatus = options.httpStatus;
    this.rawExcerpt = options.rawExcerpt;
  }
}

/** 适配器未配置（缺少必需端点，3004，不发起网络请求） */
export class AdapterNotConfigured extends AdapterError {
  constructor(field: string) {
    super(`上游端点未配置：${field}`, { code: '3004', retryable: false });
    this.name = 'AdapterNotConfigured';
  }
}

/** 响应解析失败（3004，视为协议变更） */
export class AdapterParseError extends AdapterError {
  constructor(message: string, rawExcerpt?: string) {
    super(message, { code: '3004', retryable: false, rawExcerpt });
    this.name = 'AdapterParseError';
  }
}

/** 上游凭证失效（401/403，2005，不重试同一账号） */
export class UpstreamAuthError extends AdapterError {
  constructor(message: string, httpStatus: number) {
    super(message, { code: '2005', retryable: false, httpStatus });
    this.name = 'UpstreamAuthError';
  }
}

/** 上游限流（429，3002，可重试且需冷却） */
export class UpstreamRateLimited extends AdapterError {
  readonly retryAfterMs: number;

  constructor(message: string, retryAfterMs: number) {
    super(message, { code: '3002', retryable: true, httpStatus: 429 });
    this.name = 'UpstreamRateLimited';
    this.retryAfterMs = retryAfterMs;
  }
}

/** 上游超时（3001，可重试） */
export class UpstreamTimeoutError extends AdapterError {
  constructor(message = '上游请求超时') {
    super(message, { code: '3001', retryable: true, httpStatus: 504 });
    this.name = 'UpstreamTimeoutError';
  }
}

/** 上游 5xx（3003，可重试） */
export class UpstreamServerError extends AdapterError {
  constructor(message: string, httpStatus: number, rawExcerpt?: string) {
    super(message, { code: '3003', retryable: true, httpStatus, rawExcerpt });
    this.name = 'UpstreamServerError';
  }
}

/** 上游请求参数错误（4xx，不重试） */
export class UpstreamBadRequest extends AdapterError {
  constructor(message: string, httpStatus: number, rawExcerpt?: string) {
    super(message, { code: '4001', retryable: false, httpStatus, rawExcerpt });
    this.name = 'UpstreamBadRequest';
  }
}

/** 上游模型不可用（404，2003，不重试） */
export class UpstreamModelUnavailable extends AdapterError {
  constructor(message: string) {
    super(message, { code: '2003', retryable: false, httpStatus: 404 });
    this.name = 'UpstreamModelUnavailable';
  }
}

/** 判断是否为适配器错误 */
export function isAdapterError(err: unknown): err is AdapterError {
  return err instanceof AdapterError;
}

/** 解析 Retry-After（秒或 HTTP 日期），返回毫秒 */
export function parseRetryAfter(header: string | null): number {
  if (!header) {
    return 60_000;
  }
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.floor(seconds * 1000);
  }
  const date = Date.parse(header);
  if (!Number.isNaN(date)) {
    return Math.max(0, date - Date.now());
  }
  return 60_000;
}

/** 按上游 HTTP 状态码映射错误 */
export function mapStatusToError(status: number, excerpt: string, retryAfterHeader?: string | null): AdapterError {
  if (status === 401 || status === 403) {
    return new UpstreamAuthError('上游凭证失效', status);
  }
  if (status === 429) {
    return new UpstreamRateLimited('上游限流', parseRetryAfter(retryAfterHeader ?? null));
  }
  if (status === 404) {
    return new UpstreamModelUnavailable('上游资源不存在');
  }
  if (status >= 500) {
    return new UpstreamServerError(`上游服务异常（${status}）`, status, excerpt);
  }
  return new UpstreamBadRequest(`上游请求被拒绝（${status}）`, status, excerpt);
}
