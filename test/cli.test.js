import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/why-import.js', import.meta.url));
const dependencies = fileURLToPath(new URL('../node_modules/', import.meta.url));

function put(root, name, content) {
  const path = join(root, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
}

function project(t, { spec = '@app/db', alias = true, legacy = false, bundler = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'why-import-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  put(root, 'package.json', { type: 'module' });
  put(root, 'tsconfig.json', {
    compilerOptions: {
      module: bundler ? 'ESNext' : 'NodeNext',
      moduleResolution: bundler ? 'Bundler' : 'NodeNext',
      ...(alias ? { paths: { '@app/*': ['./src/*.ts'] } } : {})
    },
    include: ['src']
  });
  put(root, 'src/index.ts', 'import { db } from ' + JSON.stringify(spec) + '; export { db };');
  put(root, 'src/db.ts', 'export const db = 1;');
  put(root, 'dist/index.js', 'export {};');
  put(root, 'dist/db.js', 'export const db = 1;');
  mkdirSync(join(root, 'node_modules'));
  symlinkSync(join(dependencies, legacy ? 'typescript-legacy' : 'typescript'),
    join(root, 'node_modules', 'typescript'), 'junction');
  return root;
}

function run(root, ...args) {
  const result = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}

const source = ['--from', 'src/index.ts', '--runtime-from', 'dist/index.js'];

for (const legacy of [false, true]) {
  test('uses project TypeScript ' + (legacy ? '5.9' : '7.0') + ' and explains an alias', t => {
    const root = project(t, { legacy });
    const result = run(root, '@app/db', ...source, '--json', '--check');
    assert.equal(result.status, 1, result.stderr || result.stdout);
    const report = JSON.parse(result.stdout);
    assert.equal(report.typescript.target, 'src/db.ts');
    assert.equal(report.typescript.alias, '@app/*');
    assert.equal(report.typescript.compilerVersion, legacy ? '5.9.3' : '7.0.2');
    assert.equal(report.runtime[0].code, 'ERR_MODULE_NOT_FOUND');
    assert.match(report.suggestions[0], /leaves this specifier/);
    assert.ok(!result.stdout.includes(root));
  });
}

test('finds a missing ESM extension and verifies the repaired import', t => {
  const root = project(t, { spec: './db', bundler: true });
  const before = run(root, './db', ...source, '--json', '--check');
  assert.equal(before.status, 1, before.stderr || before.stdout);
  const report = JSON.parse(before.stdout);
  assert.equal(report.typescript.status, 'resolved');
  assert.equal(report.runtime[0].extensionCandidate, './db.js');
  put(root, 'src/index.ts', "export { db } from './db.js';");
  const after = run(root, './db.js', ...source, '--json', '--check');
  assert.equal(after.status, 0, after.stderr || after.stdout);
  assert.equal(JSON.parse(after.stdout).runtime[0].target, 'dist/db.js');
});

test('compares conditional ESM and CommonJS targets without executing them', t => {
  const root = project(t, { spec: 'example' });
  put(root, 'node_modules/example/package.json', { exports: {
    '.': { types: './index.d.ts', custom: './custom.cjs', import: './esm.mjs', require: './cjs.cjs' }
  } });
  put(root, 'node_modules/example/index.d.ts', 'export declare const db: number;');
  for (const name of ['esm.mjs', 'cjs.cjs', 'custom.cjs']) {
    put(root, 'node_modules/example/' + name, 'throw Error("Should never run");');
  }
  const result = run(root, 'example', ...source, '--mode', 'both', '--json', '--check');
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);
  assert.match(report.typescript.target, /index\.d\.ts$/);
  assert.deepEqual(report.runtime.map(item => item.target),
    ['node_modules/example/esm.mjs', 'node_modules/example/cjs.cjs']);
  const custom = run(root, 'example', ...source, '--mode', 'both', '--condition', 'custom', '--json');
  assert.deepEqual(JSON.parse(custom.stdout).runtime.map(item => item.target),
    ['node_modules/example/custom.cjs', 'node_modules/example/custom.cjs']);
});

test('reports a blocked export and generates copyable Markdown', t => {
  const root = project(t, { spec: 'example/internal' });
  put(root, 'node_modules/example/package.json', { exports: './index.js' });
  put(root, 'node_modules/example/internal.js', 'export const db = 1;');
  const result = run(root, 'example/internal', ...source, '--markdown', '--check');
  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.match(result.stdout, /ERR_PACKAGE_PATH_NOT_EXPORTED/);
  assert.match(result.stdout, /### why-import diagnosis/);
});

test('compares two prepared checkouts with distinct configs', t => {
  const base = project(t);
  const current = project(t, { alias: false });
  const result = run(current, 'diff', '@app/db', ...source, '--base-dir', base, '--json');
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.base.typescript.status, 'resolved');
  assert.equal(report.current.typescript.status, 'unresolved');
});

test('reports absent compiler evidence as unknown', t => {
  const root = project(t);
  const result = run(root, 'node:fs', ...source, '--json', '--check');
  assert.equal(result.status, 2, result.stderr || result.stdout);
  assert.equal(JSON.parse(result.stdout).typescript.code, 'TS_IMPORT_NOT_IN_TRACE');
});

test('prints help, version, and invalid invocation', t => {
  const root = project(t);
  assert.match(run(root, '--help').stdout, /--runtime-from/);
  assert.equal(run(root, '--version').stdout.trim(), '0.1.0');
  assert.equal(run(root, '@app/db', ...source, '--mode', 'invalid').status, 2);
});
