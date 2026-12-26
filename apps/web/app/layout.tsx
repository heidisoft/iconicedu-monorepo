import { WebReferralFlowBoundary } from '@iconicedu/web/lib/referrals/referral-flow-boundary';
import type { CSSProperties, ReactNode } from 'react';
import { Suspense } from 'react';
import '@iconicedu/ui-web/styles.css';
import { ThemeProvider, Toaster } from '@iconicedu/ui-web';
import { SpeedInsights } from '@vercel/speed-insights/next';
import { PostHogPageView } from '@iconicedu/web/components/analytics-provider';
import { NextAppLinkProvider } from '@iconicedu/web/components/next-app-link-provider';

export { metadata } from './layout.metadata';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      style={
        {
          ['--font-sans' as string]:
            'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
        } as CSSProperties
      }
    >
      <body className="bg-background text-foreground">
        <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
          <Suspense fallback={null}>
            <WebReferralFlowBoundary />
            <PostHogPageView />
          </Suspense>
          <NextAppLinkProvider>{children}</NextAppLinkProvider>
          <Toaster />
          <SpeedInsights />
        </ThemeProvider>
      </body>
    </html>
  );
}
