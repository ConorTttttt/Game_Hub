/**
 * Writes the version entry of a game in games/tools-0.16.json, with the hashes that
 * Game Hub compares when a player installs the game.
 *
 *   node scripts/games-list.mjs <game id> <version> <changelog>
 *
 * The file has to be in place first: games/<game id>/<game id>-<version>.webhapp
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import rustUtils from '@lightningrodlabs/we-rust-utils';

export const GAMES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'games');
export const GAMES_URL = 'https://raw.githubusercontent.com/ConorTttttt/Game_Hub/test/livestream-installer/games';

const listFile = path.join(GAMES_DIR, 'tools-0.16.json');

async function main([id, version, changelog]) {
  if (!id || !version || !changelog) {
    throw new Error('Usage: node scripts/games-list.mjs <game id> <version> <changelog>');
  }
  const list = JSON.parse(fs.readFileSync(listFile, 'utf8'));
  const game = list.tools.find((tool) => tool.id === id);
  if (!game) throw new Error(`Add an entry for '${id}' to ${listFile} first.`);

  const file = `${id}/${id}-${version}.webhapp`;
  const bytes = fs.readFileSync(path.join(GAMES_DIR, file));
  const { happSha256, webhappSha256, uiSha256 } = await rustUtils.validateHappOrWebhapp(
    Array.from(bytes),
  );
  if (game.versions.some((v) => v.version === version)) {
    throw new Error(`Version ${version} is published already. Use a new version number.`);
  }
  if (game.versions.some((v) => v.hashes.happSha256 !== happSha256)) {
    throw new Error(
      'The happ differs from the published versions, so players of the two could not meet. ' +
        'Pack the new UI with the published .happ, or add an entry with a new versionBranch.',
    );
  }
  game.versions.unshift({
    version,
    url: `${GAMES_URL}/${file}`,
    hashes: { webhappSha256, happSha256, uiSha256 },
    changelog,
    releasedAt: Date.now(),
  });
  fs.writeFileSync(listFile, `${JSON.stringify(list, undefined, 2)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
