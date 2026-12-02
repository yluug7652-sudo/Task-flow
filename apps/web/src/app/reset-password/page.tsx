import { AuthForm } from "@/components/auth-form";
export const metadata = { title: "Новый пароль" };
export default function Page() {
  return (
    <AuthForm
      mode="reset-password"
      localMail={process.env.MAIL_TRANSPORT !== "smtp"}
    />
  );
}
