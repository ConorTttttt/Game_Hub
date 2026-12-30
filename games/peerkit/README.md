# Peerkit for games in Game Hub

Lets a game in the hub use [Peerkit](https://github.com/holochain/peerkit) (0.1.0-alpha.16)
between the players of a party. [Draw and Guess](../draw-and-guess/README.md) in the store uses it.

Peerkit has no web version yet, and a game is a web page. Its core is plain TypeScript, so
only the part that opens connections had to be replaced. `PartyTransport` does that with
WebRTC. Players find each other through the party's Holochain signals, so there is no Peerkit
relay server to run. After that, no game traffic goes through Holochain.

## Use it in a game

```ts
import { joinParty } from '@game-hub/peerkit';

const { profilesClient } = weave.renderInfo; // from WeaveClient.connect()
const party = await joinParty(weave, profilesClient.client.myPubKey);

party.me; // this player's id: their AgentPubKey in the party, in base64
party.onPlayers((ids) => {}); // now, and when someone connects or leaves
party.onMessage((from, bytes) => {}); // `from` is proven, see below
await party.send(bytes); // to everyone connected, or party.send(bytes, [id])
await party.leave();

party.node; // Peerkit's own PeerkitNode, for streams and modules
```

`toPubKey(id)` gives the key for `profilesClient.getAgentProfile`, which has the player's name.
Messages between two players are reliable and in order. A player who is not connected misses
them. `npm run build` bundles everything into `dist/peerkit.js` (about 600 kB).

## Who sent a message

The offer of a connection goes to one player only, and the answer has a secret that goes to the
player whom the offer names. So only the real players can finish the connection. Each player also
signs that their Peerkit key belongs to them, because Peerkit itself does not check that.
This relies on the hub delivering a signal to its addressee only.

## Test

- `npm install --ignore-scripts && npm run build && npm test` connects three players in Chromium
  and tries an impostor. Set `CHROMIUM_PATH` if Playwright has no browser of its own.
- `npm run build:game`, then `yarn workspace tests test:e2e:slow -g "over Peerkit"` in the
  repository plays `test-game/` between two hubs. It needs the built hub and example applet.

Two hubs on one Linux machine, 500 messages at 25 a second: median round trip 1.8 ms, 99th
percentile 2.9 ms. That is the cost of the software, not of a network between two homes.

## Limits

- Two homes, Windows and macOS are untested. If both routers block direct connections, players
  need the party's relay (TURN). The game asks the hub for it.
- Players outside the hub, such as a Peerkit phone app, cannot join: they have no party signals.
- Everything is reliable and in order, so a fast shooter is better off with MoQ, where a lost
  packet does not hold up the next one.
- Peerkit is an early alpha. Its version is pinned, and an update can break this transport.
