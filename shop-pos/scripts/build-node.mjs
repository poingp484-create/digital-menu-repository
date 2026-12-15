// Bundles the backend and the Electron main/preload processes into CommonJS files.
import { build } from 'esbuild';

const common = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: false,
  logLevel: 'info',
};

await build({ ...common, entryPoints: ['src/server/standalone.ts'], outfile: 'dist/server/standalone.cjs' });
await build({ ...common, entryPoints: ['src/electron/main-server.ts'], outfile: 'dist/electron/main-server.cjs', external: ['electron'] });
await build({ ...common, entryPoints: ['src/electron/main-terminal.ts'], outfile: 'dist/electron/main-terminal.cjs', external: ['electron'] });
await build({ ...common, entryPoints: ['src/electron/preload.ts'], outfile: 'dist/electron/preload.cjs', external: ['electron'] });
