import { AuthForm } from "@/components/auth-form";
export const metadata = { title: "Восстановление пароля" };
export default function Page() {
  return (
    <AuthForm
      mode="forgot-password"
      localMail={process.env.MAIL_TRANSPORT !== "smtp"}
    />
  );
}
