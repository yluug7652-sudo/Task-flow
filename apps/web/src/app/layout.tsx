import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: { default: "TASKFLOW — ваш рабочий ритм", template: "%s · TASKFLOW" },
  description:
    "Дизайн-система и каркас TASKFLOW. Функции подключаются поэтапно.",
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru">
      <body>
        {children}
      </body>
    </html>
  );
}
