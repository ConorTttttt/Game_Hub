// Bundles the library into one file that a game can ship, without Node.js parts.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const here = (file) => fileURLToPath(new URL(file, import.meta.url));

await build({
  entryPoints: [here('src/index.ts')],
  outfile: here('dist/peerkit.js'),
  bundle: true,
  minify: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  // Peerkit's own transport opens sockets with Node.js modules; the party
  // transport takes its place, so the bundle needs no more than its name.
  alias: { '@peerkit/transport-libp2p': here('src/no-default-transport.ts') },
});
