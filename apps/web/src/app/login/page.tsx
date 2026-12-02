import { AuthForm } from "@/components/auth-form";
export const metadata = { title: "Вход" };
export default function Page() {
  return (
    <AuthForm mode="login" localMail={process.env.MAIL_TRANSPORT !== "smtp"} />
  );
}
