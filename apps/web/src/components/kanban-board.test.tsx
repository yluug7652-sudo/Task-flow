import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { KanbanBoard, keyboardPlacement } from "./kanban-board";
import {
  previewMove,
  type BoardTask,
  type ColumnItem,
} from "@/lib/project-client";
const columns: ColumnItem[] = [
  { id: "a", name: "К выполнению", status: "TODO", position: "0" },
  { id: "b", name: "Готово", status: "DONE", position: "1" },
];
const task = (id: string, columnId = "a"): BoardTask => ({
  id,
  columnId,
  position: "0",
  projectId: "p",
  organizationId: "o",
  createdById: "m",
  title: id,
  description: null,
  status: "TODO",
  priority: "NONE",
  dueAt: null,
  completedAt: null,
  version: 1,
  createdAt: "2026-12-02T00:00:00Z",
  updatedAt: "2026-12-02T00:00:00Z",
  tags: [],
  counts: { subtasks: 0, comments: 0 },
});
const tasks = [task("First"), task("Second"), task("Third", "b")];
describe("accessible Kanban and optimistic placement", () => {
  it("moves across columns and clamps keyboard boundaries", () => {
    const p = { taskId: "First", columnId: "a", beforeTaskId: null };
    expect(keyboardPlacement(p, "ArrowRight", columns, tasks).columnId).toBe(
      "b",
    );
    expect(keyboardPlacement(p, "ArrowLeft", columns, tasks).columnId).toBe(
      "a",
    );
    expect(keyboardPlacement(p, "ArrowUp", columns, tasks).beforeTaskId).toBe(
      "Second",
    );
  });
  it("moves before another card without mutating input", () => {
    const next = previewMove(tasks, "Third", "a", "Second", "TODO");
    expect(next.map((t) => t.id)).toEqual(["First", "Third", "Second"]);
    expect(tasks[2]?.columnId).toBe("b");
    expect(next[1]?.columnId).toBe("a");
  });
  it("append changes the mapped status and preserves every record", () => {
    const next = previewMove(tasks, "First", "b", null, "DONE");
    expect(next.at(-1)?.id).toBe("First");
    expect(next.at(-1)?.status).toBe("DONE");
    expect(new Set(next.map((t) => t.id)).size).toBe(tasks.length);
  });
  it("keyboard pickup, announce, cancel never commits", () => {
    const move = vi.fn();
    render(
      <KanbanBoard
        columns={columns}
        tasks={tasks}
        disabled={false}
        busy={false}
        onMove={move}
        onOpen={vi.fn()}
      />,
    );
    const handle = screen.getByRole("button", { name: "Перетащить: First" });
    fireEvent.keyDown(handle, { key: " " });
    expect(handle).toHaveAttribute("aria-pressed", "true");
    fireEvent.keyDown(handle, { key: "Escape" });
    expect(handle).toHaveAttribute("aria-pressed", "false");
    expect(move).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("отменено");
  });
  it("viewer cannot drag but can open a real task", () => {
    const open = vi.fn();
    render(
      <KanbanBoard
        columns={columns}
        tasks={[tasks[0]!]}
        disabled
        busy={false}
        onMove={vi.fn()}
        onOpen={open}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Перетащить: First" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Открыть задачу: First" }),
    );
    expect(open).toHaveBeenCalledWith(tasks[0]);
  });
});
