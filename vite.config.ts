import replace from '@rollup/plugin-replace';
import { resolve } from 'path';
import { bundleStats } from 'rollup-plugin-bundle-stats';
import { defineConfig } from 'vitest/config';

// `BUILD_MIN` adds a minified ES build (`*.min.js`) for CDN users. The
// default ES build stays readable for bundler users.
const min = process.env.BUILD_MIN ? '.min' : '';

export default defineConfig({
  server: {
    port: 3000,
  },
  build: process.env.BUILD_DEMO
    ? {
        // Every build is additive; `npm run clean` empties `dist/` once, up
        // front. Otherwise this build would wipe the declaration files that
        // `npm run types` emits there.
        emptyOutDir: false,
        rollupOptions: {
          input: {
            main: resolve(import.meta.dirname, 'index.html'),
            positionArea: resolve(import.meta.dirname, 'position-area.html'),
            shadowDOM: resolve(import.meta.dirname, 'shadow-dom.html'),
          },
        },
      }
    : {
        lib: process.env.BUILD_WPT
          ? // build that adds a delay variable for WPT test-runner
            {
              entry: resolve(import.meta.dirname, 'src/index-wpt.ts'),
              name: 'CssAnchorPositioning',
              formats: ['umd'],
              // the proper extensions will be added
              fileName: 'css-anchor-positioning-wpt',
            }
          : process.env.BUILD_FN
            ? // build that exposes the polyfill as a fn
              {
                entry: resolve(import.meta.dirname, 'src/index-fn.ts'),
                name: 'CssAnchorPositioning',
                ...(min ? { formats: ['es' as const] } : {}),
                // the proper extensions will be added
                fileName: `css-anchor-positioning-fn${min}`,
              }
            : // build that runs the polyfill on import
              {
                entry: resolve(import.meta.dirname, 'src/index.ts'),
                name: 'CssAnchorPositioning',
                ...(min ? { formats: ['es' as const] } : {}),
                // the proper extensions will be added
                fileName: `css-anchor-positioning${min}`,
              },
        emptyOutDir: false,
        target: 'es6',
        sourcemap: true,
        rollupOptions: {
          output: {
            ...(process.env.BUILD_FN ? { exports: 'named' as const } : {}),
            ...(min ? { minify: true } : {}),
          },
          plugins: [
            // Remove unused source-map-js module to minimize build size
            // @ts-expect-error https://github.com/rollup/plugins/issues/1541
            replace({
              values: {
                "import { SourceMapGenerator } from 'source-map-js/lib/source-map-generator.js';":
                  '',
              },
              delimiters: ['', ''],
              preventAssignment: true,
            }),
          ],
        },
      },
  plugins: [bundleStats({ compare: false, silent: true })],
  /**
   * @see https://vitest.dev/config/#configuration
   */
  test: {
    include: ['./tests/unit/**/*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}'],
    globals: true,
    environment: 'jsdom',
    watch: false,
    setupFiles: './tests/unit/setup.ts',
    clearMocks: true,
    reporters: 'dot',
    coverage: {
      enabled: true,
      provider: 'istanbul',
      reporter: ['text-summary', 'html'],
      include: ['src/**/*.{js,ts}'],
      exclude: ['src/index.ts', 'src/index-fn.ts', 'src/index-wpt.ts'],
      skipFull: true,
    },
  },
});
