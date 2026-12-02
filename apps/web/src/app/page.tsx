import { ArrowDown } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center gap-8 px-6 py-16 sm:px-12">
      <header className="flex items-center justify-between gap-4 border-b border-border pb-6">
        <span className="text-lg font-bold tracking-widest">TASKFLOW</span>
        <span className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">PHASE 0</span>
      </header>
      <section aria-labelledby="title" className="space-y-6">
        <p className="text-sm uppercase tracking-widest text-primary">Среда разработки</p>
        <h1 id="title" className="max-w-2xl text-4xl font-semibold tracking-tight sm:text-6xl">Начинаем с надёжной основы.</h1>
        <p className="max-w-xl text-lg leading-relaxed text-muted-foreground">Monorepo инициализирован. Это техническая стартовая страница, а не готовое приложение. Пользовательские функции ещё не реализованы.</p>
        <Button asChild variant="outline"><a href="#scope">Что подготовлено <ArrowDown aria-hidden="true" size={16} /></a></Button>
      </section>
      <section id="scope" aria-labelledby="scope-title" className="rounded-xl border border-border bg-muted p-6">
        <h2 id="scope-title" className="mb-4 text-lg font-semibold">Границы текущей фазы</h2>
        <ul className="space-y-3 text-sm text-muted-foreground">
          <li>Next.js · TypeScript · Tailwind CSS · shadcn/ui base</li>
          <li>NestJS · PostgreSQL · Prisma · Redis configuration</li>
          <li>Общие пакеты · CI · документация</li>
        </ul>
        <p className="mt-6 border-t border-border pt-4 text-sm">Следующий этап — архитектура, только после подтверждения.</p>
      </section>
    </main>
  );
}
