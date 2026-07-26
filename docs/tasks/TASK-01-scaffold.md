# TASK-01: Project Scaffold — Strict TypeScript Foundation

## Goal

Initialize `tg-discover`: TypeScript 5.8+, Node 22+, zero `any`, compile-time safety. A weak agent must not be able to write unsafe code.

## Prerequisites

```bash
node --version   # >= 22
npm --version    # >= 10
```

## Architecture Boundaries

```
tg-discover/
├── src/
│   ├── cli.ts              # CLI entry (TASK-08)
│   ├── models/             # TASK-02 — types, interfaces
│   ├── client/             # TASK-03 — TDLib HTTP client
│   ├── commands/           # TASK-04 — search commands
│   ├── storage/            # TASK-05 — SQLite CRUD
│   ├── enrich/             # TASK-06 — enrichment pipeline
│   ├── score/              # TASK-07 — scoring engine
│   ├── export/             # TASK-08 — output formatters
│   ├── cross-promo/        # TASK-10 — graph builder
│   └── mcp/                # TASK-09 — MCP server
├── tests/
├── tsconfig.json
├── eslint.config.mjs
├── .prettierrc
├── .gitignore
├── package.json
└── vitest.config.ts
```

**Module rule**: no module imports from a higher-numbered task. `models/` is leaf — imported by everyone. `client/` only imports `models/`. `commands/` imports `client/` + `models/`. etc.

## Gherkin Scenarios (Pareto: critical only)

```gherkin
Feature: Scaffold
  Scenario: `any` is rejected at compile time
    Given file "src/test.ts":  export function foo(): any { return 42; }
    When  npx tsc --noEmit
    Then  fails with "no-explicit-any"

  Scenario: Missing return type on export is error
    Given file "src/test.ts":  export function foo() { return 42; }
    When  npx tsc --noEmit
    Then  fails with explicit-function-return-type

  Scenario: Unused import is lint error
    Given file "src/test.ts":  import { readFileSync } from 'node:fs'; export const x = 1;
    When  npm run lint
    Then  fails with import/no-unused

  Scenario: Non-exhaustive switch is error
    Given enum Color { Red, Green, Blue }
    And   a function switch(c: Color) missing Blue case
    When  npx tsc --noEmit
    Then  fails with switch-exhaustiveness-check

  Scenario: Build produces dist/ with declarations
    When  npm run build
    Then  dist/index.js exists
    And   dist/index.d.ts exists
```

## Contracts

### `tsconfig.json` (MUST be exact)

```jsonc
{
  "compilerOptions": {
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noPropertyAccessFromIndexSignature": true,
    "exactOptionalPropertyTypes": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true,
    "noUncheckedSideEffectImports": true,
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "target": "ES2024",
    "lib": ["ES2024"],
    "types": ["node"],
    "outDir": "dist",
    "rootDir": "src",
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "esModuleInterop": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "skipLibCheck": true
  },
  "include": ["src/**/*.ts"],
  "exclude": ["node_modules", "dist", "**/*.test.ts"]
}
```

### `eslint.config.mjs` (MUST be exact)

```javascript
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import importPlugin from 'eslint-plugin-import-x';

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    plugins: { 'import-x': importPlugin },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/explicit-function-return-type': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      'import-x/no-unused-modules': 'error',
      'import-x/no-cycle': 'error',
      'no-console': ['error', { allow: ['error', 'warn'] }],
    },
  },
  { files: ['**/*.test.ts'], rules: { '@typescript-eslint/no-explicit-any': 'off', 'no-console': 'off' } },
);
```

### `.prettierrc`

```json
{ "semi": true, "singleQuote": true, "trailingComma": "all", "printWidth": 100, "tabWidth": 2 }
```

### `package.json` key fields

```json
{
  "name": "tg-discover",
  "version": "0.1.0",
  "type": "module",
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "bin": { "tg-discover": "dist/cli.js" },
  "scripts": {
    "build": "tsc",
    "lint": "eslint src/",
    "format": "prettier --write 'src/**/*.ts'",
    "format:check": "prettier --check 'src/**/*.ts'",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "check": "npm run typecheck && npm run lint && npm run format:check && npm run test"
  }
}
```

### `.gitignore`

```
node_modules/
dist/
*.tsbuildinfo
coverage/
.env
*.db
*.db-journal
*.db-wal
*.session
```

### `vitest.config.ts`

```typescript
import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: { include: ['tests/**/*.test.ts'] },
});
```

## Implementation Steps

### Step 1: Init

```bash
mkdir -p tg-discover/src/{models,client,commands,storage,enrich,score,export,cross-promo,mcp}
mkdir -p tg-discover/tests
cd tg-discover && npm init -y
```

### Step 2: Install dependencies

```bash
npm install --save-dev \
  typescript@^5.8 @types/node@^22 \
  eslint@^9 typescript-eslint@^8 eslint-plugin-import-x@^4 \
  prettier@^3 vitest@^3
```

### Step 3: Write config files

Copy `tsconfig.json`, `eslint.config.mjs`, `.prettierrc`, `.gitignore`, `vitest.config.ts` from Contracts above.

### Step 4: Verify

```bash
npm run check
```

### Step 5: Create `src/index.ts`

```typescript
export const VERSION = '0.1.0' as const;
```

### Step 6: Build & re-verify

```bash
npm run build
npm run check
```

## Acceptance Criteria

- [ ] `npm run check` passes with zero errors
- [ ] `npx tsc --noEmit` catches `any` in a test file
- [ ] ESLint catches unused imports
- [ ] `dist/index.js` and `dist/index.d.ts` produced by `npm run build`
- [ ] `npm test` runs (0 tests ok, no crash)

## Estimated Time

20 minutes for a junior agent following this exactly.
