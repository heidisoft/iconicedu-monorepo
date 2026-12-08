/**
 * Runs against a local database:
 *   LEDGER_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres \
 *     pnpm --filter @iconicedu/api exec jest src/lib/subjects
 */
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { subjectKeySql } from './subject-key-sql';

const databaseUrl = process.env.LEDGER_TEST_DATABASE_URL;
const describeDb = databaseUrl ? describe : describe.skip;

describeDb('subjectKeySql (database)', () => {
  let prisma: PrismaClient;
  beforeAll(() => {
    prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: databaseUrl! }),
    });
  });
  afterAll(() => prisma.$disconnect());

  it.each([
    ['Math', 'math'],
    ['English Language Arts', 'english-language-arts'],
    ['  English   Language  Arts ', 'english-language-arts'],
    ['Pre-Algebra & Geometry', 'pre-algebra-geometry'],
    ['Study Skills!', 'study-skills'],
  ])('matches the catalog key of %j', async (subject, key) => {
    const [row] = await prisma.$queryRaw<Array<{ key: string }>>(
      Prisma.sql`select ${subjectKeySql('input.subject')} as key from (select ${subject}::text as subject) input`,
    );
    expect(row?.key).toBe(key);
  });
});
