import "server-only";
import { cookies } from "next/headers";
export async function currentUser() {
  const jar = await cookies();
  try {
    const response = await fetch(
      (process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000") + "/auth/me",
      {
        headers: { cookie: jar.toString() },
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (response.status === 401) return null;
    if (!response.ok) throw new Error("Authentication service unavailable");
    return (await response.json()) as {
      user: { id: string; email: string; displayName: string };
      organizations: {
        id: string;
        role: string;
        organization: { id: string; name: string };
      }[];
    };
  } catch {
    throw new Error("Сервис входа временно недоступен. Попробуйте позже.");
  }
}
