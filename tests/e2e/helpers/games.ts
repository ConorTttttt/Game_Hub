import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

const GAMES_DIR = path.resolve(__dirname, '..', '..', '..', 'games');
const GAMES_URL = 'https://raw.githubusercontent.com/ConorTttttt/Game_Hub/main/games';

/** Serves the games folder, with the addresses in the lists pointing to this server. */
export async function serveGames() {
  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const file = path.join(GAMES_DIR, path.normalize(req.url ?? '/'));
    res.setHeader('access-control-allow-origin', '*');
    if (!fs.existsSync(file)) return res.writeHead(404).end();
    const bytes = fs.readFileSync(file);
    res.end(file.endsWith('.json') ? bytes.toString().replaceAll(GAMES_URL, base) : bytes);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}/curations-0.16.json`, close: () => server.close() };
}
