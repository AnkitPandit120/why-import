# why-import

Explain why the same import works in TypeScript and fails in Node. See the selected file, TypeScript alias or export condition, and suggested repair when the evidence supports one.

```sh
npx why-import "@app/db" --from src/index.ts --runtime-from dist/index.js
```

Example output

```text
Import: @app/db
Source: src/index.ts
Runtime importer: dist/index.js
TypeScript config: tsconfig.json
TypeScript 7.0.2: resolved · src/db.ts · paths → @app/*
Node 24.13.1
node-esm: unresolved · ERR_MODULE_NOT_FOUND
Suggestion: TypeScript matched paths rule @app/*. It leaves this specifier in emitted code. Configure the runtime alias or use a specifier Node supports.
```

Run the command from the project root. Pass a source file that actually imports the specifier and the path of its runtime counterpart when they differ. The CLI uses the TypeScript compiler installed in the project and defaults to the nearest `tsconfig.json`. Use `--tsconfig tsconfig.app.json` to select another config.

## Common uses

| Need | Option |
| --- | --- |
| Compare the paths selected by Node `import` and `require` | `--mode both` |
| Probe an extra runtime export condition | `--condition development`, repeatable |
| Paste a diagnosis into a pull request | `--markdown` |
| Read a versioned report in a script or coding agent | `--json` |
| Use the result as a CI check | `--check` |

With `--check`, exit code 0 means every selected resolver resolved the specifier, 1 means at least one failed, and 2 means the diagnostic is incomplete or the command failed. Without it, a completed report exits 0 even when it finds a broken import.

## Compare two checkouts

Prepare a baseline and install its dependencies the same way as the current checkout. If you pass a runtime importer, build both revisions when generated files matter.

```sh
git worktree add --detach ../project-before main
npm --prefix ../project-before ci
npx why-import diff "@app/db" --from src/index.ts --base-dir ../project-before --markdown
```

The report compares the same project-relative source and runtime paths with each checkout's own compiler, config and dependencies.

## What the reports mean

This tool compares TypeScript compiler evidence with stock Node resolution. It does not execute imported modules. A matching declaration file and a separate runtime JavaScript file can be a healthy result. A bundler, custom Node loader, or editor language service can follow additional rules that the current adapters don't run. Node probes use the Node executable running the CLI and the conditions passed explicitly on the command line.

The TypeScript probe uses `tsc --traceResolution` with emit disabled. If the compiler does not trace the selected import, the result is `unknown`. This can happen when the selected config excludes the importer. Compilers tested in CI are TypeScript 5.9 and 7.0. The CLI needs Node 22 or newer.

## Develop

```sh
npm ci
npm test
npm run test:pack
```

MIT licensed.
