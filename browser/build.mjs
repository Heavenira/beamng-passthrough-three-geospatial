import { context, build } from 'esbuild';

// Single self-contained IIFE so the output can be pasted into the browser console.
const options = {
  entryPoints: ['src/main.ts'],
  outfile: 'dist/console.js',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  minify: false,
  logLevel: 'info',
};

if (process.argv.includes('--watch')) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  await build(options);
}
