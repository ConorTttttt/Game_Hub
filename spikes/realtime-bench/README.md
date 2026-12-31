# Realtime measurements

Numbers behind the `realtime` service. All were taken on one 4-core Linux
virtual machine, over its own loopback network. They show the cost of the
software, not of a network between two homes.

| Folder or file | Question                                                                    | How to run                                                                                                                             |
| -------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `path/`        | Which way from a native helper to a game page is the fastest and steadiest? | `cargo build --release` in `path/echo`, then `ECHO_BIN=../echo/target/release/path-echo electron . --no-sandbox` in `path/app`         |
| `two-hubs.txt` | What do two hubs with the test game measure?                                | `REALTIME_SECONDS=60`, spec `tests/e2e/slow/15.realtime.spec.ts`                                                                       |
| `loss/`        | What do packet loss and a broken connection do?                             | Bundle `loss.mts` with esbuild, run it from the repository root inside `unshare -n`, with an `iptables` rule that drops a share of UDP |

## Loss, two helpers without a hub (1,200 packets of 800 bytes, 60 a second)

| Dropped by the kernel | Lost one way | Round trip median / p99 | Reliable events, one way median / p99 | Reconnect after a cut |
| --------------------- | ------------ | ----------------------- | ------------------------------------- | --------------------- |
| 0%                    | 0%           | 1.8 / 2.8 ms            | 200 of 200 in order, 1.1 / 1.9 ms     | 258 ms                |
| 2%                    | 1.9%         | 1.8 / 12.1 ms           | 200 of 200 in order, 1.1 / 18.6 ms    | 257 ms                |
| 10%                   | 9.8%         | 1.9 / 51.4 ms           | 200 of 200 in order, 1.2 / 83.1 ms    | 262 ms                |
