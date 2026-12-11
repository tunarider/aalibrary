import { ko, type MessageKey } from "./ko";

export type { MessageKey };

/** 키의 문구를 돌려주고 "{name}" 자리를 values로 채운다. 없는 키는 키 그대로. */
export function t(key: MessageKey, values?: Record<string, string | number>): string {
  const text: string | undefined = ko[key];
  if (text === undefined) return key;
  if (!values) return text;
  return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in values ? String(values[name]) : m));
}
