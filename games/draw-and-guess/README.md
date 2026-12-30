# Draw and Guess

One player gets the name of an object and draws it. The others type guesses against the clock.

It runs over [Peerkit](../peerkit/README.md), between the players of a party who have it open.

```bash
(cd ../peerkit && npm install --ignore-scripts && npm run build)
npm install
npm run dev        # try it alone: two players in one page
npm test           # the rules, with lost messages and players who leave
npm run build:try  # that page as one file, dist-try/try.html
npm run pack       # draw-and-guess.webhapp, for the store (see games/README.md)
```

`yarn workspace tests test:e2e:slow -g "Draw and Guess"` plays a match between two hubs with the
version that is in the store list.

## Rules

- The drawer picks one of three words. If they wait 15 seconds, the first one is picked.
- The others see the number of letters. Words of 4 letters or more show one letter halfway, and
  words of 7 or more show another when a quarter of the time is left.
- A right guess earns 100 points at the start and 50 at the end. The drawer earns the average of
  what the guessers earned. Everyone draws once in each round.

## How it works

- `src/game` holds the words, rules, score and drawing. It uses neither the page nor a network.
- `src/ui` shows it: `mount(element, game)`.
- `src/game/link.ts` is all that the game needs from a network. `src/party.ts` provides it with
  Peerkit, and `fake-network.ts` within one page.
- `happ` is an empty Holochain app, because a game file needs one. Nothing is stored in it.

One player, the host, keeps the time and the score, and sends the whole state after each change. If
the host leaves, the next player goes on from there. Steps of a drawing are numbered, and a player
who misses some asks for them again.

Only the drawer knows the word. Guesses go to the drawer alone, so nobody can read the answer from
the network. The rules trust the drawer and the host to play fair, which suits a party of friends.
