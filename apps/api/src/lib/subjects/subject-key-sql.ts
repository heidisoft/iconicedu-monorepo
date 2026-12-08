import { Prisma } from '@prisma/client';

/**
 * SQL for the catalog machine key of a free-text subject, the same way
 * onboarding and migration 046 write `org_subject_catalog.subject_key`:
 * lower-case, every run of other characters becomes one hyphen, and edge
 * hyphens are dropped ("English Language Arts" -> "english-language-arts").
 *
 * `column` must be a trusted SQL identifier such as `qualification.subject`,
 * never user input.
 */
export function subjectKeySql(column: string): Prisma.Sql {
  return Prisma.sql`regexp_replace(regexp_replace(lower(btrim(${Prisma.raw(column)})), '[^a-z0-9]+', '-', 'g'), '(^-+|-+$)', '', 'g')`;
}
