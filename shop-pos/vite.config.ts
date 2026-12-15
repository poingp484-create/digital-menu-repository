import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  root: resolve(__dirname, 'src/ui'),
  base: './',
  plugins: [react()],
  build: {
    outDir: resolve(__dirname, 'dist/ui'),
    emptyOutDir: true,
    target: 'chrome120',
    rollupOptions: {
      input: {
        pos: resolve(__dirname, 'src/ui/pos.html'),
        admin: resolve(__dirname, 'src/ui/admin.html'),
        setup: resolve(__dirname, 'src/ui/terminal-setup.html'),
      },
    },
  },
  server: {
    proxy: { '/api': 'http://127.0.0.1:5080' },
  },
});
