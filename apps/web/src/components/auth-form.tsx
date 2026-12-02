"use client";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Check,
  ArrowLeft,
} from "lucide-react";
import {
  registerSchema,
  loginSchema,
  passwordResetRequestSchema,
  passwordResetSchema,
  verificationSchema,
} from "@taskflow/shared";
import { BrandMark } from "./app-shell";
import { Button, Input, Label } from "./ui/primitives";
import { authRequest } from "@/lib/auth-client";
export type AuthMode =
  | "login"
  | "register"
  | "forgot-password"
  | "reset-password"
  | "verify-email"
  | "resend-verification";
const content: Record<
  AuthMode,
  { eyebrow: string; title: string; description: string; action: string }
> = {
  login: {
    eyebrow: "С возвращением",
    title: "Вернитесь в свой ритм.",
    description: "Войдите, чтобы продолжить работу в вашем пространстве.",
    action: "Войти",
  },
  register: {
    eyebrow: "Начало работы",
    title: "Ваше пространство начинается здесь.",
    description:
      "Создайте аккаунт. Мы отправим письмо для подтверждения email.",
    action: "Создать аккаунт",
  },
  "forgot-password": {
    eyebrow: "Восстановление доступа",
    title: "Вернём вам доступ.",
    description:
      "Укажите email аккаунта. Если он зарегистрирован, мы отправим одноразовую ссылку.",
    action: "Отправить ссылку",
  },
  "reset-password": {
    eyebrow: "Новый пароль",
    title: "Новый пароль. Спокойный старт.",
    description:
      "Придумайте надёжный пароль. После изменения все прежние сессии завершатся.",
    action: "Изменить пароль",
  },
  "verify-email": {
    eyebrow: "Подтверждение email",
    title: "Остался один шаг.",
    description:
      "Подтвердите адрес из письма, чтобы войти в своё пространство.",
    action: "Подтвердить email",
  },
  "resend-verification": {
    eyebrow: "Письмо для входа",
    title: "Подтвердим ваш адрес.",
    description:
      "Введите email. Если подтверждение ещё нужно, вы получите новую ссылку.",
    action: "Отправить письмо",
  },
};
export function AuthForm({
  mode,
  localMail,
}: {
  mode: AuthMode;
  localMail: boolean;
}) {
  const c = content[mode],
    router = useRouter(),
    actionToken = useRef("");
  const [pending, setPending] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const emailNeeded = [
    "login",
    "register",
    "forgot-password",
    "resend-verification",
  ].includes(mode);
  const passwordNeeded = ["login", "register", "reset-password"].includes(mode);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setMessage("");
    const form = new FormData(e.currentTarget);
    const payload: Record<string, string> = {};
    if (emailNeeded) payload.email = String(form.get("email") ?? "").trim();
    if (passwordNeeded) payload.password = String(form.get("password") ?? "");
    if (mode === "register")
      payload.displayName = String(form.get("displayName") ?? "");
    if (mode === "reset-password" || mode === "verify-email") {
      payload.token =
        new URLSearchParams(window.location.hash.slice(1)).get("token") ??
        actionToken.current;
      // Keep the link usable after an invalid local password, but remove it before an HTTP submission.
    }
    const schema =
      mode === "register"
        ? registerSchema
        : mode === "login"
          ? loginSchema
          : mode === "reset-password"
            ? passwordResetSchema
            : mode === "verify-email"
              ? verificationSchema
              : passwordResetRequestSchema;
    const result = schema.safeParse(payload);
    if (!result.success) {
      setError(
        result.error.issues.some((i) => i.path[0] === "token")
          ? "Откройте ссылку из письма. Она может быть устаревшей."
          : result.error.issues.some((i) => i.path[0] === "password")
            ? "Пароль должен содержать от 12 до 128 символов."
            : "Проверьте email и обязательные поля.",
      );
      return;
    }
    if (payload.token) {
      actionToken.current = payload.token;
      window.history.replaceState(null, "", window.location.pathname);
    }
    setPending(true);
    try {
      const data = await authRequest(mode, result.data);
      if (mode === "login") {
        router.replace("/");
        router.refresh();
      } else {
        setMessage(data.message);
        if (mode === "reset-password" || mode === "verify-email")
          window.history.replaceState(null, "", window.location.pathname);
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Не удалось выполнить действие",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="auth-layout">
      <aside className="auth-story" aria-label="TASKFLOW">
        <Link
          href="/login"
          className="inline-flex items-center gap-3 self-start text-sm font-extrabold tracking-brand"
        >
          <BrandMark />
          TASKFLOW
        </Link>
        <div className="my-auto py-12">
          <div className="mb-6 inline-flex items-center gap-2 text-sm text-primary">
            <span className="size-1.5 rounded-full bg-primary" />
            Quiet Current
          </div>
          <h2 className="max-w-dialog text-4xl font-semibold tracking-tight">
            Сосредоточьтесь
            <br />
            на важном.
          </h2>
          <p className="mt-6 max-w-sheet text-base text-muted">
            Личное пространство для ясных планов и осознанной работы. В вашем
            темпе.
          </p>
          <div className="auth-orbit" aria-hidden="true">
            <div className="auth-orbit-core">
              <Check size={44} />
            </div>
            <span />
            <span />
          </div>
        </div>
        <p className="flex items-center gap-2 text-xs text-muted">
          <ShieldCheck size={16} />
          Безопасный вход · контроль сессий
        </p>
      </aside>
      <main className="auth-main" id="main-content">
        <Link
          href="/login"
          aria-label="TASKFLOW — вход"
          className="mb-12 inline-flex w-full max-w-sheet items-center gap-3 text-sm font-extrabold tracking-brand lg:hidden"
        >
          <BrandMark />
          TASKFLOW
        </Link>
        <div className="w-full max-w-sheet">
          <div className="mb-6 inline-flex size-12 items-center justify-center rounded-lg bg-primary-tint text-primary">
            {mode === "verify-email" ? (
              <Mail size={24} />
            ) : (
              <LockKeyhole size={24} />
            )}
          </div>
          <p className="mb-3 text-sm text-muted">{c.eyebrow}</p>
          <h1 className="text-3xl font-semibold tracking-tight">{c.title}</h1>
          <p className="mb-8 mt-4 text-base text-muted">{c.description}</p>
          {message ? (
            <div role="status" className="space-y-6">
              <p className="rounded-lg bg-success-tint p-5 text-success">
                {message}
              </p>
              <Link
                className="inline-flex min-h-11 items-center gap-2 text-primary"
                href="/login"
              >
                Перейти ко входу
                <ArrowRight size={16} />
              </Link>
            </div>
          ) : (
            <form
              onSubmit={submit}
              className="space-y-5"
              aria-label={c.eyebrow}
            >
              {mode === "register" && (
                <div className="space-y-2">
                  <Label htmlFor="displayName">Ваше имя</Label>
                  <Input
                    id="displayName"
                    name="displayName"
                    autoComplete="name"
                    maxLength={100}
                    required
                    placeholder="Как к вам обращаться"
                  />
                </div>
              )}
              {emailNeeded && (
                <div className="space-y-2">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    required
                    placeholder="you@company.com"
                  />
                </div>
              )}
              {passwordNeeded && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="password">Пароль</Label>
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="min-h-8 text-xs text-muted hover:text-foreground"
                      aria-pressed={showPassword}
                    >
                      {showPassword ? "Скрыть пароль" : "Показать пароль"}
                    </button>
                  </div>
                  <Input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={
                      mode === "login" ? "current-password" : "new-password"
                    }
                    required
                    minLength={mode === "login" ? 1 : 12}
                    maxLength={128}
                    aria-describedby={
                      mode === "login" ? undefined : "password-hint"
                    }
                  />
                  {mode !== "login" && (
                    <p className="text-xs text-muted" id="password-hint">
                      От 12 до 128 символов. Используйте уникальную фразу.
                    </p>
                  )}
                </div>
              )}
              {error && (
                <p
                  role="alert"
                  className="rounded-md bg-danger-tint p-4 text-sm text-danger"
                >
                  {error}
                </p>
              )}
              <Button className="w-full" type="submit" disabled={pending}>
                {pending ? "Подождите…" : c.action}
                <ArrowRight size={16} />
              </Button>
              {mode === "login" && (
                <div className="flex flex-wrap justify-between gap-3 text-sm">
                  <Link
                    href="/forgot-password"
                    className="py-2 text-muted hover:text-foreground"
                  >
                    Забыли пароль?
                  </Link>
                  <Link
                    href="/resend-verification"
                    className="py-2 text-muted hover:text-foreground"
                  >
                    Нет письма?
                  </Link>
                </div>
              )}
            </form>
          )}
          <div className="mt-8 border-t border-border pt-6 text-sm text-muted">
            {mode === "login" ? (
              <>
                Впервые здесь?{" "}
                <Link className="text-primary" href="/register">
                  Создать аккаунт
                </Link>
              </>
            ) : (
              <Link
                className="inline-flex min-h-11 items-center gap-2 text-primary"
                href="/login"
              >
                <ArrowLeft size={16} />
                Вернуться ко входу
              </Link>
            )}
          </div>
          <p className="mt-10 text-xs text-subtle">
            TASKFLOW · Ваш доступ под контролем.
            <br />
            {localMail
              ? "Локальная версия: письма доступны разработчику в файловом транспорте."
              : "Ссылки доступа отправляются на ваш email."}
          </p>
        </div>
      </main>
    </div>
  );
}
