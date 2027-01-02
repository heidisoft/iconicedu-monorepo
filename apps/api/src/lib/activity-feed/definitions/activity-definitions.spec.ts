import type { ActivityEventRow } from '@iconicedu/shared-types';
import { getActivityEventDefinition } from '@iconicedu/api/lib/activity-feed/definitions/activity-definitions';

function makeEvent(
  eventType: string,
  payload: Record<string, unknown>,
): ActivityEventRow {
  return {
    id: `event-${eventType}`,
    org_id: 'org-1',
    event_type: eventType,
    occurred_at: '2026-05-05T12:00:00.000Z',
    source_kind: 'system',
    actor_profile_id: 'teacher-1',
    scope: { kind: 'learning_space', learningSpaceId: 'space-1' },
    object_ref: null,
    target_ref: { kind: 'learning_space', id: 'space-1' },
    payload: {
      channelId: 'channel-1',
      learningSpaceId: 'space-1',
      title: 'Algebra I',
      channelRouteKind: 'space',
      activityContext: {
        classTitle: 'Algebra I',
        contextTitle: 'Algebra I',
        teacherNames: ['Ms. Chen'],
        studentNames: ['Priya', 'Mateo'],
        guardianNames: ['Anika Rao'],
        viewerStudentNames: ['Priya'],
        viewerRole: 'guardian',
        viewerIsAdminStaff: false,
      },
      ...payload,
    },
    audience_rules: [],
    dedupe_key: `dedupe-${eventType}`,
    projection_status: 'pending',
    projection_attempts: 0,
    created_at: '2026-05-05T12:00:00.000Z',
    updated_at: '2026-05-05T12:00:00.000Z',
  };
}

describe('API activity definitions context rendering', () => {
  it('renders message context for guardians', () => {
    const definition = getActivityEventDefinition('message.posted');
    expect(definition).toBeDefined();

    const rendered = definition!.render(
      makeEvent('message.posted', {
        senderName: 'Ms. Chen',
        messageId: 'message-1',
        content: 'Please review the worksheet.',
      }),
    );

    expect(rendered.headline.primary).toBe('Ms. Chen');
    expect(rendered.headline.secondary).toBe(
      'sent a message in Algebra I for Priya with Ms. Chen',
    );
    expect(rendered.summary).toBe('Please review the worksheet.');
    expect(rendered.metadata?.viewerStudentNames).toEqual(['Priya']);
  });

  it.each([
    ['message.mentioned', { mentionedProfileId: 'guardian-1' }, 'AtSign'],
    [
      'message.thread_reply.posted',
      { threadId: 'thread-1', threadReply: true },
      'MessageSquareReply',
    ],
    ['file.uploaded', { dmMessageKind: 'file', name: 'worksheet.pdf' }, 'FileBadge'],
    ['image.uploaded', { dmMessageKind: 'image', name: 'photo.png' }, 'BookImage'],
    ['audio.uploaded', { dmMessageKind: 'audio', name: 'voice.webm' }, 'FileHeadphone'],
  ] as const)('renders %s with its own projected verb', (eventType, payload, iconKey) => {
    const definition = getActivityEventDefinition(eventType);
    expect(definition).toBeDefined();

    const rendered = definition!.render(
      makeEvent(eventType, {
        senderName: 'Ms. Chen',
        messageId: 'message-1',
        content: 'Please review the worksheet.',
        ...payload,
      }),
    );

    expect(rendered.verb).toBe(eventType);
    expect(rendered.leading?.kind === 'icon' ? rendered.leading.iconKey : null).toBe(
      iconKey,
    );
  });

  it('links thread replies to the thread and the reply itself', () => {
    const definition = getActivityEventDefinition('message.thread_reply.posted');
    const rendered = definition!.render(
      makeEvent('message.thread_reply.posted', {
        senderName: 'Ms. Chen',
        orgSlug: 'acme',
        messageId: 'reply-1',
        threadId: 'thread-1',
        threadReply: true,
        content: 'Updated the worksheet.',
      }),
    );

    expect(rendered.actionButton?.label).toBe('Open thread');
    expect(rendered.actionButton?.href).toBe(
      '/acme/s/channel-1?thread=thread-1&message=reply-1',
    );
    expect(rendered.headline.secondaryHref).toBe(
      '/acme/s/channel-1?thread=thread-1&message=reply-1',
    );
  });

  it('keeps plain conversation links for messages that are not thread replies', () => {
    const definition = getActivityEventDefinition('message.posted');
    const rendered = definition!.render(
      makeEvent('message.posted', {
        senderName: 'Priya',
        orgSlug: 'acme',
        channelRouteKind: 'dm',
        messageId: 'message-1',
        threadId: 'thread-1',
        content: 'Hi',
      }),
    );

    expect(rendered.actionButton?.href).toBe('/acme/dm/channel-1');
  });

  it('renders direct messages with direct-message copy and reply action', () => {
    const definition = getActivityEventDefinition('message.posted');
    expect(definition).toBeDefined();

    const rendered = definition!.render(
      makeEvent('message.posted', {
        senderName: 'Priya',
        channelRouteKind: 'dm',
        channelTopic: null,
        learningSpaceTitle: null,
        title: null,
        activityContext: {},
        content: 'Can we move the lesson?',
        threadId: 'thread-1',
      }),
    );

    expect(rendered.leading?.kind === 'icon' ? rendered.leading.iconKey : null).toBe(
      'MessagesSquare',
    );
    expect(rendered.headline).toMatchObject({
      primary: 'Priya',
      secondary: 'sent you a direct message',
    });
    expect(rendered.summary).toBe('Can we move the lesson?');
    expect(rendered.actionButton?.label).toBe('Reply');
    expect(rendered.metadata).toMatchObject({
      channelRouteKind: 'dm',
      threadId: 'thread-1',
    });
  });

  it('renders staff unviewed classroom message alerts', () => {
    const definition = getActivityEventDefinition(
      'message.unviewed_intended_participants',
    );
    expect(definition).toBeDefined();

    const rendered = definition!.render(
      makeEvent('message.unviewed_intended_participants', {
        senderName: 'Ari Parent',
        unviewedParticipantNames: ['Ms. Chen'],
        unviewedParticipantIds: ['teacher-1'],
        unviewedParticipantCount: 1,
        thresholdHours: 24,
      }),
    );

    expect(definition!.importance).toBe('important');
    expect(rendered.leading).toMatchObject({
      kind: 'icon',
      iconKey: 'AlertCircle',
      tone: 'warning',
    });
    expect(rendered.headline.primary).toBe('Algebra I message not viewed');
    expect(rendered.summary).toBe(
      "Ms. Chen has not viewed Ari Parent's message after 24 hours.",
    );
    expect(rendered.actionButton?.label).toBe('Open message');
  });

  it('defaults unviewed classroom message alert copy to 4 hours', () => {
    const definition = getActivityEventDefinition(
      'message.unviewed_intended_participants',
    );

    const rendered = definition!.render(
      makeEvent('message.unviewed_intended_participants', {
        senderName: 'Ari Parent',
        unviewedParticipantNames: ['Ms. Chen'],
        unviewedParticipantIds: ['teacher-1'],
        unviewedParticipantCount: 1,
      }),
    );

    expect(rendered.summary).toBe(
      "Ms. Chen has not viewed Ari Parent's message after 4 hours.",
    );
  });

  it('renders reactions with original message preview and quiet importance', () => {
    const definition = getActivityEventDefinition('reaction.added');
    expect(definition).toBeDefined();

    const rendered = definition!.render(
      makeEvent('reaction.added', {
        senderName: 'Priya',
        emoji: '👍',
        messagePreview: 'Thanks for the update.',
      }),
    );

    expect(definition!.importance).toBe('normal');
    expect(rendered.leading?.kind === 'icon' ? rendered.leading.iconKey : null).toBe(
      'SmilePlus',
    );
    expect(rendered.headline.primary).toBe(
      'Priya reacted 👍 to your message in Algebra I for Priya with Ms. Chen',
    );
    expect(rendered.summary).toBe('Your message: Thanks for the update.');
    expect(rendered.actionButton?.label).toBe('View message');
  });

  it('marks mentions as important and message posts as immediate push', () => {
    expect(getActivityEventDefinition('message.mentioned')?.importance).toBe('important');
    expect(getActivityEventDefinition('message.posted')?.notification?.timing).toBe(
      'immediate',
    );
  });

  it('renders class session reschedule with parent role context', () => {
    const definition = getActivityEventDefinition('class.session.rescheduled');
    expect(definition).toBeDefined();

    const rendered = definition!.render(
      makeEvent('class.session.rescheduled', {
        rescheduledFromStartAt: '2026-05-07T14:00:00.000Z',
        rescheduledToStartAt: '2026-05-08T15:00:00.000Z',
        rescheduledReason: 'Teacher conflict',
      }),
    );

    expect(definition!.tabKey).toBe('classes');
    expect(definition!.importance).toBe('important');
    expect(definition!.notification).toMatchObject({
      defaultChannels: ['push', 'email'],
      timing: 'immediate',
    });
    expect(rendered.leading?.kind === 'icon' ? rendered.leading.iconKey : null).toBe(
      'CalendarCheck',
    );
    expect(rendered.headline).toMatchObject({
      primary: 'Algebra I',
      secondary: expect.stringContaining(
        'session was rescheduled · For Priya with Ms. Chen',
      ),
    });
    expect(rendered.headline.secondary).toContain('New time:');
    expect(rendered.summary).toContain('Algebra I session');
    expect(rendered.summary).toContain('was moved to');
    expect(rendered.expandedContent).toBe('Reason: Teacher conflict');
    expect(rendered.actionButton?.label).toBe('Open class');
  });

  it('renders class session canceled with warning tone', () => {
    const definition = getActivityEventDefinition('class.session.canceled');
    expect(definition).toBeDefined();

    const rendered = definition!.render(
      makeEvent('class.session.canceled', {
        canceledStartAt: '2026-05-07T14:00:00.000Z',
        canceledReason: 'Holiday',
      }),
    );

    expect(rendered.leading).toMatchObject({
      kind: 'icon',
      iconKey: 'CalendarX',
      tone: 'warning',
    });
    expect(rendered.headline.primary).toBe('Algebra I');
    expect(rendered.headline.secondary).toContain('session');
    expect(rendered.headline.secondary).toContain('was canceled');
    expect(rendered.headline.secondary).toContain('For Priya with Ms. Chen');
    expect(rendered.summary).toContain('Algebra I session');
    expect(rendered.summary).toContain('was canceled');
  });

  it('renders session reminders and feedback requests in the classes tab', () => {
    const reminderDefinition = getActivityEventDefinition('session.reminder.sent');
    const feedbackDefinition = getActivityEventDefinition(
      'session.feedback_request.sent',
    );

    const reminder = reminderDefinition!.render(
      makeEvent('session.reminder.sent', {
        startAt: '2026-05-07T14:00:00.000Z',
      }),
    );
    const feedback = feedbackDefinition!.render(
      makeEvent('session.feedback_request.sent', {
        scheduleId: 'schedule-1',
        occurrenceStart: '2026-05-07T14:00:00.000Z',
      }),
    );

    expect(reminderDefinition?.tabKey).toBe('classes');
    expect(reminderDefinition?.notification).toMatchObject({
      defaultChannels: ['push'],
      timing: 'immediate',
    });
    expect(reminder.headline).toMatchObject({
      primary: 'Algebra I',
      secondary: expect.stringContaining(
        'Class session starts Thursday, May 7 at 2:00 PM',
      ),
    });
    expect(reminder.headline.secondary).toContain('For Priya with Ms. Chen');
    expect(reminder.summary).toContain('Class session starts Thursday, May 7');
    expect(reminder.expandedContent).toBeUndefined();
    expect(reminder.actionButton?.label).toBe('Open class');

    expect(feedbackDefinition?.tabKey).toBe('classes');
    expect(feedbackDefinition?.notification).toMatchObject({
      defaultChannels: ['email'],
      timing: 'standard',
    });
    expect(feedback.leading).toMatchObject({
      kind: 'icon',
      iconKey: 'Star',
      tone: 'info',
    });
    expect(feedback.headline.primary).toBe('Share feedback for Algebra I');
    expect(feedback.headline.secondary).toBe(
      'For Priya with Ms. Chen · Your feedback helps improve future sessions',
    );
    expect(feedback.summary).toBe('Tell us how the session went');
    expect(feedback.expandedContent).toBeUndefined();
    expect(feedback.actionButton?.label).toBe('Give feedback');
    expect(feedback.metadata).toMatchObject({
      sourceEventId: 'event-session.feedback_request.sent',
      classSessionId: 'schedule-1',
      classroomId: 'space-1',
      channelId: 'channel-1',
      learningSpaceId: 'space-1',
      scheduleId: 'schedule-1',
      occurrenceStart: '2026-05-07T14:00:00.000Z',
      feedbackUiEnabled: true,
    });
  });

  it('renders polite completion check copy with lesson context metadata', () => {
    const definition = getActivityEventDefinition('session.completion_check.sent');
    const rendered = definition!.render(
      makeEvent('session.completion_check.sent', {
        occurrenceStart: '2026-05-07T14:00:00.000Z',
      }),
    );

    expect(rendered.headline.primary).toBe('Confirm the lesson for Priya with Ms. Chen');
    expect(rendered.summary).toContain("How did Priya's class with Ms. Chen go?");
    expect(rendered.metadata).toMatchObject({
      completionPromptTitle: 'Confirm the lesson for Priya with Ms. Chen',
      completionPromptBody: expect.stringContaining(
        "How did Priya's class with Ms. Chen go?",
      ),
    });
  });

  it.each([
    [{}, "Anika reported Algebra I didn't happen"],
    [
      { reportKind: 'wrongly_completed' },
      'Anika reported Algebra I was wrongly marked complete',
    ],
  ])('renders dispute-reported copy for %o', (extra, headline) => {
    const definition = getActivityEventDefinition('session.completion.dispute_reported');
    const rendered = definition!.render(
      makeEvent('session.completion.dispute_reported', {
        reportedByDisplayName: 'Anika',
        disputeCategory: 'did_not_happen',
        recipientRole: 'staff',
        ...extra,
      }),
    );

    expect(rendered.headline.primary).toBe(headline);
    expect(rendered.summary).toContain('Did not happen');
  });

  it('says a message was reported without saying what or by whom', () => {
    const definition = getActivityEventDefinition('message.reported')!;
    const rendered = definition.render(
      makeEvent('message.reported', {
        orgSlug: 'academy',
        reportId: 'report-1',
        isChildSafety: true,
      }),
    );
    expect(rendered.headline.primary).toBe('A child-safety concern was reported');
    expect(rendered.actionButton?.href).toBe('/academy/admin/moderation?report=report-1');
    // A muted preference must not lose a safety report.
    expect(definition.notification?.mandatoryChannels).toEqual(['push', 'email']);
  });

  it.each([
    ['held', 'A post is waiting for a moderator', '/academy/admin/community'],
    ['approved', 'Your post is up', '/academy/c/channel-1'],
    ['returned', 'Your post was not published', '/academy/community'],
    ['publish_request', 'May we publish what you wrote?', '/academy/community'],
  ])('leads a %s community notice to the right place', (kind, title, href) => {
    const rendered = getActivityEventDefinition('community.notice')!.render(
      makeEvent('community.notice', {
        orgSlug: 'academy',
        kind,
        channelTopic: 'Grade 6 maths',
        response: kind === 'returned' ? 'Please leave out the phone number.' : undefined,
      }),
    );
    expect(rendered.headline.primary).toBe(title);
    expect(rendered.metadata).toEqual({ channelId: 'channel-1' });
    expect(rendered.actionButton?.href).toBe(href);
    if (kind === 'returned')
      expect(rendered.summary).toBe('Please leave out the phone number.');
  });

  it('leads a new assignment to the family or classroom', () => {
    const render = (payload: Record<string, unknown>) =>
      getActivityEventDefinition('staff.assignment.added')!.render(
        makeEvent('staff.assignment.added', { orgSlug: 'academy', ...payload }),
      );
    const family = render({
      role: 'lead',
      targetName: 'Rivera family',
      familyId: 'f1',
      learningSpaceId: undefined,
    });
    expect(family.headline.primary).toBe('You are now the lead for Rivera family');
    expect(family.actionButton?.href).toBe('/academy/admin/users/families');
    const classroom = render({
      role: 'team',
      targetName: 'Maths',
      learningSpaceId: 's1',
    });
    expect(classroom.actionButton?.href).toBe('/academy/admin/classrooms/s1');
  });

  it('tells a team a question moved to it, and leads to the request', () => {
    const rendered = getActivityEventDefinition('support.request.routed')!.render(
      makeEvent('support.request.routed', {
        orgSlug: 'academy',
        supportRequestId: 'r1',
        category: 'billing',
        teamName: 'Billing',
        requesterName: 'Pat',
      }),
    );
    expect(rendered.headline.primary).toBe('A question moved to Billing');
    expect(rendered.summary).toBe(
      'Pat’s question about Payments and invoices is now with Billing, with nobody picked to answer it.',
    );
    expect(rendered.actionButton?.href).toBe('/academy/admin/support/r1');
  });

  it('tells a parent who their contact is, and leads them Home', () => {
    const rendered = getActivityEventDefinition('staff.contact.changed')!.render(
      makeEvent('staff.contact.changed', { orgSlug: 'academy', contactName: 'Lee' }),
    );
    expect(rendered.headline.primary).toBe('Lee is now your contact');
    expect(rendered.actionButton?.href).toBe('/academy');
  });

  it('only sets session expanded content when payload content exists', () => {
    const reminderDefinition = getActivityEventDefinition('session.reminder.sent');
    const feedbackDefinition = getActivityEventDefinition(
      'session.feedback_request.sent',
    );

    const reminder = reminderDefinition!.render(
      makeEvent('session.reminder.sent', {
        joinDetails: 'Join with the class Zoom link.',
      }),
    );
    const feedback = feedbackDefinition!.render(
      makeEvent('session.feedback_request.sent', {
        feedbackPrompt: 'Rate the session and leave a note.',
      }),
    );

    expect(reminder.expandedContent).toBe('Join with the class Zoom link.');
    expect(feedback.expandedContent).toBe('Rate the session and leave a note.');
  });

  it.each([
    ['guardian', ['Rhea', 'Nico'], ['Ms. Denise'], [], 'For Rhea + 1 with Ms. Denise'],
    [
      'educator',
      ['Rhea', 'Nico', 'Ari', 'Sam'],
      ['Ms. Denise'],
      [],
      'With Rhea + 3 students',
    ],
    ['child', ['Rhea'], ['Ms. Denise', 'Mr. Lee'], [], 'With Ms. Denise + 1'],
    [
      'staff',
      ['Rhea', 'Nico', 'Ari'],
      ['Ms. Denise', 'Mr. Lee'],
      ['Hesh', 'Maya'],
      'Parent: Hesh + 1 · Student: Rhea + 2 · Teacher: Ms. Denise + 1',
    ],
  ])(
    'formats %s role context for session events',
    (viewerRole, studentNames, teacherNames, guardianNames, expected) => {
      const definition = getActivityEventDefinition('session.reminder.sent');
      const rendered = definition!.render(
        makeEvent('session.reminder.sent', {
          activityContext: {
            classTitle: 'Piano',
            contextTitle: 'Piano',
            viewerRole,
            viewerIsAdminStaff: viewerRole === 'staff',
            studentNames,
            viewerStudentNames: viewerRole === 'guardian' ? studentNames : [],
            teacherNames,
            guardianNames,
          },
        }),
      );

      expect(rendered.headline.secondary).toContain(expected);
    },
  );
});
