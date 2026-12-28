import { GRADE_LEVEL_ORDER, gradeLabel, GradeLevel } from '../shared/grades';
import type { CountryCode } from '../shared/grades';

/** A grade's place in order; -1 for one that isn't a known grade. */
export const gradeIndex = (gradeId: string) =>
  GRADE_LEVEL_ORDER.indexOf(gradeId as GradeLevel);

/** The grades from one to another, both included, in order. */
export function gradesBetween(from: string, to: string): GradeLevel[] {
  const [start, end] = [gradeIndex(from), gradeIndex(to)].sort((a, b) => a - b);
  return start! < 0 ? [] : GRADE_LEVEL_ORDER.slice(start, end! + 1);
}

/** ADR-043 §1: ranges people pick with one tap. */
export const GRADE_RANGE_PRESETS = [
  { label: 'Elementary', from: GradeLevel.Kindergarten, to: GradeLevel.Grade5 },
  { label: 'Middle school', from: GradeLevel.Grade6, to: GradeLevel.Grade8 },
  { label: 'High school', from: GradeLevel.Grade9, to: GradeLevel.Grade12 },
] as const;

/** "All grades", "Grade 6" or "Middle school (Grade 6 to Grade 8)". */
export function describeGrades(
  gradeIds: readonly string[] | null,
  country: CountryCode = 'global',
): string {
  if (!gradeIds?.length) return 'All grades';
  const label = (gradeId: string) =>
    gradeIndex(gradeId) < 0 ? gradeId : gradeLabel(gradeId as GradeLevel, country);
  const ordered = [...gradeIds].sort((a, b) => gradeIndex(a) - gradeIndex(b));
  const from = ordered[0]!;
  const to = ordered[ordered.length - 1]!;
  if (from === to) return label(from);
  if (gradesBetween(from, to).length !== ordered.length)
    return ordered.map(label).join(', ');
  const preset = GRADE_RANGE_PRESETS.find((item) => item.from === from && item.to === to);
  const range = `${label(from)} to ${label(to)}`;
  return preset ? `${preset.label} (${range})` : range;
}
