'use client';

import * as React from 'react';

const LessonTimeZoneContext = React.createContext<string | null>(null);

/** The viewer's display timezone for lesson times (their profile's, as the calendar shows). */
export function LessonTimeZoneProvider({
  timeZone,
  children,
}: {
  timeZone?: string | null;
  children: React.ReactNode;
}) {
  return (
    <LessonTimeZoneContext.Provider value={timeZone ?? null}>
      {children}
    </LessonTimeZoneContext.Provider>
  );
}

export function useLessonTimeZone() {
  return React.useContext(LessonTimeZoneContext);
}
