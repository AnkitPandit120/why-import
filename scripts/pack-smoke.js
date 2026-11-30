import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const workspace = mkdtempSync(join(tmpdir(), 'why-import-pack-'));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const pack = args => execFileSync(npm, args, { encoding: 'utf8' });

try {
  const [packed] = JSON.parse(pack(['pack', '--json', '--pack-destination', workspace]));
  assert.deepEqual(packed.files.map(file => file.path).sort(), [
    'LICENSE', 'README.md', 'bin/why-import.js', 'lib/node.js', 'lib/report.js',
    'lib/typescript.js', 'package.json'
  ]);
  writeFileSync(join(workspace, 'package.json'), '{"private":true,"type":"module"}');
  writeFileSync(join(workspace, 'index.js'), 'import "node:fs";\n');
  pack(['install', '--prefix', workspace, '--ignore-scripts', '--no-audit', '--no-fund',
    join(workspace, packed.filename)]);
  const cli = join(workspace, 'node_modules', 'why-import', 'bin', 'why-import.js');
  const version = execFileSync(process.execPath, [cli, '--version'], { encoding: 'utf8' });
  assert.equal(version.trim(), packed.version);
  const probe = spawnSync(process.execPath, [cli, 'node:fs', '--from', 'index.js', '--json'],
    { cwd: workspace, encoding: 'utf8' });
  assert.equal(probe.status, 0, probe.stderr);
  assert.equal(JSON.parse(probe.stdout).runtime[0].target, 'node:fs');
  console.log('Packed CLI installed and resolved node:fs from a clean project.');
} finally {
  rmSync(workspace, { recursive: true, force: true });
}
