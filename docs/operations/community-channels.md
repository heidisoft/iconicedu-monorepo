# Community Channels

**Last Updated:** 2026-12-21

How community channels work, who runs them, and how to run the 8-week pilot (ADR-028 §10).
Migrations: `20261226220000_community_purpose.sql` and `20261226230000_community_channels.sql`. API:
`apps/api/src/modules/community`.

A community is a topic channel for the adults of one organization, such as "Grade 5 maths". Nobody
is added to one. People find it in **Browse channels** and join after agreeing to the rules.

## Who Can Do What

| Person                                  | Read                    | Post                                   |
| --------------------------------------- | ----------------------- | -------------------------------------- |
| Student, or a parent acting for a child | No                      | No                                     |
| Parent, tutor or staff, before joining  | No                      | No                                     |
| Parent, tutor or staff who joined       | Yes                     | Yes, within the checks below           |
| Holder of `community.moderate`          | Yes, joined or not      | Yes, joined or not, without the checks |
| Holder of `messages.view`               | Yes, joined or not      | Only after joining                     |
| Signed-out visitor                      | Only the published page | No                                     |

To join, someone needs a confirmed email, finished sign-up, an active account and agreement to the
rules. Staff don't have to agree to the rules. The channel's audience can narrow this to parents, tutors or staff.

The rules are `COMMUNITY_RULES` in `packages/shared-types/src/payloads/community.ts`. To make
everyone agree again after a change, raise `COMMUNITY_RULES_VERSION` and, in a new migration,
`community_rules_version()` to the same number. A test fails if they differ.

## Moderators

Moderating is a permission, not a named person:

| Permission           | Allows                                                                | Default roles       |
| -------------------- | --------------------------------------------------------------------- | ------------------- |
| `community.moderate` | Reading every community, deciding waiting posts, publishing, measures | Owner, Admin        |
| `messages.moderate`  | Handling reported messages ([Message Reports](message-reports.md))    | Owner, Admin, Staff |

To let someone else moderate, open **Settings → Roles**, add a role and choose **Moderator** under
**Start from**. It fills in these two permissions and nothing else. Save it, then give the role to
the person. The organization owns the role from then on and can change it.

The Moderator role does not include `support.confidential`, so its holders don't see child-safety
reports. Those go to Owners by default.

## Checks On A Post

| Check                                           | What happens                                     |
| ----------------------------------------------- | ------------------------------------------------ |
| One of the person's first posts (3 by default)  | Waits for a moderator                            |
| An email address, phone number or chat app name | Waits, however long the person has been a member |
| A link                                          | Waits, however long the person has been a member |
| A file, a voice message or a scheduled post     | Refused                                          |
| Slow mode (off by default)                      | Refused until the wait is over                   |
| Five posts already waiting                      | Refused until a moderator has looked             |

The number of first posts and slow mode are set per channel in the channel form. The count
of first posts covers all the organization's communities together.

A waiting post is stored in `held_posts`, not in `messages`. It appears in no feed, notification or
live update until a moderator approves it. The content checks look for patterns, so they sometimes
hold a harmless post and can miss a disguised one. Reporting covers what they miss.

Editing can't get around the checks: an edit can't add a link or contact details, and someone's first
posts can't be edited at all. They can delete the post and write it again.

## Moderating

Use **Admin → Channels → Community** (`/[orgSlug]/admin/community`). It is web only; mobile
moderators get the notification.

- **Waiting posts:** approve, or send back with a reason the author reads.
- **Public pages:** the pages that exist, each author's answer, and **Take down**.
- **How it's going:** the last 8 weeks for each channel.

Members can **Block** someone from the message menu. The person who blocks stops seeing the other's
community posts, and direct messages between the two close. The blocked person is not told. Staff
and students can't be blocked, and moderators still see everything.

**Known limit.** A blocked person's new post still adds to the unread count until the channel is
opened.

## Public Pages

1. A moderator picks **Publish as a page** on a question and chooses the replies.
2. They edit the suggested wording. Full names of people in the thread are already
   shortened to first names. The page can't
   be saved while it has a link or contact details. Children's names and other identifying details
   in the text have to be taken out by hand.
3. Each author gets a request and sees exactly what would be public. The moderator's own words need
   no separate yes.
4. The page goes live when the question's author and at least one replier agree. Replies from people
   who haven't agreed are left out.

Pages are at `/community/<slug>` and in the sitemap. They hold a reviewed copy, so later edits in the
channel don't change them. An author's words come down when they withdraw under **Your community**,
when the message is deleted, or when their account is no longer active. If that leaves no question or
no replies, the page disappears. Search engines may keep their own copy for some time.

## Retention

A post that was sent back or withdrawn is erased after the organization's retention period
([Deleted Message Retention](deleted-message-retention.md)). The `held-post-retention` job does this
daily at 03:04 UTC. Posts still waiting are kept until someone decides.

## Turning It On

Three flags, on web and mobile:

| Flag                        | Why                                              |
| --------------------------- | ------------------------------------------------ |
| `enable-community-channels` | The channel type, joining, posting, public pages |
| `enable-channel-directory`  | People find communities in Browse channels       |
| `enable-message-reports`    | Reporting has to work before the first post      |

Public pages have no signed-in person, so the API evaluates `enable-community-channels` with the
**organization's id** as the PostHog distinct id. A rollout by profile alone leaves public pages off.
Add the organization's id to the flag's release conditions when pages should go live.

Turning `enable-community-channels` off stops joining, posting and publishing, and hides public
pages if the organization's id is also off. Members can still read what they joined, withdraw
consent and leave. Moderators can still clear waiting posts.

## Running The Pilot

**Before it starts**

- [ ] At least two people hold `community.moderate`, and someone looks at waiting posts every day.
- [ ] At least two people hold `messages.moderate`, and two hold `support.confidential`.
- [ ] The measures below are agreed with the organization's owner.
- [ ] Someone responsible for privacy has approved the rules and the public pages.

**Start**

1. Turn the flags on for one organization's people.
2. Create two channels in **Admin → Channels** with the type **Community**. Choose topics parents
   already ask about, and keep the default of 3 approved posts.
3. Have staff post three or four real questions with answers in each, so nobody arrives at an empty
   channel. Staff questions are not counted in the measures.
4. Tell parents and tutors where to find them.

**Each week**, read **How it's going** and write down the hours spent moderating.

| Measure                         | Continue if          | Where it comes from                                           |
| ------------------------------- | -------------------- | ------------------------------------------------------------- |
| Questions answered within a day | At least half        | The page. It counts any reply by someone else, useful or not  |
| Time spent moderating           | Under 3 hours a week | Written down by hand; the page shows how many posts were held |
| Child-safety incidents          | None                 | The page, for holders of `support.confidential` only          |
| Sign-ups from public pages      | Some                 | Web analytics, by landing page `/community/`                  |

**Stop** if any of the first three fails. A child-safety incident stops the pilot at once, not at the
end of the week. These numbers are proposals from the plan until the owner agrees them.

**To stop:** take down the public pages, archive both channels, then turn off
`enable-community-channels` for people and for the organization's id.

## Looking At The Data

```sql
-- Posts waiting longest. Do not paste their content into tickets.
select id, org_id, channel_id, reasons, created_at from held_posts
 where status = 'pending' order by created_at;

-- The measures shown on the page.
select * from community_measures('<org id>', now() - interval '8 weeks');
```
