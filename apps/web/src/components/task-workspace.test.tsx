import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { TaskWorkspace } from "./task-workspace";
import { taskRequest } from "@/lib/task-client";
import type { TaskEngineItem } from "@taskflow/shared";
vi.mock("@/lib/task-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/task-client")>()),
  taskRequest: vi.fn(),
}));
const org = {
  id: "member",
  role: "OWNER",
  organization: { id: "org", name: "Пространство" },
};
const empty = { data: [], pageInfo: { nextCursor: null, hasMore: false } };
const row: TaskEngineItem = {
  id: "task",
  organizationId: "org",
  projectId: null,
  createdById: "member",
  title: "Проверить выпуск",
  description: null,
  status: "TODO",
  priority: "HIGH",
  dueAt: null,
  completedAt: null,
  version: 1,
  createdAt: "2026-12-02T00:00:00Z",
  updatedAt: "2026-12-02T00:00:00Z",
  tags: [],
  counts: { subtasks: 0, comments: 0 },
};
beforeEach(() => vi.clearAllMocks());
describe("TaskWorkspace", () => {
  it("renders honest empty state and focuses real create input", () => {
    render(
      <TaskWorkspace organizations={[org]} initial={empty} initialError="" />,
    );
    expect(screen.getByText("Пока ни одной задачи")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Начать с первой задачи" }),
    );
    expect(
      screen.getByRole("textbox", { name: "Название новой задачи" }),
    ).toHaveFocus();
  });
  it("GUEST sees real records but no create controls and completion is disabled", () => {
    render(
      <TaskWorkspace
        organizations={[{ ...org, role: "GUEST" }]}
        initial={{ ...empty, data: [row] }}
        initialError=""
      />,
    );
    expect(
      screen.queryByRole("form", { name: "Быстрое создание задачи" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Завершить: Проверить выпуск" }),
    ).toBeDisabled();
  });
  it("failed optimistic completion rolls back and announces error", async () => {
    vi.mocked(taskRequest).mockRejectedValueOnce(new Error("Нет связи"));
    render(
      <TaskWorkspace
        organizations={[org]}
        initial={{ ...empty, data: [row] }}
        initialError=""
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Завершить: Проверить выпуск" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("Нет связи"),
    );
    expect(
      screen.getByRole("button", { name: "Завершить: Проверить выпуск" }),
    ).toBeEnabled();
  });
  it("search and filters issue bounded API queries, not local fake filtering", async () => {
    vi.mocked(taskRequest).mockResolvedValue(empty);
    render(
      <TaskWorkspace organizations={[org]} initial={empty} initialError="" />,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Поиск задач" }), {
      target: { value: "Обзор" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Найти" }));
    await waitFor(() =>
      expect(taskRequest).toHaveBeenCalledWith(
        "org",
        expect.stringContaining("q="),
      ),
    );
  });
  it("initial error offers retry and does not invent records", async () => {
    vi.mocked(taskRequest).mockResolvedValue(empty);
    render(
      <TaskWorkspace
        organizations={[org]}
        initial={empty}
        initialError="Недоступно"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Повторить загрузку" }));
    await waitFor(() =>
      expect(screen.queryByRole("alert")).not.toBeInTheDocument(),
    );
  });
  it("missing membership is an explicit unavailable state", () => {
    render(
      <TaskWorkspace organizations={[]} initial={empty} initialError="" />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Нет активной организации",
    );
    expect(taskRequest).not.toHaveBeenCalled();
  });
});
