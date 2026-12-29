'use client';

import { useCallback, useState } from 'react';
import { AdminFormStatus } from '@iconicedu/web/components/admin/admin-form';
import { ApiHttpError } from '@iconicedu/web/lib/api/http-client';

/** The API's own message when it gives one (validation, conflicts), else a fallback. */
export function actionError(error: unknown, fallback: string) {
  if (error instanceof ApiHttpError && error.status < 500 && error.message) {
    return error.message;
  }
  return fallback;
}

/**
 * One staff action at a time per panel: tracks busy state, the last error and
 * a confirmation message, so every panel reports outcomes the same way.
 */
export function useStaffAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const run = useCallback(
    async <T,>(
      action: () => Promise<T>,
      messages: {
        fallback: string;
        done?: string | ((result: T) => string);
        /** A reload after an action: keep that action's confirmation on screen. */
        keepMessages?: boolean;
      },
    ): Promise<T | undefined> => {
      setBusy(true);
      if (!messages.keepMessages) {
        setError('');
        setNotice('');
      }
      try {
        const result = await action();
        if (messages.done) {
          setNotice(
            typeof messages.done === 'function' ? messages.done(result) : messages.done,
          );
        }
        return result;
      } catch (caught) {
        setError(actionError(caught, messages.fallback));
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  /** Drops the last outcome, for example when a form opens. */
  const clear = useCallback(() => {
    setError('');
    setNotice('');
  }, []);

  return { busy, error, notice, run, clear };
}

/** The staff panels' result line: the shared admin form status. */
export function ActionStatus({ error, notice }: { error: string; notice: string }) {
  return <AdminFormStatus error={error} notice={notice} />;
}
