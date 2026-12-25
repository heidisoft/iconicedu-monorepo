import { Suspense } from 'react';
import { notFound } from 'next/navigation';

import { PaymentProvidersSettings } from '@iconicedu/web/app/(app)/[orgSlug]/admin/settings/payments/payment-providers-settings';
import {
  AdminPageHeading,
  AdminPageShell,
} from '@iconicedu/web/components/admin/admin-page-layout';
import { requireAdminOrgContext } from '@iconicedu/web/lib/admin/require-admin-org-context';
import { buildOrgBySlug } from '@iconicedu/web/lib/org/builders/org.builder';
import { createSupabaseServerClient } from '@iconicedu/web/lib/supabase/server';
import { BillingAudit } from './billing-audit';
import { BillingSettingsEditor } from './billing-settings-editor';
import {
  BILLING_SECTIONS,
  type PaymentSettingsSection,
} from './payment-settings-sections';
import { AdminAreaMenu } from '@iconicedu/web/components/admin/admin-area-menu';
import { enableFamilyCardFee, enableFamilyCurrencies } from '@iconicedu/web/flags';

export async function PaymentSettingsPage({
  params,
  section,
}: {
  params: Promise<{ orgSlug: string }>;
  section: PaymentSettingsSection;
}) {
  const { orgSlug } = await params;
  const supabase = await createSupabaseServerClient();
  const org = await buildOrgBySlug(supabase, orgSlug);
  if (!org) notFound();

  const adminContext = await requireAdminOrgContext(org.id, {
    permission: 'billing.settings',
  });
  if (!adminContext.ok) notFound();

  const selectedBillingSection = BILLING_SECTIONS.find(({ id }) => id === section);
  // ADR-035: the card fee page exists only while its flag is on for this organization.
  if (
    section === 'card-fees' &&
    !(await enableFamilyCardFee.run({ identify: { orgId: org.id } }))
  )
    notFound();
  if (
    section === 'currencies' &&
    !(await enableFamilyCurrencies.run({ identify: { orgId: org.id } }))
  )
    notFound();

  const stripeTax = section === 'tax';

  const title =
    selectedBillingSection?.label ??
    (section === 'audit' ? 'Audit log' : 'Payment methods');

  return (
    <AdminPageShell
      title={title}
      menu={<AdminAreaMenu area="settings" activeId={section} />}
    >
      <AdminPageHeading
        title={title}
        description={
          section === 'methods'
            ? 'Choose how families pay your organisation. Changes are recorded in the billing audit log.'
            : undefined
        }
      />
      {section === 'methods' && (
        <Suspense>
          <PaymentProvidersSettings orgId={org.id} orgSlug={org.slug ?? orgSlug} />
        </Suspense>
      )}
      {selectedBillingSection && (
        <BillingSettingsEditor
          key={selectedBillingSection.id}
          orgId={org.id}
          section={selectedBillingSection.id}
          stripeTax={stripeTax}
        />
      )}
      {section === 'audit' && <BillingAudit orgId={org.id} />}
    </AdminPageShell>
  );
}
