// Runs the tutoring booking Maestro flows on the booted simulator. Uses the
// developer's running local stack: Supabase with the seed applied, the API, and
// Metro serving the development client. Signs the simulator in as the seed
// guardian (by emailed code from the local mail sink), so any other signed-in
// person is signed out.
//
//   pnpm --filter mobile test:e2e:booking            # browse, hold and release
//   pnpm --filter mobile test:e2e:booking --confirm  # also confirm a pay-after booking
import { execFileSync, spawnSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const flows = resolve(root, 'apps/mobile/.maestro/booking');
const args = process.argv.slice(2).filter((arg) => arg !== '--');
const confirm = args.includes('--confirm');

execFileSync('maestro', ['--version'], { stdio: 'ignore' });
const local = JSON.parse(
  execFileSync('supabase', ['status', '--output', 'json'], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }),
);
const mailUrl = new URL(local.MAILPIT_URL ?? local.INBUCKET_URL);
if (!['localhost', '127.0.0.1'].includes(mailUrl.hostname))
  throw new Error('Booking E2E only reads a loopback mail sink');

// The development client loads the bundle from the developer's running Metro.
const metroUrl = process.env.BOOKING_E2E_METRO_URL ?? 'http://127.0.0.1:8081';
const devClientUrl = `exp+iconicedu-mobile://expo-development-client/?url=${encodeURIComponent(metroUrl)}`;

const result = spawnSync(
  'maestro',
  [
    'test',
    '-e',
    'APP_ID=com.heidisoft.iconicedu',
    '-e',
    `MAIL_URL=${mailUrl.origin}`,
    '-e',
    'GUARDIAN_EMAIL=iconicedudev+guardian1@gmail.com',
    '-e',
    'LEARNER=Andrea S',
    '-e',
    `DEV_CLIENT_URL=${devClientUrl}`,
    '--include-tags',
    confirm ? 'booking,booking-confirm' : 'booking',
    ...args.filter((arg) => arg !== '--confirm'),
    flows,
  ],
  { cwd: root, stdio: 'inherit' },
);
process.exitCode = result.status ?? 1;
