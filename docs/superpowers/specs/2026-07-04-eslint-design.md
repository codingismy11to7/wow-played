# ESLint Setup Design

**Date:** 2026-07-04
**Status:** Approved

## Overview

Add ESLint with flat config to the project, enforcing TypeScript best practices, Effect-aware rules, import ordering, and a set of style constraints. Lint failures (including warnings) block CI via `--max-warnings 0`.

## Files Changed

- `eslint.config.js` — new flat config at project root
- `package.json` — add `lint` script and devDependencies
- `.github/workflows/ci.yml` — add `npm run lint` step alongside existing typecheck and test steps

## Config Format

ESLint 9 flat config (`eslint.config.js`). Chosen because the project is already `"type": "module"` (ESM), making flat config the natural fit with no `.cjs` wrapping needed.

## Plugins

| Package | Purpose |
|---------|---------|
| `typescript-eslint` | TypeScript parser + recommended rule set |
| `eslint-plugin-prefer-arrow` | Enforce arrow functions over `function` keyword |
| `eslint-plugin-simple-import-sort` | Enforce consistent import ordering |
| `@effect/eslint-plugin` | Effect-specific lint rules (verify package exists and check available rules during implementation) |

## Rules

### Errors (block merge)

| Rule | Rationale |
|------|-----------|
| `prefer-arrow/prefer-arrow-functions` | No `function` declarations or expressions — arrow functions only |
| `simple-import-sort/imports` | Consistent, auto-fixable import ordering |
| `simple-import-sort/exports` | Consistent export ordering |
| `typescript-eslint` recommended | Catches real TypeScript mistakes |
| `@effect/eslint-plugin` rules | Effect-specific anti-patterns |

### Warnings (visible in output, still fail lint via `--max-warnings 0`)

| Rule | Config | Rationale |
|------|--------|-----------|
| `quotes` | `["warn", "double"]` | Enforce double quotes |
| `arrow-parens` | `["warn", "as-needed"]` | No parens around single-param arrows |
| `arrow-body-style` | `["warn", "as-needed"]` | Replace `() => { return x; }` with `() => x` |
| `comma-dangle` | `["warn", "always-multiline"]` | Trailing commas on multiline constructs |

Warnings are separated from errors to distinguish style from correctness in output, while `--max-warnings 0` ensures both still fail the lint run.

## Lint Script

```json
"lint": "eslint src --max-warnings 0"
```

Lints only `src/` — the only directory containing TypeScript source files.
