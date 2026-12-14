import { readFileSync } from 'node:fs';

import { context, build } from 'esbuild';

// Keep real npm dependencies external, but bundle workspace packages (`@beamng-passthrough/*`),
// which are TypeScript source that Node can't load directly.
const { dependencies = {} } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

const options = {
  entryPoints: ['src/main.ts'],
  outfile: 'dist/server.js',
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  external: Object.keys(dependencies),
  sourcemap: true,
  logLevel: 'info',
};

if (process.argv.includes('--watch')) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  await build(options);
}
