import type { ReactNode } from 'react';

/** The page heading and width, the same while loading and once loaded. */
export function TeachingFrame({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 md:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Teaching</h1>
        <p className="text-sm text-muted-foreground">
          When families can book you, when you are away, and what you charge.
        </p>
      </div>
      {children}
    </main>
  );
}
