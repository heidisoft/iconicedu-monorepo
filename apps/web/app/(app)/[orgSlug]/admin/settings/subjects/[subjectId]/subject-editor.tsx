'use client';

import * as React from 'react';
import Link from 'next/link';
import type { OrgSubjectCatalogItemVM, SubjectSetupGap } from '@iconicedu/shared-types';
import { Badge, Button, Input, toast } from '@iconicedu/ui-web';
import {
  ADMIN_EDITOR_FIELD_GRID,
  AdminEditorCard,
  AdminEditorPanel,
} from '@iconicedu/web/components/admin/admin-editor-tabs';
import {
  AdminField,
  AdminFormActions,
  AdminFormStatus,
  AdminSubmitButton,
} from '@iconicedu/web/components/admin/admin-form';
import { AdminPageHeading } from '@iconicedu/web/components/admin/admin-page-layout';
import { AdminListSkeleton } from '@iconicedu/web/components/admin/admin-skeletons';
import { createApiClient } from '@iconicedu/web/lib/api/http-client';
import { tutorRatesAdminApi } from '@iconicedu/web/lib/booking/tutor-booking.api';
import { createSupabaseBrowserClient } from '@iconicedu/web/lib/supabase/client';
import { normalizeSubjectKey } from '@iconicedu/web/lib/subjects/utils';
import { PriceTableSection } from '../../../price-table-section';
import { ClassOfferingSection } from '../../payments/class-offering-section';
import { RateRangeSection } from '../../payments/pricing-sections';
import { useBillingSettings } from '../../payments/use-billing-settings';
import { useCanPriceSubjects } from '../subject-access';
import { listSubjects, updateSubject } from '../subject-catalog-client';
import { formatUsageLabel } from '../subject-catalog-settings-dashboard';

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

/**
 * Everything about one subject. Details, tutor pay, family price and class offering
 * each save on their own, so a rename never publishes a price. People without the
 * billing settings permission see the details only.
 */
export function SubjectEditor({
  orgId,
  orgSlug,
  subjectId,
}: {
  orgId: string;
  orgSlug: string;
  subjectId: string;
}) {
  const admin = `/${orgSlug}/admin`;
  const canPrice = useCanPriceSubjects();
  const { load, publish, refresh } = useBillingSettings(orgId, canPrice);
  const prices = React.useMemo(
    () => tutorRatesAdminApi(createApiClient(createSupabaseBrowserClient()), orgId),
    [orgId],
  );
  /** Undefined while loading; null when the subject does not exist. */
  const [subject, setSubject] = React.useState<OrgSubjectCatalogItemVM | null>();
  const [error, setError] = React.useState<string | null>(null);

  const loadSubject = React.useCallback(async () => {
    try {
      const items = await listSubjects(orgId);
      setSubject(items.find((item) => item.id === subjectId) ?? null);
    } catch (failure) {
      setError(messageOf(failure, 'Failed to load this subject.'));
    }
  }, [orgId, subjectId]);

  React.useEffect(() => {
    void loadSubject();
  }, [loadSubject]);

  const back = { href: `${admin}/settings/subjects`, label: 'Subjects' };
  if (error || subject === null)
    return (
      <>
        <AdminPageHeading back={back} title="Subject" />
        <p role="alert">{error ?? 'This subject doesn’t exist.'}</p>
      </>
    );
  if (!subject)
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">Loading subject…</span>
        <AdminListSkeleton rows={4} columns={3} />
      </div>
    );

  // What is missing can change with the name or status, so both are read again.
  const changed = async () => {
    await Promise.all([loadSubject(), canPrice ? refresh() : undefined]);
  };
  const data = load.kind === 'ready' ? load.data : null;
  const missing = data?.subjects.find(({ id }) => id === subjectId)?.missing ?? [];
  /** The currencies this academy pays tutors in or bills families in. */
  const payCurrencies = data
    ? [
        ...new Set([
          ...data.pricingDefaults
            .filter((row) => row.kind.endsWith('_rate'))
            .map((row) => row.currency),
          ...data.rateBounds.map((row) => row.currency),
          ...(data.familyCurrencies?.currencies ?? [])
            .filter((row) => row.enabled)
            .map((row) => row.currency),
        ]),
      ]
    : [];
  const pricing = data?.currency
    ? { data, currency: data.currency, subjectId, publish, readOnly: !subject.isActive }
    : null;

  return (
    <>
      <AdminPageHeading
        back={back}
        title={subject.subject}
        description={formatUsageLabel(subject)}
        badges={
          <Badge variant={subject.isActive ? 'secondary' : 'outline'}>
            {subject.isActive ? 'Active' : 'Hidden'}
          </Badge>
        }
        actions={<StatusButton orgId={orgId} subject={subject} onChanged={changed} />}
      />
      {data && subject.isActive && <SetupChecklist admin={admin} missing={missing} />}
      <DetailsForm
        // A saved change comes back as the new starting values.
        key={subject.updatedAt}
        orgId={orgId}
        subject={subject}
        onSaved={changed}
      />
      {canPrice && load.kind === 'loading' && (
        <div role="status" aria-busy="true">
          <span className="sr-only">Loading pricing…</span>
          <AdminListSkeleton rows={3} columns={3} />
        </div>
      )}
      {canPrice && load.kind === 'error' && <p role="alert">{load.message}</p>}
      {data && !subject.isActive && (
        <p className="text-sm text-muted-foreground">
          This subject is hidden. Restore it to change its prices or class offering.
        </p>
      )}
      {data && !pricing && (
        <p className="text-sm text-muted-foreground">
          Rates and margins need a currency.{' '}
          <Link
            className="text-primary hover:underline"
            href={`${admin}/settings/payments/billing`}
          >
            Set up billing rules
          </Link>{' '}
          first.
        </p>
      )}
      {pricing && (
        <>
          <div id="tutor-pay" className="grid scroll-mt-6 gap-8">
            {subject.isActive && (
              <AdminEditorPanel
                title="Default prices"
                description="What tutors of this subject are paid and what families pay for an hour, for tutors without their own prices. Add rows where some grades cost something else. A class already booked keeps its price."
              >
                <PriceTableSection
                  of={{ subjectId }}
                  client={prices}
                  canEdit
                  payCurrencies={payCurrencies}
                  onSaved={refresh}
                />
              </AdminEditorPanel>
            )}
            <RateRangeSection {...pricing} />
          </div>
        </>
      )}
      {data && (
        <div id="class-offering" className="scroll-mt-6">
          <ClassOfferingSection
            data={data}
            subjectId={subjectId}
            publish={publish}
            readOnly={!subject.isActive}
          />
        </div>
      )}
    </>
  );
}

/** What stops families booking, worked out by the API, each with where to fix it. */
function SetupChecklist({
  admin,
  missing,
}: {
  admin: string;
  missing: SubjectSetupGap[];
}) {
  if (!missing.length)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Families can book this subject.
      </p>
    );
  const steps: Record<SubjectSetupGap, { label: string; href: string }> = {
    billing_rules: {
      label: 'Set up billing rules, with a currency and timezone',
      href: `${admin}/settings/payments/billing`,
    },
    academy_margin: {
      label: 'Set the academy’s family pricing, even if this subject has its own',
      href: `${admin}/settings/payments/rates`,
    },
    default_rate: { label: 'Set a default tutor rate', href: '#tutor-pay' },
    class_offering: {
      label: 'Set a class offering, here or for all subjects',
      href: '#class-offering',
    },
    meeting_provider: {
      label: 'Choose a default meeting provider for classrooms',
      href: `${admin}/settings/classrooms`,
    },
    tutor: {
      label: 'Add an active tutor who teaches it and has one-to-one availability',
      href: `${admin}/users/tutors`,
    },
  };
  return (
    <AdminEditorCard
      title="Families can’t book this subject yet"
      description="Still needed today. Settings scheduled for later count from their start date."
    >
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {missing.map((gap) => (
          <li key={gap}>
            <Link className="text-primary hover:underline" href={steps[gap].href}>
              {steps[gap].label}
            </Link>
          </li>
        ))}
      </ul>
    </AdminEditorCard>
  );
}

function StatusButton({
  orgId,
  subject,
  onChanged,
}: {
  orgId: string;
  subject: OrgSubjectCatalogItemVM;
  onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = React.useState(false);
  const isActive = !subject.isActive;
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={busy}
      aria-busy={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await updateSubject({ orgId, subjectId: subject.id, isActive });
          await onChanged();
          toast.success(
            isActive ? 'Subject restored' : 'Subject hidden from new selections',
          );
        } catch (failure) {
          toast.error(messageOf(failure, 'Failed to update subject.'));
        } finally {
          setBusy(false);
        }
      }}
    >
      {isActive ? 'Restore' : 'Hide from new selections'}
    </Button>
  );
}

function DetailsForm({
  orgId,
  subject,
  onSaved,
}: {
  orgId: string;
  subject: OrgSubjectCatalogItemVM;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = React.useState(subject.subject);
  const [key, setKey] = React.useState(subject.subjectKey);
  const [keyEdited, setKeyEdited] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const unchanged = name === subject.subject && key === subject.subjectKey;

  return (
    <AdminEditorCard title="Details">
      <form
        aria-label="Subject details"
        className="space-y-4"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await updateSubject({
              orgId,
              subjectId: subject.id,
              subject: name,
              subjectKey: key,
            });
            await onSaved();
            toast.success('Subject saved');
          } catch (failure) {
            setError(messageOf(failure, 'Failed to save this subject.'));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className={ADMIN_EDITOR_FIELD_GRID}>
          <AdminField
            id="subject-name"
            label="Subject name"
            description="Renaming updates every place that uses it."
            required
          >
            <Input
              id="subject-name"
              value={name}
              required
              onChange={(event) => {
                setName(event.target.value);
                if (!keyEdited) setKey(normalizeSubjectKey(event.target.value));
              }}
            />
          </AdminField>
          <AdminField
            id="subject-key"
            label="Machine name"
            description="Follows the name. Tutors are matched to the subject by it, so families can’t book if it differs."
          >
            <Input
              id="subject-key"
              className="font-mono"
              value={key}
              onChange={(event) => {
                setKey(event.target.value);
                setKeyEdited(true);
              }}
            />
          </AdminField>
        </div>
        <AdminFormStatus error={error} />
        <AdminFormActions>
          <AdminSubmitButton
            pending={busy}
            disabled={unchanged || !name.trim() || !normalizeSubjectKey(key)}
          >
            Save details
          </AdminSubmitButton>
        </AdminFormActions>
      </form>
    </AdminEditorCard>
  );
}
