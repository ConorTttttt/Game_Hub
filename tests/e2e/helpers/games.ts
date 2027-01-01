import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { validateHappOrWebhapp } from '@lightningrodlabs/we-rust-utils';

const GAMES_DIR = path.resolve(__dirname, '..', '..', '..', 'games');
const GAMES_URL = 'https://raw.githubusercontent.com/ConorTttttt/Game_Hub/main/games';

/** The list of the Moss team, which some games come from, and its source on GitHub. */
const MOSS_LIST_URL = 'https://lightningrodlabs.org/weave-tool-curation/0.16/tool-list-0.16.json';
const MOSS_LIST_SOURCE =
  'https://raw.githubusercontent.com/lightningrodlabs/weave-tool-curation/main/0.16/lists/tool-list-0.16.json';
const MOSS_LIST_PATH = '/moss-tools.json';
const GITHUB = 'https://github.com';
const GITHUB_PATH = '/github';

/** A game that is not in the store yet. Without a file, it is a copy of Salvo under another name. */
type ExtraTool = { id: string; title: string; webhappPath?: string };
const EXTRA_PATH = '/extra.webhapp';

type Moderator = { name: string; key: string };

/**
 * Serves the games folder, with the addresses in the lists pointing to this server.
 * The files of the games in the Moss list are fetched from GitHub through this server.
 */
export async function serveGames() {
  const server = http.createServer((req, res) => {
    res.setHeader('access-control-allow-origin', '*');
    respond(req.url ?? '/').then(
      (body) => (body ? res.end(body) : res.writeHead(404).end()),
      (e) => res.writeHead(502).end(String(e)),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  let moderators: Moderator[] = [];
  let extraTool: { id: string; title: string; versions?: unknown[] } | undefined;
  let extraFile: string | undefined;

  async function respond(url: string): Promise<Buffer | string | undefined> {
    if (url === MOSS_LIST_PATH) {
      return (await download(MOSS_LIST_SOURCE))
        .toString()
        .replaceAll(`"${GITHUB}/`, `"${base}${GITHUB_PATH}/`);
    }
    if (url.startsWith(`${GITHUB_PATH}/`)) {
      return download(GITHUB + url.slice(GITHUB_PATH.length));
    }
    if (url === EXTRA_PATH && extraFile) return fs.readFileSync(extraFile);
    if (url === '/moderators.json') return JSON.stringify({ moderators });
    const file = path.join(GAMES_DIR, path.normalize(url));
    if (!fs.existsSync(file)) return undefined;
    const bytes = fs.readFileSync(file);
    if (!file.endsWith('.json')) return bytes;
    return withExtraTool(bytes.toString(), extraTool)
      .replaceAll(GAMES_URL, base)
      .replaceAll(MOSS_LIST_URL, `${base}${MOSS_LIST_PATH}`);
  }

  return {
    url: `${base}/curations-0.16.json`,
    setExtraTool: async ({ webhappPath, ...tool }: ExtraTool) => {
      extraFile = webhappPath;
      extraTool = webhappPath
        ? { ...tool, versions: [await versionOf(webhappPath, `${base}${EXTRA_PATH}`)] }
        : tool;
    },
    setModerators: (list: Moderator[]) => (moderators = list),
    close: () => server.close(),
  };
}

async function versionOf(webhappPath: string, url: string) {
  const hashes = await validateHappOrWebhapp(Array.from(fs.readFileSync(webhappPath)));
  return { version: '1.0.0', url, hashes, changelog: '', releasedAt: Date.now() };
}

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/** Copies the entry of Salvo, both in the list of games and in the curation that names them. */
function withExtraTool(json: string, extra: (object & { id: string }) | undefined): string {
  if (!extra) return json;
  const list = JSON.parse(json);
  const salvo = list.tools?.find((tool: { id: string }) => tool.id === 'salvo');
  if (salvo) list.tools.push({ ...salvo, ...extra });
  const curated: { toolId: string }[] | undefined = list.curationLists?.default.tools;
  const entry = curated?.find(({ toolId }) => toolId === 'salvo');
  if (entry) curated!.push({ ...entry, toolId: extra.id });
  return JSON.stringify(list);
}
