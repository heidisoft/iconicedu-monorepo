type SearchParamValue = string | string[] | undefined;

const ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

function firstId(value: SearchParamValue): string | null {
  const resolved = Array.isArray(value) ? value[0] : value;
  return resolved && ID_PATTERN.test(resolved) ? resolved : null;
}

/**
 * Reads the `?thread=` and `?message=` parameters that thread-reply
 * notification links add, ignoring anything that is not an ID. Only used when
 * `enableThreadReplyFocus` is on; a reply ID without a thread is ignored.
 */
export function resolveThreadReplyFocusParams(
  searchParams: Record<string, SearchParamValue> | undefined,
  enabled: boolean,
): { focusThreadId: string | null; focusReplyId: string | null } {
  const focusThreadId = enabled ? firstId(searchParams?.thread) : null;
  return {
    focusThreadId,
    focusReplyId: focusThreadId ? firstId(searchParams?.message) : null,
  };
}
