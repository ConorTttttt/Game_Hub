# Card Games

Blackjack, Texas Hold'em, Three Card Poker, Baccarat, Dragon Tiger, Andar Bahar, Roulette and Sic Bo.

The source is in [ConorTttttt/Blackjack](https://github.com/ConorTttttt/Blackjack). To make a new version, run `holochain/scripts/pack-webhapp.sh` there, copy `holochain/workdir/blackjack.webhapp` here as `card-games-<version>.webhapp`, and add it to the store with `node scripts/games-list.mjs card-games <version> "<what changed>"`.

`tests/e2e/slow/23.card-games.spec.ts` plays it between two copies of Game Hub.
