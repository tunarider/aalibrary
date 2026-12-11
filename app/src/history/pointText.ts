import type { PointInfo } from "../api";
import { t } from "../i18n";

const dateTime = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" });
const timeOnly = new Intl.DateTimeFormat("ko-KR", { timeStyle: "short" });

const sameDay = (a: Date, b: Date): boolean =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** 저장 지점의 날짜와 시각. `now`(ms)와 같은 날이면 시각만 */
export function pointWhen(time: number, now: number): string {
  const at = new Date(time * 1000);
  return sameDay(at, new Date(now)) ? timeOnly.format(at) : dateTime.format(at);
}

/** 저장 지점의 날짜와 시각 전부 */
export function pointWhenFull(time: number): string {
  return dateTime.format(new Date(time * 1000));
}

/** 저장 지점의 글. 만든 지점은 "저장소를 만듦"(만들 때의 글은 보이지 않는다) */
export function pointMessage(p: Pick<PointInfo, "first" | "message">): string {
  return p.first ? t("history.first") : p.message.trim();
}

/** 탭 이름: 저장 지점의 글, 없으면 날짜와 시각 */
export function pointTitle(p: Pick<PointInfo, "first" | "message" | "time">): string {
  return pointMessage(p) || pointWhenFull(p.time);
}
