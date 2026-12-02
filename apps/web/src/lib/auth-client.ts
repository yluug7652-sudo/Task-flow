export async function authRequest(path: string, body?: unknown) {
  let headers: Record<string, string> = {};
  if (body !== undefined) {
    const csrf = await fetch("/api/auth/csrf", { cache: "no-store" });
    if (!csrf.ok) throw new Error("Сервис входа временно недоступен");
    const data = (await csrf.json()) as { token: string };
    headers = {
      "Content-Type": "application/json",
      "X-CSRF-Token": data.token,
    };
  }
  const res = await fetch("/api/auth/" + path, {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  const data = await res.json();
  if (!res.ok)
    throw new Error(
      res.status === 429
        ? "Слишком много попыток. Подождите и повторите."
        : typeof data.message === "string"
          ? data.message
          : "Не удалось выполнить действие",
    );
  return data;
}
