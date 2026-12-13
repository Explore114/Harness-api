// 结构化 JSON 日志（字段固定：ts/level/module/action/trace_id/result/error_code）

type LogLevel = 'info' | 'warn' | 'error';

/** 输出固定结构的 JSON 日志，禁止传入任何凭证字段 */
export function logEvent(
  level: LogLevel,
  module: string,
  action: string,
  fields: Record<string, unknown> = {},
): void {
  const record: Record<string, unknown> = {
    ts: Date.now(),
    level,
    module,
    action,
    ...fields,
  };
  const line = JSON.stringify(record);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}
