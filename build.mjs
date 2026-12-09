import { build } from 'esbuild';
import { cp, mkdir } from 'node:fs/promises';

const outdir = process.argv[2] ?? 'dist';

await mkdir(outdir, { recursive: true });
await cp('static', outdir, { recursive: true });
await build({
  entryPoints: ['src/worker.ts', 'src/content.ts', 'src/panel.ts', 'src/options.ts'],
  bundle: true,
  target: 'chrome138',
  outdir,
  logLevel: 'info',
  loader: { '.css': 'text' },
  legalComments: 'linked'
});
