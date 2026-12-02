import Link from "next/link";
import { EmptyState, Button } from "@/components/ui/primitives";
export default function NotFound() {
  return (
    <EmptyState
      title="Такого раздела пока нет"
      description="Проверьте адрес или вернитесь к обзору TASKFLOW."
    >
      <Button asChild>
        <Link href="/">К обзору</Link>
      </Button>
    </EmptyState>
  );
}
