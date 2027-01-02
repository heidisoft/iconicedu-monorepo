import { PaymentSettingsPage } from '../payment-settings-page';

export const metadata = { title: 'Admin · Class offering' };

export default function Page({ params }: { params: Promise<{ orgSlug: string }> }) {
  return PaymentSettingsPage({ params, section: 'offerings' });
}
