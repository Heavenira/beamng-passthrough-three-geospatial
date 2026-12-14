import { context, build } from 'esbuild';

// Read the port from the root .env (if there is one) so the bundle knows where the server is.
try {
  process.loadEnvFile(new URL('../.env', import.meta.url));
} catch {}

const geometryIntervalMs = Number(process.env.GEOMETRY_INTERVAL_MS ?? 5000);
if (!(geometryIntervalMs > 0)) {
  throw new Error(`invalid GEOMETRY_INTERVAL_MS: ${JSON.stringify(process.env.GEOMETRY_INTERVAL_MS)}`);
}

// Single self-contained IIFE so the output can be pasted into the browser console.
const options = {
  entryPoints: ['src/main.ts'],
  outfile: 'dist/console.js',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  define: {
    __SERVER_PORT__: JSON.stringify(process.env.SERVER_PORT ?? '3000'),
    __GEOMETRY_INTERVAL_MS__: String(geometryIntervalMs),
  },
  logLevel: 'info',
};

if (process.argv.includes('--watch')) {
  const ctx = await context(options);
  await ctx.watch();
} else {
  await build(options);
}
