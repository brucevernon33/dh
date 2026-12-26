import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Two test projects for each package.
 * - `unit`: `*.test.ts`. No services.
 * - `integration`: `*.int.test.ts`. Real PostgreSQL. One file at a time.
 */
export function nodeProjects() {
  // Tests use the TypeScript source of the workspace packages, not `dist`.
  const conditions = ['dh-source', 'module', 'node'];
  const shared = { resolve: { conditions }, ssr: { resolve: { conditions } } };
  return defineConfig({
    test: {
      passWithNoTests: true,
      projects: [
        {
          ...shared,
          test: {
            name: 'unit',
            environment: 'node',
            include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
            exclude: ['**/*.int.test.ts'],
          },
        },
        {
          ...shared,
          test: {
            name: 'integration',
            environment: 'node',
            include: ['src/**/*.int.test.ts', 'test/**/*.int.test.ts'],
            fileParallelism: false,
            testTimeout: 30_000,
            hookTimeout: 60_000,
            globalSetup: [fileURLToPath(new URL('../db/test/global-setup.ts', import.meta.url))],
          },
        },
      ],
    },
  });
}
