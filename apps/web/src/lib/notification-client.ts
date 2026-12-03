import type { NotificationItem, NotificationPreferences } from "@taskflow/shared";
import { orgPath, teamRequest, type Page } from "./team-client";
export type { NotificationItem, NotificationPreferences };
export type NotificationPage = Page<NotificationItem> & { unread: number; capped: boolean };
export const kindLabels: Record<string, string> = {
  ASSIGNMENT: "Назначение",
  COMMENT: "Комментарий",
  REMINDER: "Напоминание",
  INVITATION: "Приглашение",
  SYSTEM: "Команда и доступ",
};
export const filterLabels = { all: "Все", unread: "Непрочитанные", archived: "Архив" } as const;
export type NotificationFilter = keyof typeof filterLabels;
export function listNotifications(org: string, filter: NotificationFilter, cursor?: string | null) {
  const params = new URLSearchParams({ filter, limit: "20" });
  if (cursor) params.set("cursor", cursor);
  return teamRequest<NotificationPage>(orgPath(org, "/notifications?" + params));
}
export function markNotification(org: string, id: string, op: "read" | "unread" | "archive" | "restore") {
  return teamRequest<{ notification: NotificationItem; unread: number; capped: boolean }>(
    orgPath(org, `/notifications/${encodeURIComponent(id)}/${op}`),
    "POST",
    {},
  );
}
export function readAll(org: string, before: string) {
  return teamRequest<{ updated: number; unread: number; capped: boolean }>(orgPath(org, "/notifications/read-all"), "POST", { before });
}
export function unreadCount(org: string) {
  return teamRequest<{ unread: number; capped: boolean }>(orgPath(org, "/notifications/unread-count"));
}
/** Shared browser event bus so the bell and the center react to one SSE connection. */
export const realtimeEvent = "taskflow:realtime";
/** Local (same tab) change of read/archive state → the bell re-fetches its count immediately. */
export const localChangeEvent = "taskflow:notifications-changed";
export function announceLocalChange() {
  window.dispatchEvent(new Event(localChangeEvent));
}
export type RealtimeDetail = { type: string; organizationId: string; notificationId?: string };
export function relativeTime(value: string) {
  const diff = Date.now() - Date.parse(value);
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return "только что";
  if (minutes < 60) return `${minutes} мин назад`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} ч назад`;
  return new Date(value).toLocaleString("ru-RU", { dateStyle: "medium", timeStyle: "short" });
}
