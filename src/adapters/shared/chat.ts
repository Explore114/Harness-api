// 对话请求/响应归一化：字段裁剪与 OpenAI 兼容解析

import type {
  ChatMessage,
  ModelCapabilities,
  NormalizedChatRequest,
  NormalizedChatResponse,
  NormalizedUsage,
} from '../../contracts/types';
import { readNumber, readString, truncate } from '../../lib/http';
import { ulid } from '../../lib/ulid';
import { AdapterParseError } from '../errors';

/** 按字符数估算 token（4 字符 ≈ 1 token） */
export function estimateTokens(chars: number): number {
  return Math.max(1, Math.ceil(chars / 4));
}

/** 消息转上游格式（剔除 undefined 字段） */
function toWireMessage(message: ChatMessage): Record<string, unknown> {
  const wire: Record<string, unknown> = { role: message.role, content: message.content };
  if (message.name) {
    wire.name = message.name;
  }
  if (message.toolCallId) {
    wire.tool_call_id = message.toolCallId;
  }
  return wire;
}

/** 构造上游请求体：只透传能力支持的字段，禁止原样塞入 */
export function mapChatBody(
  request: NormalizedChatRequest,
  capabilities: ModelCapabilities,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: request.model,
    messages: request.messages.map(toWireMessage),
    stream: request.stream,
  };
  if (request.maxTokens !== undefined) {
    body.max_tokens = request.maxTokens;
  }
  if (request.temperature !== undefined) {
    body.temperature = request.temperature;
  }
  if (request.topP !== undefined) {
    body.top_p = request.topP;
  }
  if (request.stop && request.stop.length > 0) {
    body.stop = request.stop;
  }
  if (capabilities.tools && request.tools && request.tools.length > 0) {
    body.tools = request.tools;
    if (request.extra.tool_choice !== undefined) {
      body.tool_choice = request.extra.tool_choice;
    }
  }
  return body;
}

/** 提取消息内容文本（支持字符串或 text 片段数组） */
function extractContent(message: unknown): string {
  if (typeof message !== 'object' || message === null) {
    return '';
  }
  const content = (message as Record<string, unknown>).content;
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'object' && part !== null) {
          const text = (part as Record<string, unknown>).text;
          return typeof text === 'string' ? text : '';
        }
        return '';
      })
      .join('');
  }
  return '';
}

/** 解析 usage，缺失时按字符数估算并标记 estimated */
function parseUsage(payload: Record<string, unknown>, promptChars: number, contentChars: number): NormalizedUsage {
  const usage = payload.usage;
  const promptTokens = readNumber(usage, 'prompt_tokens');
  const completionTokens = readNumber(usage, 'completion_tokens');
  const totalTokens = readNumber(usage, 'total_tokens');
  if (promptTokens !== null && completionTokens !== null) {
    return {
      promptTokens,
      completionTokens,
      totalTokens: totalTokens ?? promptTokens + completionTokens,
      estimated: false,
    };
  }
  const estimatedPrompt = estimateTokens(promptChars);
  const estimatedCompletion = estimateTokens(contentChars);
  return {
    promptTokens: estimatedPrompt,
    completionTokens: estimatedCompletion,
    totalTokens: estimatedPrompt + estimatedCompletion,
    estimated: true,
  };
}

/** 解析非流式对话响应 */
export function parseChatCompletion(
  text: string,
  fallbackModel: string,
  promptChars: number,
): NormalizedChatResponse {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    throw new AdapterParseError('对话响应不是合法 JSON', truncate(text, 512));
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new AdapterParseError('对话响应结构非法', truncate(text, 512));
  }
  const payload = parsed as Record<string, unknown>;
  const choices = payload.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    // 上游 200 但业务失败时禁止当作成功
    const errorMessage = readString(payload, 'message') ?? readString(payload, 'error');
    if (errorMessage) {
      throw new AdapterParseError(`上游业务失败：${truncate(errorMessage, 128)}`, truncate(text, 512));
    }
    throw new AdapterParseError('对话响应缺少 choices', truncate(text, 512));
  }
  const first = choices[0];
  const firstObject = typeof first === 'object' && first !== null ? (first as Record<string, unknown>) : {};
  const content = extractContent(firstObject.message);
  const finishReason = readString(firstObject, 'finish_reason');
  return {
    id: readString(payload, 'id') ?? ulid(),
    model: readString(payload, 'model') ?? fallbackModel,
    content,
    usage: parseUsage(payload, promptChars, content.length),
    finishReason,
    raw: parsed,
  };
}
