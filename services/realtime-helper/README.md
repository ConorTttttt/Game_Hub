# realtime-helper

The native process that runs MoQ connections (moq-net over iroh QUIC) for the
hub's `realtime` service, and the livestreams of the hub's `livestream` service. The hub starts it on first use and speaks to it over
its standard streams, so it opens no local port. It has no Holochain
dependency and knows no game.

- Build: `cargo build --release` (about 4 minutes the first time). A development
  hub finds the binary in `target/release`; `MOSS_REALTIME_HELPER` overrides it.
- Installers: `yarn build:realtime-helper` puts it into `resources/bins`, as part
  of `yarn setup:release`.
- The connection code is the `mesh`, `mesh-iroh` and `protocol` crates of
  Operation_Ironhold, pinned by revision in `Cargo.toml`.
- Host side: `src/main/realtime/`. Game side: `libs/api/src/realtime.ts`.
- Tests: `npx vitest run src/main/realtime`. Set `REALTIME_TEST_RELAY` to the
  `/relay` address of a `kitsune2-bootstrap-srv` for the relay test.

Limits of this proof of concept: one other player per session, and the reliable lane ends after 16,384 packets, 1 MiB or 30 minutes.

## Livestreams

One hub films a game and sends it to at most 3 party members, one copy to each
(`MAX_VIEWERS` in `src/stream.rs`). The signals of the party's foyer carry the
keys of the viewers, and the helper serves only keys that it was told to admit.

- Host side: `src/main/realtime/livestreamHost.ts`. The filming, the player and
  the buttons: `src/renderer/src/livestream/`.
- A game hides a secret from its viewers with the attribute `data-stream-hide`
  on the element. The hub paints over that area before the video is encoded.
- Test with two hubs: `tests/e2e/slow/23.livestream.spec.ts`. It needs
  `LIVESTREAM_SALVO_WEBHAPP`, a Salvo build that marks its boards.

Limits: at most 1280x720 at 30 pictures a second and 2.5 Mbit/s for each viewer,
no sound, and no lower quality for a slow connection.
