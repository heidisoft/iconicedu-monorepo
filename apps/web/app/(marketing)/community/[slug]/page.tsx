import { cache } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { CommunityPageVM } from '@iconicedu/shared-types';

import { createMarketingMetadata } from '@iconicedu/web/app/(marketing)/seo';
import { getCommunityPage } from '@iconicedu/web/lib/community/community-pages';

// Read on every visit: when an author changes their mind the page is gone at once.
export const dynamic = 'force-dynamic';

const loadPage = cache(getCommunityPage);

type Props = { params: Promise<{ slug: string }> };

const AUTHOR_KINDS: Record<string, string> = {
  guardian: 'Parent',
  educator: 'Tutor',
  staff: 'Academy team',
};

const summary = (page: CommunityPageVM) => {
  const flat = (page.items[0]?.body ?? page.title).replace(/\s+/g, ' ').trim();
  return flat.length > 155 ? `${flat.slice(0, 154)}…` : flat;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = await loadPage((await params).slug);
  if (!page) return { title: 'Page not found', robots: { index: false } };
  return createMarketingMetadata({
    path: `/community/${page.slug}`,
    title: page.title,
    description: summary(page),
    priority: 0.4,
    changeFrequency: 'monthly',
  });
}

/** A checked copy of a community question, published with each author's permission. */
export default async function CommunityAnswerPage({ params }: Props) {
  const page = await loadPage((await params).slug);
  if (!page) notFound();
  const [question, ...replies] = page.items;
  const author = (item: CommunityPageVM['items'][number]) =>
    [item.authorName, AUTHOR_KINDS[item.authorKind]].filter(Boolean).join(' · ');
  return (
    <article className="mx-auto flex max-w-2xl flex-col gap-8 px-6 py-16">
      <header className="flex flex-col gap-3">
        <p className="text-sm font-semibold text-primary">{page.orgName} community</p>
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{page.title}</h1>
      </header>
      {question ? (
        <section aria-label="Question" className="flex flex-col gap-2">
          <p className="whitespace-pre-wrap text-lg [overflow-wrap:anywhere]">
            {question.body}
          </p>
          <p className="text-sm text-muted-foreground">{author(question)}</p>
        </section>
      ) : null}
      <section aria-label="Answers" className="flex flex-col gap-4">
        <h2 className="text-xl font-semibold">
          {replies.length === 1 ? 'Answer' : 'Answers'}
        </h2>
        {replies.map((reply, index) => (
          <div key={index} className="flex flex-col gap-2 rounded-2xl border bg-card p-5">
            <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{reply.body}</p>
            <p className="text-sm text-muted-foreground">{author(reply)}</p>
          </div>
        ))}
      </section>
      <aside className="flex flex-col items-start gap-3 rounded-2xl bg-muted/50 p-6">
        <h2 className="font-semibold">Have a question of your own?</h2>
        <p className="text-sm text-muted-foreground">
          Parents and tutors at {page.orgName} help each other here. Create an account to
          ask.
        </p>
        <Link
          href={`/${page.orgSlug}/get-started`}
          className="inline-flex min-h-11 items-center rounded-2xl bg-primary px-5 font-semibold text-primary-foreground"
        >
          Join {page.orgName}
        </Link>
      </aside>
      <p className="text-xs text-muted-foreground">
        Shared with the permission of everyone quoted, and checked by a moderator. Names
        are first names only.
      </p>
    </article>
  );
}
