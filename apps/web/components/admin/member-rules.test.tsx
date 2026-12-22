import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  DEFAULT_ORG_MEMBER_POLICIES,
  type OrgMemberPoliciesVM,
} from '@iconicedu/shared-types';
import { MessagingRulesSection, SignupRulesSection } from './member-rules';

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('@iconicedu/web/lib/api/http-client', () => ({
  createApiClient: () => ({ get, put }),
}));
vi.mock('@iconicedu/web/lib/supabase/client', () => ({
  createSupabaseBrowserClient: () => ({}),
}));

const vm = (canEdit = { signup: true, messaging: true }): OrgMemberPoliciesVM => ({
  orgId: 'org-1',
  policies: DEFAULT_ORG_MEMBER_POLICIES,
  updatedAt: null,
  canEdit,
});

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue(vm());
  put.mockImplementation(async (_path: string, value: unknown) => ({
    ...vm(),
    policies: { ...DEFAULT_ORG_MEMBER_POLICIES, signup: value },
  }));
});

it('saves the sign-up rules as one section', async () => {
  const user = userEvent.setup();
  render(<SignupRulesSection orgId="org-1" />);
  const parents = await screen.findByLabelText('Parents');
  expect(get).toHaveBeenCalledWith('/org-member-policies/org-1');
  expect(parents).toHaveValue('open');

  await user.selectOptions(parents, 'invite_only');
  await user.click(screen.getByRole('button', { name: 'Save sign-up rules' }));

  expect(put).toHaveBeenCalledWith('/org-member-policies/org-1/signup', {
    ...DEFAULT_ORG_MEMBER_POLICIES.signup,
    parents: 'invite_only',
  });
});

it('shows the messaging rules read-only to a role that cannot change them', async () => {
  get.mockResolvedValue(vm({ signup: true, messaging: false }));
  render(<MessagingRulesSection orgId="org-1" />);
  const form = await screen.findByRole('form', { name: 'Messaging rules' });
  expect(
    within(form).getByText('Your role can see the messaging rules but not change them.'),
  ).toBeInTheDocument();
  expect(within(form).getByRole('switch', { name: /Tutors can message/ })).toBeDisabled();
  expect(within(form).getByLabelText('Students can start messages with')).toHaveValue(
    'tutors_and_family',
  );
});

it('says when the rules could not be loaded', async () => {
  get.mockRejectedValue(new Error('Member rules are not available yet.'));
  render(<MessagingRulesSection orgId="org-1" />);
  expect(
    await screen.findByText('Member rules are not available yet.'),
  ).toBeInTheDocument();
});

it('saves how long deleted messages are kept, 30 days unless changed', async () => {
  const user = userEvent.setup();
  render(<MessagingRulesSection orgId="org-1" />);
  const kept = await screen.findByLabelText('Keep deleted messages and edits for');
  expect(kept).toHaveValue('30');

  await user.selectOptions(kept, '90');
  await user.click(screen.getByRole('button', { name: 'Save messaging rules' }));

  expect(put).toHaveBeenCalledWith('/org-member-policies/org-1/messaging', {
    ...DEFAULT_ORG_MEMBER_POLICIES.messaging,
    deletedMessageRetentionDays: 90,
  });
});

it('chooses what parents see of their contacts, once dedicated staff is on', async () => {
  const user = userEvent.setup();
  const { unmount } = render(<MessagingRulesSection orgId="org-1" />);
  await screen.findByRole('form', { name: 'Messaging rules' });
  expect(screen.queryByLabelText('Parents see')).toBeNull();
  unmount();

  render(<MessagingRulesSection orgId="org-1" showFamilyContact />);
  const sees = await screen.findByLabelText('Parents see');
  // Shown through support until the academy chooses otherwise.
  expect(sees).toHaveValue('support');
  await user.selectOptions(sees, 'hidden');
  await user.click(screen.getByRole('button', { name: 'Save messaging rules' }));
  expect(put).toHaveBeenCalledWith('/org-member-policies/org-1/messaging', {
    ...DEFAULT_ORG_MEMBER_POLICIES.messaging,
    familyContact: 'hidden',
  });
});
