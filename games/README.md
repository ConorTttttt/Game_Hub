# Games in the store

Game Hub reads the store from this folder on the `main` branch, so a game appears for
players as soon as a change here is merged.

- `curations-0.16.json` picks the games to show and gives them the tags of the store's filter.
- `tools-0.16.json` describes each game and its versions.
- `moderators.json` names the players who get reports, see [Moderators](#moderators).
- `game-nights.json` sets the regular times to meet, see [Game nights](#game-nights).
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

## Add a game from another maker

If the maker's `.webhapp` is in a tool list already, such as the one that Moss publishes, add only
an entry to `curations-0.16.json` with the `toolListUrl`, `toolId` and `versionBranch` of that list.
The file, picture and text then stay with the maker, who can also change or remove them. Gamez and
the Glass Bead Game are added this way.

Otherwise check that the licence allows it, host the file here as above, and keep the licence and
the way to build the file next to it. See [ping2pong](ping2pong/README.md).

Then try it with two players: `yarn workspace tests test:e2e:slow -g "ready-made"` runs the ones we have.

## Add matches to the match history

A game that calls `reportMatch` of the Weave API when a match ends gets a rating, and its matches
count for the player's history and achievements:

```ts
client.reportMatch?.({
  matchId: encodeHashToBase64(matchHash),
  players: [
    { agent: winner, place: 1 },
    { agent: loser, place: 2 },
  ],
});
```

The game of every player has to report the same `matchId` and places. The match counts once they
all agree. Game Hub only takes reports from games in this store, in a version listed here.

## Let a game start from Play now

The Play now button finds an opponent, makes a party for the two and opens the game. The game then
has to start the match itself. It asks the host every few seconds:

```ts
const match = await client.quickMatch?.(finishedRound);
// null, or { round: 1, first: true, opponent: AgentPubKey }
```

- `finishedRound` is the last round that ended in this game, or 0. It makes Game Hub offer a rematch.
- The player with `first: true` opens the match, and the other one joins the match of `opponent`.
- `round` goes up when both players agreed to a rematch. Start each round once, also after a reload.

`playNowGame()` in `src/renderer/src/quick-match/create-quick-match.ts` picks the game, which is
Salvo for now. While players wait they can practise with the page in
`src/renderer/public/practice/salvo.html`. It is built in the Salvo repository with
`npm run build:practice` in `ui/`, from `ui/dist-practice/index.html`. Copy it again when Salvo changes.

## Open matches

The page "Open matches" lists matches that anybody in the lobby can join without a code. A game
is offered there if `src/renderer/src/open-matches/modes.ts` names it with its kinds of match,
and the store has it. A game for two that supports `quickMatch` needs nothing else: a `duel`
arrives there as round 1. Other games ask for the match itself:

```ts
const match = await client.openMatch?.();
// null, or { id, mode, version, players, names, seat, roster }
```

- `players` are the keys of everybody in this game, the host first. `seat` is your own place in it.
- In `teams`, seats 0 and 2 play seats 1 and 3.
- `roster` is the same text for all players, so they can sign it together with the result.

## IP addresses

Players hide their IP address unless they switch that off under Services. Connections from
`client.realtime` then go through the relay, whatever the game asks for. WebRTC in the
game's page finds only TURN relays then, such as those from `client.relay`. Do not load anything
from an address that another player sent, because that shows the address too.

The network of a game's own DNA is not covered: its members can find out each other's address until
Game Hub ships the Holochain in `holochain-relay-only/`. Use a network for each match or party, not
one for all players, where the game allows it.

## Game nights

`game-nights.json` lists the times each week when players are asked to turn up together, so that
nobody has to wait alone. The Play now card shows the next one in the player's own time, and
players can ask for a reminder.

```json
{
  "gameNights": [
    { "day": "thursday", "time": "20:00", "timeZone": "Europe/London", "minutes": 120 }
  ]
}
```

A change counts for everybody within an hour of merging it. With an empty list the card shows nothing.

## Moderators

`moderators.json` names the players who get the reports about other players. A change counts for
everybody within an hour of merging it. While the list is empty, reports stay on the computer of
the player who wrote them.

```json
{ "moderators": [{ "name": "Freya", "key": "uhCAk…" }] }
```

- The `name` is what players see when they write a report.
- The `key` is the one that the moderator copies in Game Hub under Settings, Safety, "Your lobby
  key". It shows once they have been in the lobby. It is not secret, but it belongs to one
  computer, so a moderator with two computers needs two entries.

A report goes straight from one computer to the other, so both players have to be in the lobby at
the same time. Until then it waits with its writer.
