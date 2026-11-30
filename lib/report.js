import { existsSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, parse, relative, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolveNode } from './node.js';
import { resolveTypeScript } from './typescript.js';

function nearestConfig(importer) {
  let directory = dirname(importer);
  while (true) {
    const config = join(directory, 'tsconfig.json');
    if (existsSync(config)) return config;
    if (directory === parse(directory).root) return;
    directory = dirname(directory);
  }
}

function shown(root, path) {
  const local = relative(root, path);
  return local && !local.startsWith('../') && local !== '..' && !isAbsolute(local)
    ? local.split('\\').join('/') : '[outside project]/' + parse(path).base;
}

function present(root, result) {
  const { target, alternatives, ...fields } = result;
  if (target) {
    if (target.startsWith('file:')) fields.target = shown(root, fileURLToPath(target));
    else if (isAbsolute(target)) fields.target = shown(root, target);
    else if (target.startsWith('data:')) fields.target = 'data: URL';
    else fields.target = target;
  }
  if (alternatives) fields.alternatives = alternatives.map(item => present(root, item));
  return fields;
}

function advice(specifier, compiler, runtime) {
  if (!runtime.some(item => item.status === 'unresolved')) return [];
  if (compiler.status === 'resolved' && compiler.alias) {
    return ['TypeScript matched paths rule ' + compiler.alias +
      '. It leaves this specifier in emitted code. Configure the runtime alias or use a specifier Node supports.'];
  }
  if (runtime.some(item => item.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED')) {
    return ['The package exports map blocks this subpath under the selected conditions. Use a public entry point.'];
  }
  const esm = runtime.find(item => item.resolver === 'node-esm');
  if (esm?.code === 'ERR_MODULE_NOT_FOUND' && esm.extensionCandidate) {
    return ['Node ESM requires the file extension here. Try ' + esm.extensionCandidate + '.'];
  }
  return [];
}

export function inspect(root, specifier, options) {
  const importer = resolve(root, options.from);
  if (!statSync(importer, { throwIfNoEntry: false })?.isFile()) {
    throw new Error('Source importer does not exist: ' + shown(root, importer));
  }
  const runtimeImporter = resolve(root, options['runtime-from'] ?? options.from);
  const config = options.tsconfig ? resolve(root, options.tsconfig) : nearestConfig(importer);
  let compiler = { status: 'unknown', code: 'TS_CONFIG_NOT_FOUND' };
  if (config) {
    if (!statSync(config, { throwIfNoEntry: false })?.isFile()) {
      throw new Error('TypeScript config does not exist: ' + shown(root, config));
    }
    // Resolve from the source package first and then the explicitly selected config.
    for (const anchor of [...new Set([importer, config])]) {
      const requireFrom = createRequire(anchor);
      let manifest;
      try {
        manifest = requireFrom.resolve('typescript/package.json');
      } catch {
        continue;
      }
      const { version } = requireFrom(manifest);
      compiler = resolveTypeScript(manifest, version, config, specifier, importer);
      break;
    }
    if (compiler.code === 'TS_CONFIG_NOT_FOUND') {
      compiler = { status: 'unknown', code: 'TS_COMPILER_NOT_FOUND' };
    }
  }
  const conditions = options.condition ?? [];
  const modes = options.mode === 'both' ? ['esm', 'cjs'] : [options.mode];
  const runtime = modes.map(mode => {
    const result = resolveNode(specifier, runtimeImporter, mode, conditions);
    if (mode === 'esm' && result.code === 'ERR_MODULE_NOT_FOUND' && /^\.\.?\//.test(specifier)
        && !/[?#]/.test(specifier)) {
      const candidates = ['.js', '.mjs', '.cjs'].map(ext => specifier + ext).filter(candidate =>
        statSync(resolve(dirname(runtimeImporter), candidate), { throwIfNoEntry: false })?.isFile());
      if (candidates.length === 1) result.extensionCandidate = candidates[0];
    }
    return { resolver: 'node-' + mode, ...result };
  });
  return {
    schemaVersion: 1, specifier, importer: shown(root, importer),
    runtimeImporter: shown(root, runtimeImporter), config: config ? shown(root, config) : null,
    nodeVersion: process.versions.node, conditions,
    typescript: present(root, compiler), runtime: runtime.map(item => present(root, item)),
    suggestions: advice(specifier, compiler, runtime)
  };
}

function details(result) {
  return [
    result.status, result.status === 'resolved' ? result.target : result.code,
    result.alias ? 'paths → ' + result.alias : '',
    result.matchedExports?.length ? 'exports → ' + result.matchedExports.join(', ') : ''
  ].filter(Boolean).join(' · ');
}

export function render(report, format) {
  if (format === 'json') return JSON.stringify(report, null, 2);
  const diagnostic = (lines, item) => {
    lines.push('Import: ' + item.specifier, 'Source: ' + item.importer,
      'Runtime importer: ' + item.runtimeImporter, 'TypeScript config: ' + (item.config ?? '(none)'),
      'TypeScript' + (item.typescript.compilerVersion ? ' ' + item.typescript.compilerVersion : '') +
        ': ' + details(item.typescript),
      'Node ' + item.nodeVersion + (item.conditions.length ? ' (conditions: ' + item.conditions.join(', ') + ')' : ''));
    for (const probe of item.runtime) lines.push(probe.resolver + ': ' + details(probe));
    for (const suggestion of item.suggestions) lines.push('Suggestion: ' + suggestion);
  };
  const lines = [];
  if (report.base) {
    lines.push('BASE');
    diagnostic(lines, report.base);
    lines.push('', 'CURRENT');
    diagnostic(lines, report.current);
  } else {
    diagnostic(lines, report);
  }
  // Keep terminal controls out of text and Markdown reports.
  const sanitized = lines.map(line => line.replace(/[\x00-\x1f\x7f-\x9f]/g, '?')).join('\n');
  if (format === 'markdown') {
    return '### why-import diagnosis\n\n    ' + sanitized.replaceAll('\n', '\n    ');
  }
  return sanitized;
}
