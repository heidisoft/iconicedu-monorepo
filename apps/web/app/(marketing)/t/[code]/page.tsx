import Link from 'next/link';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArrowRight, CalendarCheck, Check } from 'lucide-react';
import { isTutorLinkCode, type TutorLinkLandingVM } from '@iconicedu/shared-types';
import { createPublicApiClient } from '@iconicedu/web/lib/api/http-client';
import { getReferralEntryState } from '@iconicedu/web/lib/referrals/referral-entry-state';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Book weekly lessons | ICONIC Academy',
  description: 'Sign up and pick a weekly time with your tutor.',
  robots: { index: false, follow: false },
};

/**
 * A tutor's own invitation link (ADR-032 Phase 3). A new family signs up and lands in
 * Book a class narrowed to the tutor; someone already signed in goes straight there.
 */
export default async function TutorLinkPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const code = (await params).code.toUpperCase();
  if (!isTutorLinkCode(code)) notFound();
  let landing: TutorLinkLandingVM;
  try {
    landing = await createPublicApiClient().get<TutorLinkLandingVM>(
      `/booking/public/tutor-links/${code}`,
    );
  } catch {
    return (
      <main className="mx-auto flex min-h-svh max-w-xl flex-col justify-center gap-6 px-6 py-12">
        <h1 className="text-3xl font-bold">This link isn’t available</h1>
        <p className="text-muted-foreground">
          This invitation link isn’t available. Ask the tutor for a new one.
        </p>
        <Link
          href="/"
          className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-primary px-5 py-3 font-semibold text-primary-foreground"
        >
          Back to ICONIC Academy
        </Link>
      </main>
    );
  }
  const signedIn = (await getReferralEntryState()) === 'signed_in';
  return (
    <main className="mx-auto flex min-h-svh max-w-xl flex-col justify-center gap-7 px-6 py-12">
      <div className="flex size-16 items-center justify-center rounded-3xl bg-primary/10 text-primary">
        <CalendarCheck size={32} aria-hidden />
      </div>
      <p className="text-sm font-semibold uppercase tracking-wider text-primary">
        {landing.orgName}
      </p>
      <h1 className="text-4xl font-bold tracking-tight">
        Book weekly lessons with {landing.tutorName}.
      </h1>
      {landing.subjects.length > 0 && (
        <ul className="space-y-3 text-muted-foreground" aria-label="Subjects">
          {landing.subjects.map((subject) => (
            <li key={subject} className="flex gap-3">
              <Check size={18} aria-hidden className="shrink-0 text-primary" />
              {subject}
            </li>
          ))}
        </ul>
      )}
      {signedIn ? (
        <Link
          href={`/${landing.orgSlug}/book?tutor=${code}`}
          className="flex min-h-12 w-full items-center justify-center gap-3 rounded-2xl bg-primary px-5 py-3 font-semibold text-primary-foreground"
        >
          Pick a time with {landing.tutorName} <ArrowRight size={18} aria-hidden />
        </Link>
      ) : (
        <>
          <form action={`/t/${code}/continue`} method="post">
            <button
              type="submit"
              className="flex min-h-12 w-full items-center justify-center gap-3 rounded-2xl bg-primary px-5 py-3 font-semibold text-primary-foreground"
            >
              Sign up and pick a time <ArrowRight size={18} aria-hidden />
            </button>
          </form>
          <p className="text-sm text-muted-foreground">
            Create a parent account, add your child, then choose a weekly time that suits
            you. You’ll see {landing.tutorName}’s free times first.
          </p>
        </>
      )}
    </main>
  );
}
