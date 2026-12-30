import { viteSingleFile } from 'vite-plugin-singlefile';
import { defineConfig } from 'vitest/config';

// `--mode try` builds the page for one person, which needs no Game Hub. It is one file, so it can
// be opened or shared by itself.
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [viteSingleFile()],
  build: {
    target: 'es2022',
    ...(mode === 'try' && { outDir: 'dist-try', rollupOptions: { input: 'try.html' } }),
  },
  server: { open: '/try.html' },
  test: { include: ['src/**/*.test.ts'] },
}));
