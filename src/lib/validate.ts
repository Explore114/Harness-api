// zod 校验中间件封装：校验失败统一抛 4001（附字段级错误）

import { zValidator } from '@hono/zod-validator';
import type { ZodTypeAny } from 'zod';
import { AppError } from './errors';

type ValidationTarget = 'json' | 'query' | 'param';

/** 构造指定目标位置的校验中间件 */
export function validate<T extends ZodTypeAny>(target: ValidationTarget, schema: T) {
  return zValidator(target, schema, (result) => {
    if (!result.success) {
      throw new AppError(4001, '请求参数非法', {
        details: result.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
    }
  });
}

/** JSON 请求体校验 */
export function jsonBody<T extends ZodTypeAny>(schema: T) {
  return validate('json', schema);
}

/** 查询参数校验 */
export function queryParams<T extends ZodTypeAny>(schema: T) {
  return validate('query', schema);
}
