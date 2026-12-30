# realtime-helper

The native process that runs MoQ connections (moq-net over iroh QUIC) for the
hub's `realtime` service. The hub starts it on first use and speaks to it over
its standard streams, so it opens no local port. It has no Holochain
dependency and knows no game.

- Build: `cargo build --release` (about 4 minutes the first time). A development
  hub finds the binary in `target/release`; `MOSS_REALTIME_HELPER` overrides it.
- The connection code is the `mesh`, `mesh-iroh` and `protocol` crates of
  Operation_Ironhold, pinned by revision in `Cargo.toml`.
- Host side: `src/main/realtime/`. Game side: `libs/api/src/realtime.ts`.
- Tests: `npx vitest run src/main/realtime`. Set `REALTIME_TEST_RELAY` to the
  `/relay` address of a `kitsune2-bootstrap-srv` for the relay test.

Limits of this proof of concept: one other player per session, no packaging,
and the reliable lane ends after 16,384 packets, 1 MiB or 30 minutes.
