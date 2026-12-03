import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { SuggestionView, changeSummary } from "./suggestion-view";
import { aiApi, type AiSuggestionItem } from "@/lib/ai-client";

vi.mock("next/link", () => ({ default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/ai-client", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/ai-client")>();
  return { ...real, aiApi: { ...real.aiApi, apply: vi.fn(), dismiss: vi.fn() } };
});
const ids = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333"];
const task = "44444444-4444-4444-8444-444444444444";
const base: AiSuggestionItem = {
  id: "55555555-5555-4555-8555-555555555555",
  feature: "TASK_BREAKDOWN",
  status: "PENDING",
  source: "MODEL",
  model: "stub-model-1",
  summary: "Подзадачи для «Релиз»: 3",
  notes: ["Оценки ориентировочные."],
  injectionSignals: 0,
  actions: [
    { id: ids[0]!, type: "CREATE_SUBTASK", taskId: task, taskVersion: 1, title: "Собрать требования", estimateMinutes: 30 },
    { id: ids[1]!, type: "CREATE_SUBTASK", taskId: task, taskVersion: 1, title: '<img src=x onerror="alert(1)">', estimateMinutes: null },
    { id: ids[2]!, type: "UPDATE_PRIORITY", taskId: task, taskVersion: 1, taskTitle: "Релиз", from: "NONE", to: "HIGH", reasons: ["Дедлайн в ближайшие 3 дня"] },
  ],
  appliedActionIds: [],
  expired: false,
  requiresConfirmation: true,
  expiresAt: new Date(Date.now() + 3600000).toISOString(),
  createdAt: new Date().toISOString(),
  appliedAt: null,
  answer: null,
};
beforeEach(() => vi.clearAllMocks());
describe("SuggestionView", () => {
  it("renders model output as plain text and never applies without explicit confirmation", async () => {
    vi.mocked(aiApi.apply).mockResolvedValue({
      suggestionId: base.id,
      status: "APPLIED",
      appliedAt: new Date().toISOString(),
      results: [{ actionId: ids[0]!, type: "CREATE_SUBTASK", resourceType: "Task", resourceId: task }, { actionId: ids[2]!, type: "UPDATE_PRIORITY", resourceType: "Task", resourceId: task }],
    });
    const { container } = render(<SuggestionView organizationId="org" suggestion={base} timeZone="UTC" />);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByDisplayValue('<img src=x onerror="alert(1)">')).toBeInTheDocument();
    expect(screen.getByText("Нужно подтверждение")).toBeVisible();
    // Deselect the second action and edit the first title.
    fireEvent.click(screen.getByRole("checkbox", { name: 'Выбрать: <img src=x onerror="alert(1)">' }));
    fireEvent.change(screen.getByRole("textbox", { name: "Название: Собрать требования" }), { target: { value: "Собрать требования v2" } });
    fireEvent.click(screen.getByRole("button", { name: "Применить выбранное (2)" }));
    expect(aiApi.apply).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/добавить подзадач: 1; изменить приоритет задач: 1/)).toBeVisible();
    fireEvent.click(within(dialog).getByRole("button", { name: "Применить 2 изменения" }));
    await waitFor(() => expect(aiApi.apply).toHaveBeenCalledWith("org", base.id, [{ id: ids[0], title: "Собрать требования v2" }, { id: ids[2] }]));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Применено изменений: 2"));
    expect(screen.getByText("Применено")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Применить выбранное/ })).toBeNull();
  });
  it("shows the server error inside the dialog (e.g. stale data) and keeps the suggestion pending", async () => {
    vi.mocked(aiApi.apply).mockRejectedValue(new Error("Данные изменились после формирования предложения. Сформируйте его заново."));
    render(<SuggestionView organizationId="org" suggestion={base} timeZone="UTC" />);
    fireEvent.click(screen.getByRole("button", { name: "Применить выбранное (3)" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Применить 3 изменения" }));
    await waitFor(() => expect(within(dialog).getByRole("alert")).toHaveTextContent("Данные изменились"));
    expect(screen.getByText("Нужно подтверждение")).toBeInTheDocument();
  });
  it("disables apply when nothing is selected or a title is emptied; dismiss closes; expired/injection states are explicit", async () => {
    vi.mocked(aiApi.dismiss).mockResolvedValue({ ...base, status: "DISMISSED" });
    const { unmount } = render(<SuggestionView organizationId="org" suggestion={{ ...base, injectionSignals: 2 }} timeZone="UTC" />);
    expect(screen.getByRole("note")).toHaveTextContent("похожие на команды для ИИ (2)");
    fireEvent.change(screen.getByRole("textbox", { name: "Название: Собрать требования" }), { target: { value: "  " } });
    expect(screen.getByRole("button", { name: "Применить выбранное (3)" })).toBeDisabled();
    for (const name of ["Выбрать: Собрать требования", 'Выбрать: <img src=x onerror="alert(1)">', "Выбрать: Релиз"])
      fireEvent.click(screen.getByRole("checkbox", { name }));
    expect(screen.getByRole("button", { name: "Применить выбранное (0)" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Отклонить" }));
    await waitFor(() => expect(screen.getByText("Отклонено")).toBeVisible());
    unmount();
    render(<SuggestionView organizationId="org" suggestion={{ ...base, expired: true }} timeZone="UTC" />);
    expect(screen.getByText("Срок истёк")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Применить/ })).toBeNull();
  });
  it("summarizes changes per type", () => {
    expect(changeSummary(base.actions)).toBe("добавить подзадач: 2; изменить приоритет задач: 1");
  });
});
