import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

// DetailPanel is the bordered, titled section used by read-only detail views
// (question detail dialog, live session detail). Shared so both places stay
// visually consistent.
export function DetailPanel({
  icon,
  title,
  children,
  className,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-lg border bg-card", className)}>
      <header className="flex items-center gap-2 border-b px-4 py-2.5 text-sm font-semibold">
        <span className="text-muted-foreground [&_svg]:size-4">{icon}</span>
        {title}
      </header>
      <div className="px-4 py-3 text-sm">{children}</div>
    </section>
  );
}

export function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="pt-0.5 text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}
