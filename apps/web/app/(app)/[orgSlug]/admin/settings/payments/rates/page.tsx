import { PaymentSettingsPage } from '../payment-settings-page';

export const metadata = { title: 'Admin · Rates and pricing' };

export default function Page({ params }: { params: Promise<{ orgSlug: string }> }) {
  return PaymentSettingsPage({ params, section: 'rates' });
}
