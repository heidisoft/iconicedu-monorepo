'use client';

import * as React from 'react';

export type AppLinkProps = React.AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
};

type AppLinkComponent = React.ComponentType<
  AppLinkProps & { ref?: React.Ref<HTMLAnchorElement> }
>;

const AppLinkContext = React.createContext<AppLinkComponent | null>(null);

/**
 * Lets the host app give ui-web its router link (in the web app, `next/link`), so
 * in-app navigation in shared components is a client-side route change rather than
 * a full page load. Without a provider, links render as plain anchors.
 */
export function AppLinkProvider({
  component,
  children,
}: {
  component: AppLinkComponent;
  children: React.ReactNode;
}) {
  return <AppLinkContext.Provider value={component}>{children}</AppLinkContext.Provider>;
}

/** An in-app link: the provided router link, or a plain anchor. */
export const AppLink = React.forwardRef<HTMLAnchorElement, AppLinkProps>(
  function AppLink(props, ref) {
    const Component = React.useContext(AppLinkContext);
    if (Component) {
      return <Component ref={ref} {...props} />;
    }
    return <a ref={ref} {...props} />;
  },
);
