import type { ReactNode } from 'react';
import { cn } from '@/utils/cn';

export interface CardProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** 设置分组卡片：带图标标题的白底面板。 */
export function Card({ icon, title, description, actions, className, children }: CardProps) {
  return (
    <section
      className={cn(
        'rounded-xl border bg-card text-card-foreground shadow-[0_1px_2px_rgba(0,0,0,0.04)]',
        className,
      )}
    >
      <header className="flex items-start justify-between gap-4 border-b px-6 py-4">
        <div className="flex items-start gap-3">
          {icon && (
            <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
              {icon}
            </div>
          )}
          <div>
            <h2 className="text-base font-semibold leading-tight">{title}</h2>
            {description && (
              <p className="mt-1 text-xs text-muted-foreground">{description}</p>
            )}
          </div>
        </div>
        {actions}
      </header>
      <div className="space-y-5 px-6 py-5">{children}</div>
    </section>
  );
}
