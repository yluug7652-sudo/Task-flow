import { AuthForm } from "@/components/auth-form";
export const metadata = { title: "Подтверждение email" };
export default function Page() {
  return (
    <AuthForm
      mode="verify-email"
      localMail={process.env.MAIL_TRANSPORT !== "smtp"}
    />
  );
}
