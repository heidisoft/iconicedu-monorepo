// Guards the "frontend table access goes through apps/api" boundary (ADR-004, ADR-038).
//
// apps/web and apps/mobile never query a table directly: every
// `<client>.from('<table>')` in either app fails. Reads and writes go through
// apps/api, called with the typed clients in apps/web/lib/api and
// apps/mobile/src/lib/api. Auth, Realtime channels and Storage stay allowed.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export const FRONTEND_ROOTS = ['apps/web', 'apps/mobile'];
export const DYNAMIC_TABLE = '<dynamic>';

const SOURCE_EXTENSION_PATTERN = /\.(?:ts|tsx)$/;
const IGNORED_DIRECTORIES = new Set([
  'node_modules',
  '.next',
  '.expo',
  'dist',
  'build',
  'coverage',
  'ios',
  'android',
  'e2e',
  '__tests__',
  '__mocks__',
]);
const TEST_FILE_PATTERN = /\.(?:test|spec)\.(?:ts|tsx)$/;

function isNonTableReceiver(receiver, sourceFile) {
  // Array.from, Buffer.from, Uint8Array.from, etc.
  if (ts.isIdentifier(receiver) && /^[A-Z]/.test(receiver.text)) return true;
  // supabase.storage.from('bucket') is Storage, not a table.
  if (ts.isPropertyAccessExpression(receiver) && receiver.name.text === 'storage') {
    return true;
  }
  if (ts.isIdentifier(receiver) && /storage$/i.test(receiver.getText(sourceFile))) {
    return true;
  }
  return false;
}

/** Returns `[{ table, line }]` for every Supabase-style `.from(...)` table read. */
export function findTableAccesses(filePath, source) {
  const sourceFile = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const accesses = [];

  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'from' &&
      node.arguments.length >= 1 &&
      !isNonTableReceiver(node.expression.expression, sourceFile)
    ) {
      const [arg] = node.arguments;
      const table =
        ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)
          ? arg.text
          : DYNAMIC_TABLE;
      const { line } = sourceFile.getLineAndCharacterOfPosition(
        node.getStart(sourceFile),
      );
      accesses.push({ table, line: line + 1 });
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return accesses;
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

/** `{ [posixPath]: { [table]: line[] } }` for the given roots. */
export function collectTableAccesses(roots = FRONTEND_ROOTS, readFile = fs.readFileSync) {
  const usage = {};
  for (const root of roots) {
    for (const filePath of listSourceFiles(root)) {
      const posixPath = filePath.split(path.sep).join('/');
      for (const { table, line } of findTableAccesses(
        posixPath,
        readFile(filePath, 'utf8'),
      )) {
        usage[posixPath] ??= {};
        (usage[posixPath][table] ??= []).push(line);
      }
    }
  }
  return usage;
}

/** Every direct table read is a violation. Returns human-readable violations. */
export function evaluate(usage) {
  const violations = [];
  for (const [filePath, tables] of Object.entries(usage)) {
    for (const [table, lines] of Object.entries(tables)) {
      violations.push(
        `${filePath}:${lines[0]} reads "${table}" directly. Frontend table access must go ` +
          'through apps/api: add or reuse an endpoint in apps/api and call it with the ' +
          'typed client in apps/web/lib/api or apps/mobile/src/lib/api.',
      );
    }
  }
  return violations;
}

function main() {
  const violations = evaluate(collectTableAccesses());

  if (!violations.length) {
    process.stdout.write('Frontend table access guard passed.\n');
    return;
  }

  process.stderr.write('Frontend table access guard failed.\n');
  for (const violation of violations) process.stderr.write(`- ${violation}\n`);
  process.exitCode = 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
