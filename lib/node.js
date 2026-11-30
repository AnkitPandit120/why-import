import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function nodeEnvironment() {
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  delete env.NODE_PATH;
  return env;
}

export function resolveNode(specifier, importer, mode, conditions) {
  if (mode === 'esm') {
    // Node's second argument resolves from the actual runtime importer.
    const flags = conditions.map(condition => '--conditions=' + condition);
    const script = `
      try {
        console.log(JSON.stringify({ status: 'resolved',
          target: import.meta.resolve(process.argv[1], process.argv[2]) }));
      } catch (error) {
        console.log(JSON.stringify({ status: 'unresolved', code: error.code ?? 'UNKNOWN' }));
      }
    `;
    const result = spawnSync(process.execPath, [
      ...flags, '--experimental-import-meta-resolve', '--input-type=module',
      '-e', script, '--', specifier, pathToFileURL(importer).href
    ], { encoding: 'utf8', env: nodeEnvironment(), timeout: 10000 });
    if (result.error || result.status !== 0) {
      return { status: 'unknown', code: 'NODE_PROBE_FAILED' };
    }
    const outcome = JSON.parse(result.stdout);
    if (outcome.target?.startsWith('file:')) {
      const stats = statSync(fileURLToPath(outcome.target), { throwIfNoEntry: false });
      if (!stats?.isFile()) {
        return { ...outcome, status: 'unresolved',
          code: stats?.isDirectory() ? 'ERR_UNSUPPORTED_DIR_IMPORT' : 'ERR_MODULE_NOT_FOUND' };
      }
    }
    return outcome;
  }

  // Use a child to apply the same condition flags and strip external loaders.
  const script = `
    const { createRequire, isBuiltin } = require('node:module');
    try {
      const target = createRequire(process.argv[2]).resolve(process.argv[1]);
      console.log(JSON.stringify({ status: 'resolved',
        target: isBuiltin(target) && !target.startsWith('node:') ? 'node:' + target : target }));
    } catch (error) {
      console.log(JSON.stringify({ status: 'unresolved', code: error.code ?? 'UNKNOWN' }));
    }
  `;
  const result = spawnSync(process.execPath, [
    ...conditions.map(condition => '--conditions=' + condition), '--input-type=commonjs',
    '-e', script, '--', specifier, importer
  ], { encoding: 'utf8', env: nodeEnvironment(), timeout: 10000 });
  if (result.error || result.status !== 0) {
    return { status: 'unknown', code: 'NODE_PROBE_FAILED' };
  }
  return JSON.parse(result.stdout);
}
