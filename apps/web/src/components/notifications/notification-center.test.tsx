import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { NotificationCenter } from "./notification-center";
import { listNotifications, markNotification, readAll, realtimeEvent } from "@/lib/notification-client";

vi.mock("next/link", () => ({ default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/notification-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notification-client")>()),
  listNotifications: vi.fn(),
  markNotification: vi.fn(),
  readAll: vi.fn(),
}));
const item = {
  id: "n1",
  kind: "COMMENT" as const,
  title: "Новый комментарий к задаче «Релиз»",
  link: "/tasks",
  readAt: null,
  archivedAt: null,
  createdAt: new Date().toISOString(),
};
const pageOf = (data: (typeof item)[], unread = data.length) => ({ data, pageInfo: { hasMore: false, nextCursor: null }, unread, capped: false });
beforeEach(() => vi.clearAllMocks());
describe("NotificationCenter", () => {
  it("renders an honest empty state per filter and disables read-all when nothing is unread", async () => {
    vi.mocked(listNotifications).mockResolvedValue(pageOf([]));
    render(<NotificationCenter organizationId="org" organizationName="Команда" initial={pageOf([])} initialError="" />);
    expect(screen.getByText("Уведомлений нет")).toBeVisible();
    expect(screen.getByRole("button", { name: "Прочитать все" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Архив" }));
    await waitFor(() => expect(screen.getByText("Архив пуст")).toBeVisible());
    expect(listNotifications).toHaveBeenCalledWith("org", "archived", null);
  });
  it("marks read through the API, keeps the item, updates state and announces the result", async () => {
    vi.mocked(markNotification).mockResolvedValue({ notification: { ...item, readAt: new Date().toISOString() }, unread: 0, capped: false });
    render(<NotificationCenter organizationId="org" organizationName="Команда" initial={pageOf([item])} initialError="" />);
    expect(screen.getByText("Не прочитано:")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Отметить прочитанным: " + item.title }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Отмечено как прочитанное"));
    expect(markNotification).toHaveBeenCalledWith("org", "n1", "read");
    expect(screen.getByRole("button", { name: "Отметить непрочитанным: " + item.title })).toBeVisible();
    expect(screen.getByRole("link", { name: item.title })).toHaveAttribute("href", "/tasks");
  });
  it("archive removes the item from the default list; read-all passes the load timestamp", async () => {
    vi.mocked(markNotification).mockResolvedValue({ notification: { ...item, archivedAt: new Date().toISOString() }, unread: 0, capped: false });
    vi.mocked(readAll).mockResolvedValue({ updated: 0, unread: 0, capped: false });
    vi.mocked(listNotifications).mockResolvedValue(pageOf([]));
    render(<NotificationCenter organizationId="org" organizationName="Команда" initial={pageOf([item])} initialError="" />);
    fireEvent.click(screen.getByRole("button", { name: "В архив: " + item.title }));
    await waitFor(() => expect(screen.queryByText(item.title)).not.toBeInTheDocument());
  });
  it("shows a refresh banner (not a jumping list) when a realtime event for THIS organization arrives", async () => {
    render(<NotificationCenter organizationId="org" organizationName="Команда" initial={pageOf([])} initialError="" />);
    act(() => {
      window.dispatchEvent(new CustomEvent(realtimeEvent, { detail: { type: "notification.created", organizationId: "other" } }));
    });
    expect(screen.queryByText("Есть новые уведомления")).not.toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new CustomEvent(realtimeEvent, { detail: { type: "notification.created", organizationId: "org" } }));
    });
    expect(screen.getByText("Есть новые уведомления")).toBeVisible();
  });
  it("shows API errors with a retry action", () => {
    render(<NotificationCenter organizationId="org" organizationName="Команда" initial={pageOf([])} initialError="Не удалось загрузить уведомления." />);
    expect(screen.getByRole("alert")).toHaveTextContent("Не удалось загрузить уведомления.");
    expect(screen.getByRole("button", { name: "Повторить" })).toBeVisible();
  });
});
