// Runs the shop server without Electron (used for development, tests and headless servers).
// Usage: node dist/server/standalone.cjs --data ./data --port 5080 --ui ./dist/ui
import path from 'node:path';
import { startShopServer, DEFAULT_PORT } from './server';

process.removeAllListeners('warning');
process.on('warning', (w) => {
  if (w.name !== 'ExperimentalWarning') console.warn(w);
});

function arg(name: string, def: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

const dataDir = path.resolve(arg('data', './data'));
const port = Number(arg('port', String(DEFAULT_PORT)));
const ui = arg('ui', path.resolve(__dirname, '../ui'));

startShopServer({ dataDir, port, uiDir: ui, discovery: process.argv.includes('--no-discovery') ? false : true })
  .then((s) => {
    console.log(`ShopPOS server ready at ${s.url}`);
    const stop = async () => {
      await s.close();
      process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  })
  .catch((e) => {
    console.error('Failed to start ShopPOS server:', e);
    process.exit(1);
  });
