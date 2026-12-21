'use client';

import * as React from 'react';
import {
  DELETED_MESSAGE_RETENTION_DAYS,
  FAMILY_CONTACT_RULES,
  PARENT_SIGNUP_RULES,
  STAFF_SIGNUP_RULES,
  STUDENT_DIRECT_MESSAGE_RULES,
  TUTOR_SIGNUP_RULES,
  type DeletedMessageRetentionDays,
  type OrgMemberPolicies,
  type OrgMemberPoliciesVM,
  type OrgMemberPolicySection,
  type ParentSignupRule,
  type StaffSignupRule,
  type StudentDirectMessageRule,
  type TutorSignupRule,
} from '@iconicedu/shared-types';
import { Switch, toast } from '@iconicedu/ui-web';
import {
  AdminField,
  AdminFormActions,
  AdminNativeSelect,
  AdminSubmitButton,
  AdminSwitchField,
} from '@iconicedu/web/components/admin/admin-form';
import {
  AdminEditorCard,
  AdminEditorPanel,
} from '@iconicedu/web/components/admin/admin-editor-tabs';
import { AdminFieldsCardSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';
import { FAMILY_CONTACT_LABELS } from '@iconicedu/web/components/admin/family-contact-setting';
import { PermissionFieldset } from '@iconicedu/web/components/admin/permission-fieldset';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';

const PARENT_LABELS: Record<ParentSignupRule, string> = {
  open: 'Anyone can join',
  approval: 'Join, then wait for approval',
  invite_only: 'Only when another family invites them',
  closed: 'Closed: staff add parents',
};
const TUTOR_LABELS: Record<TutorSignupRule, string> = {
  approval: 'Apply, then wait for approval',
  invite_only: 'By invitation only',
  closed: 'Closed: staff add tutors',
};
const STAFF_LABELS: Record<StaffSignupRule, string> = {
  access_code: 'With the staff access code or an allowed email',
  invite_only: 'By invitation only',
};
const STUDENT_DM_LABELS: Record<StudentDirectMessageRule, string> = {
  anyone: 'Anyone in their classes, and their own parents',
  tutors_and_family: 'Their tutors and their own parents',
  none: 'Nobody: students only reply in class and group chats',
};

/** The organization's member rules, loaded once and saved a section at a time. */
function useMemberPolicies(orgId: string) {
  const supabase = React.useMemo(() => createSupabaseBrowserClient(), []);
  const [data, setData] = React.useState<OrgMemberPoliciesVM | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    createApiClient(supabase)
      .get<OrgMemberPoliciesVM>(`/org-member-policies/${encodeURIComponent(orgId)}`)
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLoadError(
            error instanceof Error ? error.message : 'Could not load the rules.',
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [orgId, supabase]);

  const save = React.useCallback(
    async <S extends OrgMemberPolicySection>(section: S, value: OrgMemberPolicies[S]) => {
      const result = await createApiClient(supabase).put<OrgMemberPoliciesVM>(
        `/org-member-policies/${encodeURIComponent(orgId)}/${section}`,
        value,
      );
      setData(result);
      return result;
    },
    [orgId, supabase],
  );

  return { data, loadError, save };
}

function RulesLoading({ label }: { label: string }) {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      <AdminFieldsCardSkeleton fields={3} />
    </div>
  );
}

function RuleSelect<T extends string>({
  id,
  label,
  description,
  value,
  options,
  labels,
  onChange,
}: {
  id: string;
  label: string;
  description?: string;
  value: T;
  options: readonly T[];
  labels: Record<T, string>;
  onChange: (value: T) => void;
}) {
  return (
    <AdminField id={id} label={label} description={description}>
      <AdminNativeSelect
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
      >
        {options.map((option) => (
          <option key={option} value={option}>
            {labels[option]}
          </option>
        ))}
      </AdminNativeSelect>
    </AdminField>
  );
}

/** Settings → Sign-up & joining. */
export function SignupRulesSection({ orgId }: { orgId: string }) {
  const { data, loadError, save } = useMemberPolicies(orgId);
  const [draft, setDraft] = React.useState<OrgMemberPolicies['signup'] | null>(null);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (data) setDraft(data.policies.signup);
  }, [data]);

  if (loadError) return <p className="text-sm text-destructive">{loadError}</p>;
  if (!data || !draft) return <RulesLoading label="Loading sign-up rules…" />;

  const update = (patch: Partial<OrgMemberPolicies['signup']>) =>
    setDraft((current) => (current ? { ...current, ...patch } : current));

  return (
    <AdminEditorPanel
      title="Who can join"
      description="What happens when someone signs up to this organization and picks a role. People you invite from Users can always join."
    >
      <form
        className="flex flex-col gap-4"
        aria-label="Sign-up rules"
        onSubmit={async (event) => {
          event.preventDefault();
          setSaving(true);
          try {
            await save('signup', draft);
            toast.success('Sign-up rules saved');
          } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Could not save.');
          } finally {
            setSaving(false);
          }
        }}
      >
        <PermissionFieldset
          allowed={data.canEdit.signup}
          reason="Your role can see the sign-up rules but not change them."
        >
          <AdminEditorCard title="Roles" bodyClassName="flex flex-col gap-4">
            <RuleSelect
              id="signup-parents"
              label="Parents"
              value={draft.parents}
              options={PARENT_SIGNUP_RULES}
              labels={PARENT_LABELS}
              onChange={(parents) => update({ parents })}
            />
            <RuleSelect
              id="signup-tutors"
              label="Tutors"
              description="Tutors who apply wait for staff to approve them."
              value={draft.tutors}
              options={TUTOR_SIGNUP_RULES}
              labels={TUTOR_LABELS}
              onChange={(tutors) => update({ tutors })}
            />
            <RuleSelect
              id="signup-staff"
              label="Staff"
              value={draft.staff}
              options={STAFF_SIGNUP_RULES}
              labels={STAFF_LABELS}
              onChange={(staff) => update({ staff })}
            />
          </AdminEditorCard>
          <AdminFormActions>
            <AdminSubmitButton pending={saving}>Save sign-up rules</AdminSubmitButton>
          </AdminFormActions>
        </PermissionFieldset>
      </form>
    </AdminEditorPanel>
  );
}

/** Settings → Messaging: who may start direct messages, and student attachments. */
export function MessagingRulesSection({
  orgId,
  showFamilyContact = false,
}: {
  orgId: string;
  /** With dedicated staff on. */
  showFamilyContact?: boolean;
}) {
  const { data, loadError, save } = useMemberPolicies(orgId);
  const [draft, setDraft] = React.useState<OrgMemberPolicies['messaging'] | null>(null);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (data) setDraft(data.policies.messaging);
  }, [data]);

  if (loadError) return <p className="text-sm text-destructive">{loadError}</p>;
  if (!data || !draft) return <RulesLoading label="Loading messaging rules…" />;

  const update = (patch: Partial<OrgMemberPolicies['messaging']>) =>
    setDraft((current) => (current ? { ...current, ...patch } : current));

  return (
    <AdminEditorPanel
      title="Messaging rules"
      description="Who may start a direct message. Conversations that already exist stay open; staff can always message anyone."
    >
      <form
        className="flex flex-col gap-4"
        aria-label="Messaging rules"
        onSubmit={async (event) => {
          event.preventDefault();
          setSaving(true);
          try {
            await save('messaging', draft);
            toast.success('Messaging rules saved');
          } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Could not save.');
          } finally {
            setSaving(false);
          }
        }}
      >
        <PermissionFieldset
          allowed={data.canEdit.messaging}
          reason="Your role can see the messaging rules but not change them."
        >
          <AdminEditorCard title="Direct messages" bodyClassName="flex flex-col gap-4">
            <AdminSwitchField
              id="rules-tutor-dms"
              label="Tutors can message each other"
              description="Tutors always reach the students and parents of their active classes."
            >
              <Switch
                id="rules-tutor-dms"
                checked={draft.tutorDirectMessages}
                onCheckedChange={(tutorDirectMessages) => update({ tutorDirectMessages })}
              />
            </AdminSwitchField>
            <RuleSelect
              id="rules-student-dms"
              label="Students can start messages with"
              value={draft.studentDirectMessages}
              options={STUDENT_DIRECT_MESSAGE_RULES}
              labels={STUDENT_DM_LABELS}
              onChange={(studentDirectMessages) => update({ studentDirectMessages })}
            />
            <AdminSwitchField
              id="rules-student-files"
              label="Students can send files"
              description="Photos and documents in any conversation."
            >
              <Switch
                id="rules-student-files"
                checked={draft.studentAttachments}
                onCheckedChange={(studentAttachments) => update({ studentAttachments })}
              />
            </AdminSwitchField>
          </AdminEditorCard>
          {showFamilyContact ? (
            <AdminEditorCard title="Family contacts" bodyClassName="flex flex-col gap-4">
              <RuleSelect
                id="rules-family-contact"
                label="Parents see"
                description="The staff who lead their family and their children’s classrooms, by name and photo. A family or classroom can have its own choice, under Dedicated staff. Tell staff before you show their names."
                value={draft.familyContact}
                options={FAMILY_CONTACT_RULES}
                labels={FAMILY_CONTACT_LABELS}
                onChange={(familyContact) => update({ familyContact })}
              />
            </AdminEditorCard>
          ) : null}
          <AdminEditorCard title="Safeguarding" bodyClassName="flex flex-col gap-4">
            <AdminField
              id="rules-message-retention"
              label="Keep deleted messages and edits for"
              description="People see a deleted message disappear at once. Staff who may audit direct messages can still read it for this long, then it is erased for good. A shorter time takes effect that night."
            >
              <AdminNativeSelect
                id="rules-message-retention"
                value={draft.deletedMessageRetentionDays}
                onChange={(event) =>
                  update({
                    deletedMessageRetentionDays: Number(
                      event.target.value,
                    ) as DeletedMessageRetentionDays,
                  })
                }
              >
                {DELETED_MESSAGE_RETENTION_DAYS.map((days) => (
                  <option key={days} value={days}>
                    {days === 365 ? '1 year' : `${days} days`}
                  </option>
                ))}
              </AdminNativeSelect>
            </AdminField>
          </AdminEditorCard>
          <AdminFormActions>
            <AdminSubmitButton pending={saving}>Save messaging rules</AdminSubmitButton>
          </AdminFormActions>
        </PermissionFieldset>
      </form>
    </AdminEditorPanel>
  );
}
