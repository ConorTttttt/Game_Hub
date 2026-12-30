# Ping2Pong

Made by [cassieopeanuts](https://github.com/cassieopeanuts/ping2pong) and shared under the MIT
licence (see `LICENSE`). The maker has no prebuilt file, and the game could not connect inside
Moss, so the file here is built from commit `43f48be` with `game-hub.patch`. The patch:

- connects through Game Hub and uses the name that a player has in the party;
- lets invitations and moves reach the other player (`signals.rs`);
- waits for a match that is still on its way to the other computer;
- ends a match that was cut off, so that its players can start a new one;
- keeps the leaderboard up to date while it is open;
- reports finished matches to the match history of Game Hub (since 0.1.1).

## Build

From a clone of that repository, with Rust 1.95.0 and the `hc` that `yarn setup` fetches:

```bash
git checkout 43f48be && git apply <game_hub>/games/ping2pong/game-hub.patch
npm install
RUSTUP_TOOLCHAIN=1.95.0 \
RUSTFLAGS='--cfg getrandom_backend="custom" -C link-arg=--import-undefined' \
  cargo build --release --locked --target wasm32-unknown-unknown
hc dna pack dnas/ping_2_pong/workdir && hc app pack workdir
npm run package --workspace ui
hc web-app pack workdir
```

A new build has to keep the published `.happ` (see "Update a game" in `games/README.md`).
