'use client';

import {
  createContext,
  useContext,
  useRef,
  type ComponentProps,
  type FormEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { CircleAlert, CircleCheck, type LucideIcon } from 'lucide-react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@iconicedu/ui-web';
import { cn } from '@iconicedu/ui-web/lib/utils';

const ActionsSlot = createContext<HTMLElement | null>(null);
/** Where the frame's heading takes a page's button. */
export const TeachingActionsSlot = ActionsSlot.Provider;

/** A page's main button, shown beside its heading as **Invite Users** is on Users. */
export function TeachingActions({ children }: { children: ReactNode }) {
  const slot = useContext(ActionsSlot);
  return slot ? createPortal(children, slot) : <>{children}</>;
}

/**
 * A page's form, opened by its button. It stays open while busy, and scrolls between its
 * title and its buttons when it is long.
 */
export function TeachingDialog({
  open,
  onClose,
  title,
  description,
  busy,
  error,
  submit,
  onSubmit,
  onChange,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: ReactNode;
  busy: boolean;
  error: string;
  /** The button that sends the form. */
  submit: ReactNode;
  onSubmit: (form: HTMLFormElement) => void;
  /** Runs when a field changes. */
  onChange?: () => void;
  children: ReactNode;
}) {
  const opener = useRef<Element | null>(null);
  return (
    <Dialog open={open} onOpenChange={(next) => (next || busy ? undefined : onClose())}>
      <DialogContent
        className="flex max-h-[85dvh] flex-col sm:max-w-lg"
        onOpenAutoFocus={() => {
          opener.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (opener.current instanceof HTMLElement) opener.current.focus();
        }}
      >
        <DialogHeader className="pr-8">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          className="flex min-h-0 flex-col gap-5"
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            onSubmit(event.currentTarget);
          }}
          onChange={onChange}
        >
          <div className="-mx-1 min-h-0 space-y-5 overflow-y-auto px-1 pb-1">
            {children}
          </div>
          <TeachingStatus error={error} notice="" />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            {submit}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A titled card: every block on a Teaching page sits in one. */
export function TeachingCard({
  icon: Icon,
  title,
  description,
  actions,
  className,
  children,
  ...rest
}: {
  icon?: LucideIcon;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
} & Pick<ComponentProps<'div'>, 'role' | 'aria-label'>) {
  return (
    <div
      className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-soft"
      {...rest}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 px-5 py-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight">
            {Icon ? <Icon className="size-4 text-primary" aria-hidden /> : null}
            {title}
          </h2>
          {description ? (
            <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {actions}
      </div>
      <div className={cn('p-5', className)}>{children}</div>
    </div>
  );
}

/** The page's main work, with what is already set or sent beside it on wide screens. */
export function TeachingColumns({ main, side }: { main: ReactNode; side: ReactNode }) {
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
      <div className="flex min-w-0 flex-col gap-6">{main}</div>
      <div className="flex min-w-0 flex-col gap-6">{side}</div>
    </div>
  );
}

/** Nothing to show yet: an icon and a line or two on what would appear. */
export function TeachingEmpty({
  icon: Icon,
  children,
  className,
}: {
  icon: LucideIcon;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border px-6 py-10 text-center',
        className,
      )}
    >
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <Icon className="size-5" aria-hidden />
      </span>
      <p className="max-w-md text-sm text-muted-foreground">{children}</p>
    </div>
  );
}

/** How the last action went. */
export function TeachingStatus({ error, notice }: { error: string; notice: string }) {
  return (
    <>
      {error ? (
        <p
          role="alert"
          className="flex items-start gap-2.5 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          className="flex items-start gap-2.5 rounded-xl bg-success/10 px-4 py-3 text-sm text-success"
        >
          <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{notice}</span>
        </p>
      ) : null}
    </>
  );
}

const TONES = {
  waiting: 'bg-warning/10 text-warning',
  done: 'bg-success/10 text-success',
  upcoming: 'bg-accent-periwinkle text-accent-periwinkle-foreground',
  closed: 'bg-muted text-muted-foreground',
};

/** Where a proposal, an offer, terms or a lesson's pay stand. */
export function StatusBadge({
  tone,
  children,
}: {
  tone: keyof typeof TONES;
  children: ReactNode;
}) {
  return (
    <Badge variant="secondary" className={TONES[tone]}>
      {children}
    </Badge>
  );
}

/** A time to pick: the whole tile is the checkbox's or radio's label. */
export function ChoiceTile({ children, ...input }: ComponentProps<'input'>) {
  return (
    <label className="flex h-full cursor-pointer items-center gap-3 rounded-xl border border-border/60 px-4 py-3 text-sm transition-colors hover:border-primary/40 has-checked:border-primary/40 has-checked:bg-primary-subtle has-checked:font-medium has-focus-visible:ring-2 has-focus-visible:ring-ring has-disabled:cursor-not-allowed has-disabled:opacity-60">
      <input className="size-4 shrink-0 accent-primary" {...input} />
      <span>{children}</span>
    </label>
  );
}
