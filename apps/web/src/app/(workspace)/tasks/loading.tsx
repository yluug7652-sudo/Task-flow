import { Skeleton } from "@/components/ui/primitives";
export default function Loading() {
  return (
    <div role="status" className="space-y-6">
      <span className="sr-only">Загрузка задач…</span>
      <Skeleton className="h-10 w-48" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}
