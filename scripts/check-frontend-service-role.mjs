// Guards "the frontends never hold the service-role key" (ADR-004, ADR-039).
//
// apps/web and apps/mobile app code may not name the Supabase service-role key
// (SUPABASE_SERVICE_ROLE_KEY, SERVICE_ROLE_KEY, serviceRoleKey, …) or import a
// `supabase/service` client module. Privileged work goes through apps/api.
// End-to-end harnesses (`e2e/`), local scripts (`scripts/`) and tests are
// skipped: they use the local stack's key on purpose and never ship.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export const FRONTEND_ROOTS = ['apps/web', 'apps/mobile'];

const KEY_NAME_PATTERN = /service_?role_?key/i;
const SERVICE_MODULE_PATTERN = /(?:^|\/)supabase\/service(?:\.[cm]?[jt]sx?)?$/;
const SOURCE_EXTENSION_PATTERN = /\.(?:[cm]?js|jsx|ts|tsx)$/;
const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  '.next',
  '.expo',
  '.turbo',
  'dist',
  'build',
  'coverage',
  'ios',
  'android',
  'e2e',
  'scripts',
  '__tests__',
  '__mocks__',
]);
const TEST_FILE_PATTERN = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

function scriptKind(filePath) {
  if (filePath.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (filePath.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(filePath)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

function moduleSpecifierOf(node) {
  if (
    (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
    node.moduleSpecifier &&
    ts.isStringLiteral(node.moduleSpecifier)
  ) {
    return node.moduleSpecifier;
  }
  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === 'require')) &&
    node.arguments.length >= 1 &&
    ts.isStringLiteralLike(node.arguments[0])
  ) {
    return node.arguments[0];
  }
  return null;
}

/** Returns `[{ line, text }]` for every service-role key name or client import. */
export function findServiceRoleUses(filePath, source) {
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(filePath),
  );
  const uses = [];
  const seenLines = new Set();

  function record(node) {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    if (seenLines.has(line)) return;
    seenLines.add(line);
    uses.push({ line: line + 1, text: node.getText(sourceFile) });
  }

  function visit(node) {
    const specifier = moduleSpecifierOf(node);
    if (specifier && SERVICE_MODULE_PATTERN.test(specifier.text)) {
      record(specifier);
    } else if (
      (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) &&
      KEY_NAME_PATTERN.test(node.text)
    ) {
      record(node);
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return uses;
}

function listSourceFiles(directory) {
  if (!fs.existsSync(directory)) return [];

  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return IGNORED_DIRECTORIES.has(entry.name) ? [] : listSourceFiles(entryPath);
    }
    return SOURCE_EXTENSION_PATTERN.test(entry.name) &&
      !TEST_FILE_PATTERN.test(entry.name)
      ? [entryPath]
      : [];
  });
}

/** `{ [posixPath]: [{ line, text }] }` for the given roots. */
export function collectServiceRoleUses(
  roots = FRONTEND_ROOTS,
  readFile = fs.readFileSync,
) {
  const usage = {};
  for (const root of roots) {
    for (const filePath of listSourceFiles(root)) {
      const posixPath = filePath.split(path.sep).join('/');
      const uses = findServiceRoleUses(posixPath, readFile(filePath, 'utf8'));
      if (uses.length) usage[posixPath] = uses;
    }
  }
  return usage;
}

/** Every use is a violation. Returns human-readable violations. */
export function evaluate(usage) {
  const violations = [];
  for (const [filePath, uses] of Object.entries(usage)) {
    for (const { line, text } of uses) {
      violations.push(
        `${filePath}:${line} uses the service role (${text}). The frontends never hold ` +
          'the service-role key: do privileged work in apps/api and call it with the ' +
          'typed client in apps/web/lib/api or apps/mobile/src/lib/api.',
      );
    }
  }
  return violations;
}

function main() {
  const violations = evaluate(collectServiceRoleUses());

  if (!violations.length) {
    process.stdout.write('Frontend service-role guard passed.\n');
    return;
  }

  process.stderr.write('Frontend service-role guard failed.\n');
  for (const violation of violations) process.stderr.write(`- ${violation}\n`);
  process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
