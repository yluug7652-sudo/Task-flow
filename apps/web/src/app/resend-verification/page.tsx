import { AuthForm } from "@/components/auth-form";
export const metadata = { title: "Повторное письмо" };
export default function Page() {
  return (
    <AuthForm
      mode="resend-verification"
      localMail={process.env.MAIL_TRANSPORT !== "smtp"}
    />
  );
}
