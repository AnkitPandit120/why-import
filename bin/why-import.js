#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { isAbsolute, resolve } from 'node:path';
import { inspect, render } from '../lib/report.js';

const help = `why-import <specifier> --from <file> [options]
why-import diff <specifier> --from <file> --base-dir <checkout> [options]

  --runtime-from <file>    Runtime importer, for example dist/index.js
  --tsconfig <file>        Compiler configuration (default nearest tsconfig.json)
  --mode <mode>            esm (default), cjs, or both
  --condition <name>       Add a Node export condition (repeatable)
  --format <format>        text (default), json, or markdown
  --json / --markdown      Shorthand for selecting a report format
  --check                  Exit 1 on unresolved, exit 2 on incomplete results
  --base-dir <checkout>    Prepared baseline checkout for diff
  --help / --version       Print usage or version`;

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      from: { type: 'string' }, 'runtime-from': { type: 'string' },
      tsconfig: { type: 'string' }, mode: { type: 'string', default: 'esm' },
      condition: { type: 'string', multiple: true },
      format: { type: 'string' }, 'base-dir': { type: 'string' },
      json: { type: 'boolean' }, markdown: { type: 'boolean' }, check: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' }
    }
  });
  if (values.version) {
    const { createRequire } = await import('node:module');
    console.log(createRequire(import.meta.url)('../package.json').version);
  } else if (values.help || process.argv.length === 2) {
    console.log(help);
  } else {
    const diff = positionals[0] === 'diff' && positionals.length > 1;
    const [specifier, extra] = diff ? positionals.slice(1) : positionals;
    if (!specifier || extra || !values.from) throw new Error('Provide one specifier and --from <file>.');
    if (!['esm', 'cjs', 'both'].includes(values.mode)) throw new Error('Invalid --mode.');
    if ([values.json, values.markdown, values.format].filter(Boolean).length > 1) {
      throw new Error('Select one report format.');
    }
    const format = values.format ?? (values.json ? 'json' : values.markdown ? 'markdown' : 'text');
    if (!['text', 'json', 'markdown'].includes(format)) throw new Error('Invalid --format.');
    if (diff !== Boolean(values['base-dir'])) throw new Error('diff requires --base-dir <checkout>.');
    if (diff && [values.from, values['runtime-from'], values.tsconfig].some(path => path && isAbsolute(path))) {
      throw new Error('diff requires relative project paths.');
    }
    const current = inspect(process.cwd(), specifier, values);
    const report = diff ? {
      schemaVersion: 1, base: inspect(resolve(values['base-dir']), specifier, values), current
    } : current;
    console.log(render(report, format));
    if (values.check) {
      const statuses = [current.typescript, ...current.runtime].map(item => item.status);
      if (statuses.includes('unknown')) process.exitCode = 2;
      else if (statuses.includes('unresolved')) process.exitCode = 1;
    }
  }
} catch (error) {
  console.error('why-import: ' + error.message.replace(/[\x00-\x1f\x7f-\x9f]/g, '?'));
  process.exitCode = 2;
}
