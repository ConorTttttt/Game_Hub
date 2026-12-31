import { defineConfig } from 'vite';

export default defineConfig({
  root: __dirname,
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
});
