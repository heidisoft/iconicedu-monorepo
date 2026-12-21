import Link from 'next/link';
import {
  Button,
  DashboardHeader,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@iconicedu/ui-web';

/** Shown when the academy's rules do not let someone message a person. */
export function CannotMessage({ homePath }: { homePath: string }) {
  return (
    <div className="flex h-[calc(100vh-1.0rem)] flex-col">
      <DashboardHeader />
      <Empty className="border-0">
        <EmptyHeader>
          <EmptyTitle>You can’t message this person</EmptyTitle>
          <EmptyDescription>
            You can message people you share an active class or a family with. For
            anything else, ask the academy in Support.
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button asChild variant="outline">
            <Link href={homePath}>Go to home</Link>
          </Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}
