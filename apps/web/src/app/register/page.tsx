import { AuthForm } from "@/components/auth-form";
export const metadata = { title: "Регистрация" };
export default function Page() {
  return (
    <AuthForm
      mode="register"
      localMail={process.env.MAIL_TRANSPORT !== "smtp"}
    />
  );
}
