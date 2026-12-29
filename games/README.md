# Games in the store

Game Hub reads the store from this folder on the `main` branch, so a game appears for
players as soon as a change here is merged.

- `curations-0.16.json` picks the games to show and gives them the tags of the store's filter.
- `tools-0.16.json` describes each game and its versions.
- `<game>/` holds the cover and the `.webhapp` files.

## Add a game

1. Put the file at `games/<id>/<id>-<version>.webhapp`, and a wide picture at `games/<id>/cover.jpg`.
2. Add the game to `tools-0.16.json` with an empty `versions` list, and to `curations-0.16.json`.
3. Run `node scripts/games-list.mjs <id> <version> "<changelog>"`. It writes the hashes.
4. Run `yarn test:unit scripts/games-list.test.ts`.

## Update a game

Do steps 1 and 3 with a new version number. Never change a published file.

All versions with the same `versionBranch` need the same `.happ`, because players with a
different one cannot meet. If only the UI changed, pack it with the `.happ` of the published
version. If the rules of the game changed, add an entry with a new `versionBranch`.
