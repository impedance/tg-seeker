# TASK-01: Project Scaffold

## Goal

Initialize a TypeScript project with maximum strictness, zero `any`, and full type coverage. A junior agent must be unable to write unsafe code.

## Prerequisites

```bash
node --version  # must be >= 22
npm --version   # must be >= 10
```

## Gherkin Scenarios

```gherkin
Feature: Project Scaffold
  As a developer
  I want a TypeScript project with strict compiler settings
  So that I cannot accidentally write unsafe code

  Scenario: TypeScript compilation rejects `any`
    Given a file "src/test.ts" with content:
      """typescript
      function foo(): any { return 42; }
      """
    When I run "npx tsc --noEmit"
    Then the compilation fails with an error about `any`

  Scenario: Unused variables cause errors
    Given a file "src/test.ts" with content:
      """typescript
      const unused = 1;
      export {};
      """
    When I run "npx tsc --noEmit"
    Then the compilation fails with error TS6133

  Scenario: Missing return type on exported function causes errors
    Given a file "src/test.ts" with content:
      """typescript
      export function foo() { return 42; }
      """
    When I run "npx tsc --noEmit"
    Then the compilation fails with error about missing return type annotation

  Scenario: All imports are used
    Given a file "src/test.ts" with content:
      """typescript
      import { readFileSync } from 'node:fs';
      export const x = 1;
      """
    When I run "npx eslint src/"
    Then eslint fails with "import/no-unused"

  Scenario: Switch statements must be exhaustive
    Given a file "src/test.ts" with content:
      """typescript
      enum Color { Red, Green, Blue }
      export function name(c: Color): string {
        switch (c) {
          case Color.Red: return 'red';
          case Color.Green: return 'green';
        }
      }
      """
    When I run "npx tsc --noEmit"
    Then the compilation fails because Blue case is missing
```

## Contracts: TypeScript Configuration

### `tsconfig.json` (MUST be exact — do not modify)

```jsonc
{
  "compilerOptions": {
    // --- Strictness (ALL enabled) ---
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noPropertyAccessFromIndexSignature": true,
    "exactOptionalPropertyTypes": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true,
    "noUncheckedSideEffectImports": true,

    // --- Module system ---
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "target": "ES2024",
    "lib": ["ES2024"],
    "types": ["node"],

    // --- Output ---
    "outDir": "dist",
    "rootDir": "src",
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,

    // --- Misc ---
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

## Contracts: ESLint Configuration

### `eslint.config.mjs` (MUST be exact)

```javascript
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import importPlugin from 'eslint-plugin-import-x';
import unicorn from 'eslint-plugin-unicorn';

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
    plugins: {
      'import-x': importPlugin,
      unicorn,
    },
    rules: {
      // --- Ban unsafe constructs ---
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowNumber: true, allowBoolean: false, allowNullish: false },
      ],
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { requireDefaultForNonUnion: true },
      ],

      // --- Import rules ---
      'import-x/no-unused-modules': 'error',
      'import-x/no-duplicates': 'error',
      'import-x/no-cycle': 'error',

      // --- Code style ---
      'unicorn/filename-case': ['error', { case: 'kebabCase' }],
      'unicorn/no-array-for-each': 'error',
      'unicorn/prefer-node-protocol': 'error',
      'unicorn/throw-new-error': 'error',

      // --- No console in production code ---
      'no-console': ['error', { allow: ['error', 'warn'] }],
    },
  },
  {
    // Test files have relaxed rules
    files: ['**/*.test.ts', '**/__tests__/**'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      'no-console': 'off',
    },
  },
);
```

## Contracts: Package Configuration

### `package.json` fields (only the fields that MUST exist)

```jsonc
{
  "name": "tg-discover",
  "version": "0.1.0",
  "type": "module",
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "bin": {
    "tg-discover": "dist/cli.js"
  },
  "scripts": {
    "build": "tsc",
    "lint": "eslint src/",
    "lint:fix": "eslint src/ --fix",
    "format": "prettier --write 'src/**/*.ts'",
    "format:check": "prettier --check 'src/**/*.ts'",
    "typecheck": "tsc --noEmit",
    "test": "vitest run",
    "test:watch": "vitest",
    "check": "npm run typecheck && npm run lint && npm run format:check && npm run test"
  }
}
```

## Contracts: Prettier Configuration

### `.prettierrc` (MUST be exact)

```json
{
  "semi": true,
  "singleQuote": true,
  "trailingComma": "all",
  "printWidth": 100,
  "tabWidth": 2,
  "plugins": ["prettier-plugin-organize-imports"]
}
```

## Directory Structure

```
tg-discover/
├── src/
│   ├── cli.ts                    # CLI entry point
│   ├── index.ts                  # Public API exports
│   ├── client/
│   │   ├── tdlib-client.ts       # Typed HTTP client for telegram-rest-api
│   │   └── rate-limiter.ts       # Token-bucket rate limiter
│   ├── models/
│   │   ├── channel.ts            # Channel, ChannelFull, ParticipantInfo
│   │   ├── message.ts            # Message, MessageEntity, MediaType
│   │   ├── search.ts             # SearchResult, SearchQuery, SearchFilter
│   │   ├── graph.ts              # GraphNode, GraphEdge, CrossPromoResult
│   │   └── pipeline.ts           # DiscoveryPipeline, PhaseResult, EnrichmentBatch
│   ├── commands/
│   │   ├── search.ts             # search-public-chats, search-public-posts
│   │   ├── enrich.ts             # channel-info, get-history
│   │   ├── recommend.ts          # similar channels
│   │   └── cross-promo.ts        # discover-from, graph
│   ├── pipeline/
│   │   ├── orchestrator.ts       # DiscoveryPipeline orchestrator
│   │   ├── scorer.ts             # Scoring engine
│   │   └── filter.ts             # Filter predicates
│   └── output/
│       ├── formats.ts            # OutputFormat enum
│       ├── json.ts               # JSON output formatter
│       ├── toon.ts               # TOON output formatter
│       └── table.ts              # Table output formatter
├── tests/
│   ├── fixtures/                 # Static test data
│   └── **/*.test.ts              # Test files
├── tsconfig.json
├── eslint.config.mjs
├── .prettierrc
├── .gitignore
├── package.json
└── README.md
```

## Implementation Steps

### Step 1: Create directory and initialize npm

```bash
mkdir -p tg-discover/src/{client,models,commands,pipeline,output}
mkdir -p tg-discover/tests/fixtures
cd tg-discover
npm init -y
```

### Step 2: Install dependencies

```bash
npm install --save-dev \
  typescript@^5.8 \
  @types/node@^22 \
  eslint@^9 \
  typescript-eslint@^8 \
  eslint-plugin-import-x@^4 \
  eslint-plugin-unicorn@^57 \
  prettier@^3 \
  prettier-plugin-organize-imports@^4 \
  vitest@^3
```

### Step 3: Write tsconfig.json

Copy the exact content from the Contracts section above.

### Step 4: Write eslint.config.mjs

Copy the exact content from the Contracts section above.

### Step 5: Write .prettierrc

Copy the exact content from the Contracts section above.

### Step 6: Write .gitignore

```
node_modules/
dist/
*.tsbuildinfo
coverage/
.env
*.session
```

### Step 7: Write a trivial src/index.ts to verify build

```typescript
export const VERSION = '0.1.0' as const;
```

### Step 8: Verify

```bash
npm run typecheck   # must pass with zero errors
npm run lint        # must pass with zero errors
npm run format:check # must pass
```

## Acceptance Criteria

- [ ] `npm run check` passes with zero errors
- [ ] Adding a function with `any` return type causes `tsc` error
- [ ] Adding an unused import causes ESLint error
- [ ] Adding a non-exhaustive switch causes `tsc` error
- [ ] `npm test` runs (0 tests, but doesn't crash)

## Estimated Time

30 minutes for a junior agent following this exactly.
