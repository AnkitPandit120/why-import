import { spawnSync } from 'node:child_process';
import { realpathSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname, normalize } from 'node:path';
import { tmpdir } from 'node:os';
import { nodeEnvironment } from './node.js';

function sameImporter(a, b) {
  if (normalize(a) === normalize(b)) return true;
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

export function readTrace(trace, specifier, importer) {
  let active;
  const results = [];
  for (const line of trace.split(/\r?\n/)) {
    const header = /^======== Resolving module '(.*)' from '(.*)'\. ========$/.exec(line);
    if (header) {
      active = header[1] === specifier && sameImporter(header[2], importer) ? {} : undefined;
      continue;
    }
    if (!active) continue;
    const conditions = /with conditions (.*)\.$/.exec(line);
    if (conditions) active.conditions = [...conditions[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
    const alias = /matched pattern '([^']+)'/.exec(line);
    if (alias) active.alias = alias[1];
    const matched = /Matched 'exports' condition '([^']+)'/.exec(line);
    if (matched) (active.matchedExports ??= []).push(matched[1]);
    const summary = /^======== Module name '.*' was successfully resolved to '(.*?)'(?: with .*?)?\. ========$/.exec(line);
    if (summary) {
      results.push({ ...active, status: 'resolved', target: summary[1] });
      active = undefined;
    } else if (/^======== Module name '.*' was not resolved\. ========$/.test(line)) {
      results.push({ ...active, status: 'unresolved', code: 'TS_MODULE_NOT_RESOLVED' });
      active = undefined;
    }
  }
  const unique = [...new Map(results.map(result => [
    JSON.stringify([result.status, result.target, result.conditions]), result
  ])).values()];
  if (unique.length === 1) return unique[0];
  if (unique.length > 1) {
    const distinct = new Set(unique.map(({ status, target }) => JSON.stringify([status, target])));
    if (distinct.size === 1) return unique[0];
    return { status: 'unknown', code: 'TS_MULTIPLE_RESOLUTIONS', alternatives: unique };
  }
  return { status: 'unknown', code: 'TS_IMPORT_NOT_IN_TRACE' };
}

export function resolveTypeScript(manifestPath, compilerVersion, config, specifier, importer) {
  const temp = mkdtempSync(join(tmpdir(), 'why-import-ts-'));
  try {
    const result = spawnSync(process.execPath, [
      join(dirname(manifestPath), 'bin', 'tsc'), '--project', config,
      '--traceResolution', '--pretty', 'false', '--noEmit', '--incremental',
      '--tsBuildInfoFile', join(temp, 'buildinfo')
    ], {
      cwd: dirname(config), env: nodeEnvironment(), encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024, timeout: 30000
    });
    if (result.error || result.signal) {
      return { status: 'unknown', code: result.error?.code ?? 'TS_PROBE_FAILED', compilerVersion };
    }
    const evidence = readTrace(result.stdout, specifier, importer);
    return { ...evidence, compilerVersion };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
