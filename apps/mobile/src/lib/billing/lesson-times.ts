type LessonTime = { startAt: string; endAt: string };

/** Times grouped by the family's local day, in order. */
export function timesByDay(times: LessonTime[]) {
  const days = new Map<string, LessonTime[]>();
  for (const option of times) {
    const day = new Date(option.startAt).toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
    days.set(day, [...(days.get(day) ?? []), option]);
  }
  return [...days.entries()];
}

export const lessonTime = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** For example "Tue, Jan 5, 4:00 PM". */
export const lessonMoment = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
