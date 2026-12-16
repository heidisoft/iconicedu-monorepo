import type { ReactNode } from 'react';

/** The page heading and width, the same while loading and once loaded. */
export function EarningsFrame({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 p-4 md:p-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Earnings</h1>
        <p className="text-sm text-muted-foreground">
          Estimated pay from your rate and lesson minutes. Payable lessons are ready to
          pay; lessons paid on collection wait for the family&apos;s payment.
        </p>
      </div>
      {children}
    </main>
  );
}
