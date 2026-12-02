"use client";
import { useRef, useState } from "react";
import { GripVertical, CalendarDays, CheckCircle2 } from "lucide-react";
import { Button, Badge } from "@/components/ui/primitives";
import { type ColumnItem, type BoardTask } from "@/lib/project-client";
import { taskDate, taskPriorityLabels } from "@/lib/task-client";
type Placement = {
  taskId: string;
  columnId: string;
  beforeTaskId: string | null;
  pointer?: { x: number; y: number };
};
export function keyboardPlacement(
  current: Placement,
  key: string,
  columns: ColumnItem[],
  tasks: BoardTask[],
): Placement {
  const index = columns.findIndex((c) => c.id === current.columnId);
  if (key === "ArrowLeft" || key === "ArrowRight") {
    const next =
      columns[
        Math.max(
          0,
          Math.min(columns.length - 1, index + (key === "ArrowRight" ? 1 : -1)),
        )
      ];
    return {
      ...current,
      columnId: next?.id ?? current.columnId,
      beforeTaskId: null,
    };
  }
  const items = tasks.filter(
    (t) => t.columnId === current.columnId && t.id !== current.taskId,
  );
  const position = current.beforeTaskId
    ? items.findIndex((t) => t.id === current.beforeTaskId)
    : items.length;
  const next = Math.max(
    0,
    Math.min(items.length, position + (key === "ArrowDown" ? 1 : -1)),
  );
  return { ...current, beforeTaskId: items[next]?.id ?? null };
}
export function KanbanBoard({
  columns,
  tasks,
  disabled,
  busy,
  onMove,
  onOpen,
}: {
  columns: ColumnItem[];
  tasks: BoardTask[];
  disabled: boolean;
  busy: boolean;
  onMove: (
    taskId: string,
    columnId: string,
    beforeTaskId: string | null,
  ) => Promise<void>;
  onOpen: (task: BoardTask) => void;
}) {
  const [drag, setDrag] = useState<Placement | null>(null),
    [announcement, setAnnouncement] = useState("");
  const root = useRef<HTMLDivElement>(null),
    pointer = useRef<{
      x: number;
      y: number;
      taskId: string;
      dragged: boolean;
      target: Placement | null;
    } | null>(null);
  function describe(p: Placement) {
    const col = columns.find((c) => c.id === p.columnId),
      items = tasks.filter(
        (t) => t.columnId === p.columnId && t.id !== p.taskId,
      );
    const position = p.beforeTaskId
      ? items.findIndex((t) => t.id === p.beforeTaskId) + 1
      : items.length + 1;
    setAnnouncement(
      `${tasks.find((t) => t.id === p.taskId)?.title}. Колонка ${col?.name}, позиция ${position}. Enter — сохранить, Escape — отменить.`,
    );
  }
  async function finish(p: Placement) {
    setDrag(null);
    pointer.current = null;
    setAnnouncement("Сохраняем перемещение…");
    await onMove(p.taskId, p.columnId, p.beforeTaskId);
    setAnnouncement(
      "Перемещение обработано. Проверьте результат или сообщение об ошибке.",
    );
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLButtonElement>(`[data-drag-handle="${p.taskId}"]`)
        ?.focus(),
    );
  }
  function movePointer(e: React.PointerEvent<HTMLButtonElement>) {
    const state = pointer.current;
    if (!state) return;
    if (
      !state.dragged &&
      Math.hypot(e.clientX - state.x, e.clientY - state.y) < 6
    )
      return;
    state.dragged = true;
    const element = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest<HTMLElement>("[data-board-column]");
    const columnId = element?.dataset.boardColumn;
    if (!columnId) {
      state.target = null;
      setDrag((p) =>
        p ? { ...p, pointer: { x: e.clientX, y: e.clientY } } : null,
      );
      return;
    }
    const cards = [
      ...element.querySelectorAll<HTMLElement>("[data-board-card]"),
    ].filter((el) => el.dataset.boardCard !== state.taskId);
    const before =
      cards.find((el) => {
        const r = el.getBoundingClientRect();
        return e.clientY < r.top + r.height / 2;
      })?.dataset.boardCard ?? null;
    const placement = {
      taskId: state.taskId,
      columnId,
      beforeTaskId: before,
      pointer: { x: e.clientX, y: e.clientY },
    };
    state.target = placement;
    setDrag(placement);
    const rect = root.current?.getBoundingClientRect();
    if (rect && e.clientX > rect.right - 24)
      root.current?.scrollBy({ left: 24 });
    if (rect && e.clientX < rect.left + 24)
      root.current?.scrollBy({ left: -24 });
  }
  return (
    <>
      <p
        id="board-drag-help"
        className="mb-4 text-xs leading-relaxed text-muted"
      >
        Переносите за ручку мышью или касанием. С клавиатуры: пробел — взять,
        стрелки — выбрать колонку и место, Enter — сохранить, Escape — отменить.
      </p>
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {announcement}
      </div>
      <div
        ref={root}
        role="region"
        aria-label="Доска проекта"
        tabIndex={0}
        className="kanban-scroll state flex items-stretch gap-4 overflow-x-auto rounded-lg bg-sidebar p-3"
        aria-busy={busy}
      >
        {columns.map((column) => {
          const rows = tasks.filter((t) => t.columnId === column.id);
          return (
            <section
              key={column.id}
              data-board-column={column.id}
              aria-labelledby={"column-" + column.id}
              className={`kanban-column min-w-0 rounded-md p-3 ${drag?.columnId === column.id ? "bg-accent-tint" : "bg-background"}`}
            >
              <header className="mb-4 flex items-start justify-between gap-3">
                <h2
                  id={"column-" + column.id}
                  className="break-words text-sm font-semibold"
                >
                  {column.name}
                </h2>
                <Badge tone={column.status === "DONE" ? "success" : "neutral"}>
                  {rows.length}
                </Badge>
              </header>
              <ul className="kanban-stack space-y-3">
                {rows.map((task) => (
                  <li key={task.id} data-board-card={task.id}>
                    {drag?.columnId === column.id &&
                      drag.beforeTaskId === task.id && (
                        <div
                          aria-hidden="true"
                          className="mb-3 h-1 rounded-full bg-primary"
                        />
                      )}
                    <article
                      className={`kanban-card rounded-md bg-surface p-4 ${drag?.taskId === task.id ? "opacity-45" : ""}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          aria-label={`Открыть задачу: ${task.title}`}
                          className="state min-h-11 min-w-0 flex-1 break-words text-left text-sm font-medium hover:text-primary"
                          onClick={() => onOpen(task)}
                          disabled={busy}
                        >
                          <span className="sr-only">Открыть задачу: </span>
                          {task.title}
                        </button>
                        <Button
                          data-drag-handle={task.id}
                          variant="ghost"
                          size="icon"
                          className="kanban-handle -mr-2 -mt-2"
                          aria-label={`Перетащить: ${task.title}`}
                          aria-describedby="board-drag-help"
                          aria-pressed={drag?.taskId === task.id}
                          disabled={disabled || busy}
                          onPointerDown={(e) => {
                            if (disabled || busy || e.button !== 0) return;
                            e.currentTarget.setPointerCapture(e.pointerId);
                            pointer.current = {
                              x: e.clientX,
                              y: e.clientY,
                              taskId: task.id,
                              dragged: false,
                              target: null,
                            };
                          }}
                          onPointerMove={movePointer}
                          onPointerUp={() => {
                            const p = pointer.current;
                            pointer.current = null;
                            if (p?.dragged && p.target) void finish(p.target);
                            else setDrag(null);
                          }}
                          onPointerCancel={() => {
                            pointer.current = null;
                            setDrag(null);
                            setAnnouncement("Перемещение отменено.");
                          }}
                          onKeyDown={(e) => {
                            if (disabled || busy) return;
                            if ((e.key === " " || e.key === "Enter") && !drag) {
                              e.preventDefault();
                              const p = {
                                taskId: task.id,
                                columnId: column.id,
                                beforeTaskId:
                                  rows[
                                    rows.findIndex((t) => t.id === task.id) + 1
                                  ]?.id ?? null,
                              };
                              setDrag(p);
                              describe(p);
                              return;
                            }
                            if (!drag || drag.taskId !== task.id) return;
                            if (e.key === "Escape") {
                              e.preventDefault();
                              setDrag(null);
                              setAnnouncement("Перемещение отменено.");
                            } else if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              void finish(drag);
                            } else if (
                              [
                                "ArrowLeft",
                                "ArrowRight",
                                "ArrowUp",
                                "ArrowDown",
                              ].includes(e.key)
                            ) {
                              e.preventDefault();
                              const p = keyboardPlacement(
                                drag,
                                e.key,
                                columns,
                                tasks,
                              );
                              setDrag(p);
                              describe(p);
                              document
                                .querySelector(
                                  `[data-board-column="${p.columnId}"]`,
                                )
                                ?.scrollIntoView({
                                  block: "nearest",
                                  inline: "nearest",
                                  behavior: "instant",
                                });
                            }
                          }}
                        >
                          <GripVertical size={18} aria-hidden="true" />
                        </Button>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {task.priority !== "NONE" && (
                          <Badge
                            tone={
                              task.priority === "URGENT"
                                ? "danger"
                                : task.priority === "HIGH"
                                  ? "warning"
                                  : "neutral"
                            }
                          >
                            {taskPriorityLabels[task.priority]}
                          </Badge>
                        )}
                        {task.status === "DONE" && (
                          <Badge tone="success">
                            <CheckCircle2 size={12} aria-hidden="true" />
                            Готово
                          </Badge>
                        )}
                        {task.tags.slice(0, 3).map((t) => (
                          <Badge key={t.id} tone="primary">
                            {t.name}
                          </Badge>
                        ))}
                      </div>
                      <p className="mt-4 flex items-center gap-2 text-xs text-subtle">
                        <CalendarDays size={14} aria-hidden="true" />
                        {taskDate(task.dueAt)}
                        {task.dueAt ? " UTC" : ""}
                      </p>
                    </article>
                  </li>
                ))}
                {drag?.columnId === column.id && !drag.beforeTaskId && (
                  <li
                    aria-hidden="true"
                    className="h-1 rounded-full bg-primary"
                  />
                )}
              </ul>
              {!rows.length && (
                <p className="py-8 text-center text-xs text-subtle">
                  В этой колонке пока нет задач
                </p>
              )}
            </section>
          );
        })}
      </div>
      {tasks.some((t) => !t.columnId) && (
        <p className="mt-3 text-sm text-warning">
          Есть задачи без колонки. Откройте их из списка ниже и выберите
          колонку.
        </p>
      )}
      {drag?.pointer && (
        <div
          aria-hidden="true"
          className="kanban-drag-preview pointer-events-none fixed z-50 rounded-md bg-raised p-4 text-sm shadow-overlay"
          style={{ left: drag.pointer.x, top: drag.pointer.y }}
        >
          {tasks.find((t) => t.id === drag.taskId)?.title}
        </div>
      )}
    </>
  );
}
