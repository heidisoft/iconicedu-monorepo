import { auditChanges, describeAuditEvent, humanizeAction } from './audit-describe';

describe('describeAuditEvent', () => {
  it('falls back to someone and to the raw action', () => {
    const names = new Map<string, string>();
    expect(
      describeAuditEvent(
        {
          action: 'role.removed',
          target_type: 'account',
          target_id: 'x',
          details: { roleKey: 'admin' },
        },
        names,
      ),
    ).toBe('Removed Admin from someone');
    expect(
      describeAuditEvent(
        { action: 'something.new', target_type: null, target_id: null, details: null },
        names,
      ),
    ).toBe('New');
  });

  it('describes what was done about a report without giving the reason', () => {
    const describeOne = (action: string, details: Record<string, unknown> = {}) =>
      describeAuditEvent(
        { action, target_type: 'account', target_id: 'x', details },
        new Map([['x', 'Sam']]),
      );
    expect(describeOne('member.posting_paused', { hours: 24 })).toBe(
      'Paused posting for Sam for 1 day',
    );
    expect(describeOne('member.suspended')).toBe('Suspended Sam');
    expect(describeOne('message.moderated', { reportId: 'r' })).toBe(
      'Removed a reported message',
    );
    expect(describeOne('message_report.closed', { outcome: 'dismissed' })).toBe(
      'Closed a message report without action',
    );
  });

  it('names an audited channel, and the people in an audited private conversation', () => {
    const describeOne = (details: Record<string, unknown>) =>
      describeAuditEvent(
        {
          action: 'conversation.audited',
          target_type: 'channel',
          target_id: 'c',
          details: { reason: 'A parent asked', ...details },
        },
        new Map(),
      );
    expect(describeOne({ title: 'Grade 4 maths' })).toBe(
      'Audited the messages in Grade 4 maths. Reason: A parent asked',
    );
    expect(describeOne({ participants: ['Mia', 'Tam'] })).toBe(
      'Read the private messages of Mia, Tam. Reason: A parent asked',
    );
  });

  it('names a change to the classroom defaults', () => {
    expect(
      describeAuditEvent(
        {
          action: 'classroom_defaults.updated',
          target_type: 'classroom_defaults',
          target_id: 'org',
          details: {},
        },
        new Map(),
      ),
    ).toBe('Changed the classroom defaults');
  });
});

describe('tutor option changes', () => {
  const event = (details: Record<string, unknown>, enabled: unknown) =>
    describeAuditEvent(
      {
        action: 'tutor_options.updated',
        target_type: 'tutor',
        target_id: 't',
        details: { option: 'move_lessons', ...details },
        after_values: { enabled },
      },
      new Map(),
    );

  it('says what was turned on or off, and for whom', () => {
    expect(event({ tutorName: 'Tia', subjectName: 'Maths' }, false)).toBe(
      'Turned off move lessons for Tia in Maths',
    );
    expect(event({ subjectName: 'Art' }, true)).toBe('Turned on move lessons for Art');
    expect(event({}, true)).toBe('Turned on move lessons for every tutor');
    expect(event({ tutorName: 'Tia' }, null)).toBe(
      'Set move lessons for Tia to follow the wider setting',
    );
  });
});

describe('tutor invitation links', () => {
  const event = (action: string, details: Record<string, unknown>) =>
    describeAuditEvent(
      { action, target_type: 'tutor', target_id: 't', details, after_values: null },
      new Map(),
    );

  it('says whose link was created, replaced or turned off', () => {
    expect(event('tutor_link.issued', { tutorName: 'Tia', replacedCodeId: null })).toBe(
      'Created Tia’s invitation link',
    );
    expect(event('tutor_link.issued', { tutorName: 'Tia', replacedCodeId: 'c' })).toBe(
      'Replaced Tia’s invitation link',
    );
    expect(event('tutor_link.revoked', { tutorName: 'Tia' })).toBe(
      'Turned off Tia’s invitation link',
    );
  });
});

describe('describing other events', () => {
  const describeOne = (action: string, details: Record<string, unknown> = {}) =>
    describeAuditEvent(
      { action, target_type: null, target_id: null, details },
      new Map(),
    );

  it('names billing actions in plain words', () => {
    expect(describeOne('billing.payment_method_removed')).toBe('Payment method removed');
    expect(humanizeAction('billing.ledger_staff_adjustment_posted')).toBe(
      'Ledger staff adjustment posted',
    );
  });

  it('lists the profile fields that changed', () => {
    expect(
      describeOne('profile.updated', {
        table: 'profiles',
        fields: ['display_name', 'timezone'],
      }),
    ).toBe('Changed a profile: display name, timezone');
    expect(describeOne('profile.created', { table: 'families' })).toBe('Added a family');
  });

  it('describes changes to a family’s people', () => {
    expect(
      describeOne('family.person_updated', {
        name: 'Ana',
        fields: ['firstName', 'phoneE164'],
      }),
    ).toMatch(/^Changed .*Ana.*: first name, phone$/);
    expect(describeOne('family.person_added', { name: 'Maya', role: 'child' })).toMatch(
      /^Added .*Maya.* to the family as a child$/,
    );
    expect(describeOne('family.person_removed', { name: 'Leo' })).toMatch(
      /^Removed .*Leo/,
    );
    const pair = { guardianName: 'Ana', childName: 'Maya' };
    expect(
      describeOne('family.relation_changed', { ...pair, relation: 'legal_guardian' }),
    ).toMatch(/related: legal guardian$/);
    expect(describeOne('family.relation_changed', { ...pair, relation: null })).toMatch(
      /^Unlinked/,
    );
  });

  it('describes an add-on being switched', () => {
    expect(
      describeOne('org_add_on.changed', {
        addOn: 'tutor_gifts',
        before: false,
        after: true,
      }),
    ).toBe('Turned on Tutor gifts');
    expect(
      describeOne('org_add_on.changed', {
        addOn: 'assessments',
        before: true,
        after: false,
      }),
    ).toBe('Turned off Assessments');
    expect(
      describeOne('org_add_on.changed', {
        addOn: 'lesson_self_service',
        before: true,
        after: true,
        optionsBefore: {},
        optionsAfter: { tutors: false },
      }),
    ).toBe('Turned off Self-service lesson changes for tutors');
  });

  it('describes live session actions', () => {
    expect(
      describeOne('live_session.mute_participant', { targetDisplayName: 'Ana' }),
    ).toBe('Muted Ana in a live session');
  });
});

describe('auditChanges', () => {
  it('lists only the fields that differ', () => {
    expect(
      auditChanges(
        { price: 10, currency: 'USD' },
        { price: 12, currency: 'USD', label: 'New' },
      ),
    ).toEqual([
      { field: 'price', before: 10, after: 12 },
      { field: 'label', before: null, after: 'New' },
    ]);
  });

  it('says what a team was given and what was taken away, by name', () => {
    const describeTeam = (details: Record<string, unknown>) =>
      describeAuditEvent(
        {
          action: 'staff_team.permissions_changed',
          target_type: 'staff_team',
          target_id: 't',
          details,
        },
        new Map(),
      );
    expect(
      describeTeam({
        name: 'North pod',
        added: 'classrooms.view, classrooms.attendance',
        removed: 'classrooms.schedule',
      }),
    ).toBe(
      'Changed what the staff team North pod may do: gave it View classrooms, Attendance; took away Change schedules',
    );
    expect(describeTeam({ name: 'North pod', kind: 'home' })).toBe(
      'Changed the kind of the staff team North pod',
    );
  });

  it('treats missing snapshots as empty', () => {
    expect(auditChanges(null, undefined)).toEqual([]);
  });
});
