/* global console, crypto */

// One run of an edge function: a request id the API accepts and stores on audit
// events (ADR-031 §6), and JSON log lines in the API's shape (level, time, msg,
// requestId), so one id follows a cron run into the API's logs.

type Level = 'info' | 'warn' | 'error';

export function startRun(fn: string) {
  // Letters, digits and ._:- only, at most 128 characters: what the API keeps.
  const requestId = `${fn}:${crypto.randomUUID()}`;
  const log = (level: Level, msg: string, fields?: unknown) => {
    const extra =
      fields === undefined
        ? {}
        : fields instanceof Error
          ? { detail: fields.message }
          : typeof fields === 'object' && fields !== null && !Array.isArray(fields)
            ? (fields as Record<string, unknown>)
            : { detail: String(fields) };
    const line = JSON.stringify({
      level,
      time: new Date().toISOString(),
      msg,
      fn,
      requestId,
      ...extra,
    });
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
  };
  return { requestId, log };
}
